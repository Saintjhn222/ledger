import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { once } from 'node:events';
import request from 'supertest';
import { createPrisma } from '../src/prisma/client.js';
import { createApp } from '../src/app.js';
import { bootstrapEquity, requireEquity, reconcile } from '../src/ledger.js';
import { stage5, pins as testPins, testUrl, configureHttp } from './stage5-target.mjs';

const equity = '00000000-0000-4000-8000-000000000001';
const max = '9223372036854775807';
const large = '9007199254740993';
const endpoint = (id,path='balance') => '/accounts/'+id+'/'+path;
const send = (api,senderId,receiverId,amount,key=uuid()) =>
  api.post('/transfers').set('Idempotency-Key',key).send({senderId,receiverId,amount});
const create = (api,openingBalance,name='QA') => api.post('/accounts').send({name,openingBalance});
async function account(api,money='0'){
  const {body}=await create(api,money,' QA ').expect(201);
  assert.match(body.id,/^[a-f0-9-]{36}$/);
  assert.equal(body.name,'QA');
  assert.equal(body.balance,money);
  assert.equal(body.currency,'UGX');
  assert.ok(Number.isFinite(Date.parse(body.createdAt)));
  return body.id;
}
async function balance(api,id,amount){
  const {body}=await api.get(endpoint(id)).expect(200);
  assert.equal(body.balance,amount);
  assert.equal(body.currency,'UGX');
}
async function snapshot(p){
  return {
    accounts:await p.account.findMany({orderBy:{id:'asc'}}),
    transactions:await p.ledgerTransaction.findMany({orderBy:{id:'asc'}}),
    entries:await p.ledgerEntry.findMany({orderBy:[{transactionId:'asc'},{accountId:'asc'}]})
  };
}
async function verifyBooks(p){
  const {accounts,transactions,entries}=await snapshot(p);
  const expected=new Map(accounts.filter(a=>a.kind==='CUSTOMER').map(a=>[a.id,0n]));
  assert.equal(entries.length,2*transactions.length);
  for(const tx of transactions){
    const lines=entries.filter(e=>e.transactionId===tx.id);
    assert.equal(lines.length,2);
    assert.ok(tx.amount>0n);
    const source=tx.kind==='TRANSFER'?tx.senderId:equity;
    for(const [side,id] of [['DEBIT',source],['CREDIT',tx.receiverId]]){
      assert.ok(lines.some(e=>e.side===side && e.accountId===id && e.amount===tx.amount));
      if(id!==equity) expected.set(id,expected.get(id)+(side==='DEBIT'?-tx.amount:tx.amount));
    }
  }
  for(const a of accounts) if(a.id!==equity){
    assert.ok(a.balance>=0n);
    assert.equal(a.balance,expected.get(a.id));
  }
  const result=await reconcile(p);
  assert.equal(result.ok,true);
  assert.equal(result.invalidTransactions,'0');
  assert.equal(result.balanceMismatches,'0');
}
async function pin(p,f){
  const [r]=await p.$queryRaw`SELECT current_database()::text db, current_user::text role_name,
    session_user::text login, host(inet_server_addr()) addr, inet_server_port() port,
    oid::text AS db_oid,system_identifier::text AS sys,pg_backend_pid() pid
    FROM pg_database CROSS JOIN pg_control_system() WHERE datname=current_database()`;
  const target=stage5 ? testPins : {database:'ledger_stage2_qa',host:'127.0.0.1',port:55434};
  assert.ok(r.db===target.database && r.addr===target.host && r.port===target.port &&
    r.sys===f.systemId && r.db_oid===f.oid && r.login==='ledger_app' && r.role_name===r.login);
  return r.pid;
}
function override(target,props){
  return new Proxy(target,{get(obj,k){return Object.hasOwn(props,k)?props[k]:Reflect.get(obj,k,obj)}});
}
async function suite(t,f){
  if(stage5){
    assert.ok(f.url===testUrl() && f.oid===testPins.oid && f.systemId===testPins.systemId);
  }else{
    assert.ok(/^postgres(?:ql)?:\/\/ledger_app:[^@/?#\s]+@127\.0\.0\.1:55434\/ledger_stage2_qa$/.test(f.url));
    assert.ok(f.systemId!=='7723573707994057444' && /^\d+$/.test(f.systemId) && /^\d+$/.test(f.oid));
  }
  const clients=[];
  const servers=[];
  t.after(async()=>{
    for(const s of servers) await new Promise(resolve=>s.close(resolve));
    await Promise.all(clients.map(p=>p.$disconnect()));
  });
  async function connect(){
    const p=createPrisma(f.url);
    clients.push(p);
    return p;
  }
  // Reuse one authenticated identity across independent clients and restarts.
  // Each client still uses its own server and database connection.
  let cookie;
  async function apiFor(prisma){
    const server=createApp({prisma}).listen(0,'127.0.0.1');
    servers.push(server);
    await once(server,'listening');
    const http=request(server);
    const post=path=>http.post(path).set('X-Ledger-Request','1');
    if(!cookie){
      const credentials={email:uuid()+'@example.test',password:uuid()};
      await post('/register').send(credentials).expect(201);
      const login=await post('/login').send(credentials).expect(200);
      cookie=login.headers['set-cookie'][0].split(';')[0];
    }
    return {
      get:path=>http.get(path).set('Cookie',cookie),
      post:path=>post(path).set('Cookie',cookie)
    };
  }
  const p=await connect(), q=await connect();
  const {host,port,database,oid,systemId}=f;
  const pins={host,port,database,oid,systemId};
  assert.notEqual(await pin(p,f),await pin(q,f));
  const run=async(label,fn)=>{
    let passed=false;
    await t.test(label,async()=>{await fn();passed=true});
    assert.ok(passed,'STOP after '+label);
  };
  await run('startup and concurrent idempotent bootstrap',async()=>{
    await assert.rejects(requireEquity({account:{findMany:async()=>[{id:equity,kind:'OPENING_EQUITY',balance:0n}]}}));
    await assert.rejects(bootstrapEquity(p,{...pins,oid:'0'}),stage5 ? /identity mismatch|invalid fixture inventory/i : /identity mismatch/i);
    if(!await p.account.count()){
      assert.equal(await p.ledgerTransaction.count(),0);
      assert.equal(await p.ledgerEntry.count(),0);
      await assert.rejects(requireEquity(p));
      const abort=new Error('QA rollback');
      await assert.rejects(p.$transaction(async tx=>{
        await tx.account.create({data:{id:equity,name:'QA reserved conflict',balance:0n,kind:'CUSTOMER'}});
        await assert.rejects(requireEquity(tx));
        throw abort;
      }),e=>e===abort);
    }else if(stage5){
      await verifyBooks(p);
    }else{
      assert.equal(process.env.STAGE2_QA_REUSE,'approved','Initial fixture must be empty');
    }
    const results=await Promise.all([bootstrapEquity(p,pins),bootstrapEquity(q,pins)]);
    results.push(await bootstrapEquity(p,pins),await requireEquity(q));
    for(const row of results){
      assert.equal(row.id,equity);
      assert.equal(row.balance,null);
      assert.equal(row.kind,'OPENING_EQUITY');
    }
    assert.equal(await p.account.count({where:{kind:'OPENING_EQUITY'}}),1);
    const abort=new Error('QA rollback');
    await assert.rejects(p.$transaction(async tx=>{
      await tx.account.create({data:{name:'QA duplicate',balance:null,kind:'OPENING_EQUITY'}});
      await assert.rejects(requireEquity(tx));
      throw abort;
    }),e=>e===abort);
  });
  const api=await apiFor(p), other=await apiFor(q);
  await run('zero opening, exact bigint, double entry and persistence',async()=>{
    const a=await account(api,large), b=await account(api);
    assert.equal(await p.ledgerEntry.count({where:{accountId:b}}),0);
    const key=uuid();
    const {body}=await send(api,a,b,large,key).expect(201);
    assert.equal(body.amount,large);
    assert.equal(body.senderId,a);
    assert.equal(body.receiverId,b);
    assert.equal(body.currency,'UGX');
    assert.ok(Number.isFinite(Date.parse(body.createdAt)));
    assert.equal(body.transactionId,(await p.ledgerTransaction.findUniqueOrThrow({where:{idempotencyKey:key}})).id);
    const fresh=await connect();
    await pin(fresh,f);
    const restarted=await apiFor(fresh);
    await balance(restarted,a,'0');
    await balance(restarted,b,large);
    assert.deepEqual((await send(restarted,a,b,large,key).expect(201)).body,body);
    await send(api,a,b,'1',key).expect(409);
    await verifyBooks(p);
  });
  await run('malformed requests, invalid amounts, unavailable accounts and overflow leave no writes',async()=>{
    const a=await account(api,'2'), b=await account(api,max), c=await account(api);
    const before=await snapshot(p);
    await api.post('/accounts').type('json').send('{').expect(400);
    await create(api,'0','   ').expect(400);
    await api.get(endpoint('bad')).expect(400);
    await api.post('/transfers').send({senderId:a,receiverId:c,amount:'1'}).expect(400);
    for(const amount of ['-1','01','0.1','1e3','+1',' 1','9223372036854775808',1,null]){
      await create(api,amount).expect(422);
      await send(api,a,c,amount).expect(422);
    }
    await send(api,a,c,'0').expect(422);
    await send(api,a,a,'1').expect(422);
    await send(api,a,b,'1').expect(422);
    await send(api,a,c,'3').expect(409);
    for(const missing of [equity,uuid()]){
      const status=missing===equity?403:404;
      await api.get(endpoint(missing)).expect(status);
      await api.get(endpoint(missing,'transactions')).expect(status);
      await send(api,missing,a,'1').expect(status);
      await send(api,a,missing,'1').expect(status);
    }
    assert.deepEqual(await snapshot(p),before);
  });
  await run('newest first history, bounded cursor pages and no unrelated records',async()=>{
    const a=await account(api,'5'), b=await account(api);
    const opening=await p.ledgerTransaction.findFirstOrThrow({where:{receiverId:a}});
    const first=(await send(api,a,b,'2').expect(201)).body;
    const last=(await send(api,b,a,'1').expect(201)).body;
    const path=endpoint(a,'transactions');
    let cursor;
    for(const id of [last.transactionId,first.transactionId,opening.id]){
      const {body}=await api.get(path).query({limit:1,cursor}).expect(200);
      assert.equal(body.transactions.length,1);
      const [row]=body.transactions;
      assert.equal(row.transactionId,id);
      assert.equal(row.currency,'UGX');
      assert.equal(row.kind,id===opening.id?'OPENING_BALANCE':'TRANSFER');
      assert.equal(row.amount,id===opening.id?'5':id===first.transactionId?'2':'1');
      cursor=body.nextCursor;
      if(id!==opening.id) assert.ok(cursor);
    }
    assert.equal(cursor,null);
    await api.get(path).query({limit:0}).expect(400);
    await api.get(path).query({cursor:'bad'}).expect(400);
  });
  await run('independent clients cannot concurrently overspend',async()=>{
    const a=await account(api,'10'), b=await account(api), c=await account(api);
    const results=await Promise.all([send(api,a,b,'7'),send(other,a,c,'7')]);
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
    assert.equal(results.find(r=>r.status===409).body.error.code,'INSUFFICIENT_FUNDS');
    await balance(api,a,'3');
    await balance(api,b,results[0].status===201?'7':'0');
    await balance(api,c,results[1].status===201?'7':'0');
  });
  await run('opposite directions both commit with consistent balances',async()=>{
    const a=await account(api,'10'), b=await account(api,'10');
    await Promise.all([send(api,a,b,'7').expect(201),send(other,b,a,'4').expect(201)]);
    await balance(api,a,'7');
    await balance(api,b,'13');
  });
  await run('same key race replays once and conflicting amounts reject',async()=>{
    const a=await account(api,'3'), b=await account(api), key=uuid();
    const [x,y]=await Promise.all([send(api,a,b,'3',key).expect(201),send(other,a,b,'3',key).expect(201)]);
    assert.deepEqual(x.body,y.body);
    await balance(api,a,'0');
    await balance(api,b,'3');
    const conflict=await send(api,a,b,'1',key).expect(409);
    assert.equal(conflict.body.error.code,'IDEMPOTENCY_CONFLICT');
    assert.equal(await p.ledgerTransaction.count({where:{idempotencyKey:key}}),1);
  });
  await run('same key with disjoint payloads has only one winner',async()=>{
    const a=await account(api,'9'), b=await account(api), c=await account(api,'9'), d=await account(api);
    const key=uuid();
    // Hold both transactions immediately before the contested insert.
    let arrivals=0, release;
    const ready=new Promise(resolve=>{release=resolve});
    function synchronize(client){
      return override(client,{$transaction:(work,...opts)=>client.$transaction(tx=>work(override(tx,{
        async $queryRaw(sql,...args){
          if(sql[0].includes('INSERT INTO public.ledger_transactions')){
            if(++arrivals===2) release();
            await ready;
          }
          return tx.$queryRaw(sql,...args);
        }
      })),...opts)});
    }
    const left=await apiFor(synchronize(p)),right=await apiFor(synchronize(q));
    const timer=setTimeout(release,3000);
    const results=await Promise.all([send(left,a,b,'8',key),send(right,c,d,'8',key)]);
    clearTimeout(timer);
    assert.equal(arrivals,2);
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
    assert.equal(results.find(r=>r.status===409).body.error.code,'IDEMPOTENCY_CONFLICT');
    for(const [i,[from,to]] of [[a,b],[c,d]].entries()){
      await balance(api,from,results[i].status===201?'1':'9');
      await balance(api,to,results[i].status===201?'8':'0');
    }
    assert.equal(await p.ledgerTransaction.count({where:{idempotencyKey:key}}),1);
  });
  for(const fault of ['debit','deferred','transient']){
    await run('injected '+fault+' failure is sanitized and atomic',async()=>{
      const a=await account(api,'9'), b=await account(api), key=uuid();
      const before=await snapshot(p);
      let observed=false;
      const injected=override(p,{
        $transaction(work,...opts){
          return p.$transaction(async tx=>{
            if(fault==='transient'){
              observed=true;
              throw Object.assign(new Error('qa-private-marker'),{code:'P2034'});
            }
            if(fault==='deferred'){
              const result=await work(tx);
              await tx.ledgerTransaction.create({data:{
                kind:'TRANSFER',senderId:a,receiverId:b,amount:1n,idempotencyKey:uuid()
              }});
              observed=true;
              return result;
            }
            const accountProxy=override(tx.account,{
              async update(...args){
                const result=await tx.account.update(...args);
                if(args[0].where.id===a){
                  const row=await tx.account.findUniqueOrThrow({where:{id:a}});
                  observed=row.balance===6n;
                  throw Error('qa-private-marker');
                }
                return result;
              }
            });
            return work(override(tx,{account:accountProxy}));
          },...opts);
        }
      });
      const broken=await apiFor(injected);
      const response=await send(broken,a,b,'3',key);
      assert.ok(observed);
      assert.equal(response.status,fault==='transient'?503:500);
      assert.deepEqual(Object.keys(response.body),['error']);
      assert.deepEqual(Object.keys(response.body.error).sort(),['code','message']);
      assert.doesNotMatch(response.text,/qa-private-marker|postgres|prisma|stack|ledger_transactions|23514/i);
      assert.deepEqual(await snapshot(q),before);
      await send(api,a,b,'3',key).expect(201);
    });
  }
  await run('independent exact reconciliation and cached-balance mismatch detection',async()=>{
    await verifyBooks(q);
    const id=await account(api,'4');
    const abort=Error('QA rollback');
    await assert.rejects(p.$transaction(async tx=>{
      await tx.account.update({where:{id},data:{balance:5n}});
      const mismatch=await reconcile(tx);
      assert.equal(mismatch.ok,false);
      assert.equal(mismatch.balanceMismatches,'1');
      throw abort;
    }),e=>e===abort);
    await verifyBooks(q);
  });
  if(stage5) await api.post('/logout').expect(204);
}

test(stage5?'Stage 2 on ledger_test':'Stage 2 disposable ledger',
  {skip:!stage5 && process.env.STAGE2_QA_RUN!=='approved'},async t=>{
  try {
    if(stage5){
      configureHttp();
      await suite(t,{...testPins,url:testUrl()});
      return;
    }
    const { withFixture } = await import('../scripts/stage2-fixture.mjs');
    await withFixture(f=>suite(t,f));
  } catch(error) {
    throw new Error('Fixture or suite stopped: '+(error.code==='ERR_ASSERTION'?error.message:'redacted'));
  }
});
