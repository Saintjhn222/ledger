// No connections. Record SQL ordering and simulate commit/rollback boundaries.
// PostgreSQL lock contention and constraints still require isolated live QA.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {processOne, runBatch, classifyFailure, runWorker, workerSettings} from '../src/scheduler-worker.js';
import {ApiError} from '../src/validation.js';

function fixture(options={}) {
  const ownerId=uuid(), senderId=uuid(), receiverId=uuid();
  const schedule={id:uuid(),senderId,receiverId,ownerId,amount:9007199254740993n,
    dueAt:'2040-06-01 12:00:00.000001+00'};
  const lease='2040-06-01 12:00:30.000002+00';
  const events=[], receipts=[], postings=[];
  const state={
    accounts:new Map([
      [senderId,{id:senderId,kind:'CUSTOMER',balance:options.balance??schedule.amount,ownership:{userId:options.foreign?uuid():ownerId}}],
      [receiverId,{id:receiverId,kind:'CUSTOMER',balance:0n,ownership:options.unassigned?null:{userId:uuid()}}]
    ]), attempts:[], entries:[], finished:false
  };
  let txNo=0;
  const prisma={
    async $transaction(work) {
      const n=++txNo, db=structuredClone(state);
      const event=name=>events.push(n+':'+name);
      event('begin');
      const tx={
        account:{
          findUnique({where}) { event(where.id===senderId?'sender':'receiver'); return db.accounts.get(where.id); },
          update({where,data}) {event('balance');Object.assign(db.accounts.get(where.id),data);}
        },
        ledgerTransaction:{findUnique({where}) {
          event('replay'); receipts.push(where.idempotencyKey); return db.receipt;
        }},
        ledgerEntry:{createMany({data}) {
          if(options.fault) throw Object.assign(Error('private information'),{code:'P2034'});
          db.entries.push(...data);return {count:data.length};
        }},
        $queryRaw(parts,...args) {
          const sql=parts.join('?').replace(/\s+/g,' ');
          if(sql.includes('FROM public.schedules')) {
            event('schedule');
            if(sql.includes('current_due')) {
              assert.match(sql,/FOR UPDATE/);
              assert.ok(args.includes(schedule.id) && args.includes(schedule.dueAt));
              return [{id:schedule.id,current_due:!options.interruption && !db.finished}];
            }
            assert.match(sql,/ACTIVE/);assert.match(sql,/<= now\(\)/);assert.match(sql,/FOR UPDATE/);
            if(sql.includes('SKIP LOCKED')) return db.finished ? [] : [schedule];
            assert.deepEqual(args,[schedule.id,schedule.dueAt]);
            if (options.lockError) throw Error('lock error');
            return options.cancelled || db.finished ? [] : [schedule];
          }
          if(sql.includes('FROM public.occurrences')) {
            event('occurrence');
            assert.match(sql,/FOR UPDATE/);
            if(!sql.includes('SKIP LOCKED')){
              assert.ok(args.includes(lease));
              if(sql.includes('"transactionId" IS NULL')) {
                assert.match(sql,/"attemptCount" = /);
                assert.match(sql,/"nextAttemptAt" = /);
                assert.doesNotMatch(sql,/clock_timestamp|> now\(\)/);
                if (options.staleRecovery || db.row.transactionId) return [];
              } else {
                assert.match(sql,/clock_timestamp/);
                if(options.stale) return [];
              }
            }
            return [db.row];
          }
          if(sql.includes('UPDATE public.occurrences')) {
            event('lease'); assert.match(sql,/30 seconds/); return [{lease}];
          }
          if(sql.includes('FROM public.accounts')) {
            event('accounts');assert.match(sql,/ORDER BY id FOR UPDATE/);
            return args.map(id=>({...db.accounts.get(id)}));
          }
          if(sql.includes('INSERT INTO public.ledger_transactions')) {
            event('receipt'); postings.push(args.at(-1));
            db.receipt={id:uuid(),senderId,receiverId,amount:schedule.amount,idempotencyKey:args.at(-1)};
            return [db.receipt];
          }
          assert.fail(sql);
        },
        $executeRaw(parts,...args){
          const sql=parts.join('?');
          if(sql.includes('INSERT INTO public.occurrences')){
            const [id,sid,dueAt,idempotencyKey]=args;
            assert.equal(sid,schedule.id);assert.equal(dueAt,schedule.dueAt);
            assert.equal(idempotencyKey,'scheduler:'+id);
            assert.match(sql,/ON CONFLICT/);
            db.row??={id,idempotencyKey,attemptCount:0};
          }else if(sql.includes('INSERT INTO public.attempts')){
            event('attempt');db.attempts.push(args);
          }else if(sql.includes('UPDATE public.occurrences')){
            const [status,attemptCount,transactionId,delay,id]=args;
            assert.equal(id,db.row.id);Object.assign(db.row,{status,attemptCount,transactionId,delay});
          }else if(sql.includes('UPDATE public.schedules')){
            event('advance'); assert.match(sql,/24 hours/); db.finished=true;
          }else assert.fail(sql);
          return 1;
        }
      };
      let result;
      try {result=await work(tx);}
      catch(e){event('rollback');throw e;}
      Object.assign(state,db);event('commit');
      if(options.lostResponse && n===2)throw Object.assign(Error('network'),{code:'P1017'});
      return result;
    }
  };
  return {prisma,state,events,schedule,postings,receipts};
}

test('worker settings, transient classification and bounded backoff',()=>{
  assert.deepEqual(workerSettings({}),{batchSize:10,pollMs:1000});
  assert.deepEqual(workerSettings({SCHEDULER_BATCH_SIZE:'2',SCHEDULER_POLL_MS:'300'}),{batchSize:2,pollMs:300});
  for(const bad of ['0','-1','0.5','spam'])assert.throws(()=>workerSettings({SCHEDULER_BATCH_SIZE:bad}));
  for(const code of ['P2034','40001','40P01','P1001','P2028']){
    assert.deepEqual([1,2,3,4].map(i=>classifyFailure({code},i).delaySeconds),[5,30,120,null]);
    assert.equal(classifyFailure({code},4).outcome,'FAILED');
  }
  for(const code of ['BALANCE_OVERFLOW','INSUFFICIENT_FUNDS','FORBIDDEN']){
    assert.equal(classifyFailure(new ApiError(403,code,'hidden'),1).outcome,'FAILED');
  }
});

test('lock order, owner before replay, exact double-entry and single terminal receipt',async()=>{
  const {prisma,state,events,schedule,postings}=fixture();
  assert.equal(await processOne(prisma),true);
  assert.equal(await processOne(prisma),false);
  assert.deepEqual(events.slice(0,11),['1:begin','1:schedule','1:occurrence','1:lease','1:commit',
    '2:begin','2:schedule','2:occurrence','2:sender','2:receiver','2:replay']);
  assert.ok(events.indexOf('2:accounts')>events.indexOf('2:replay'));
  assert.deepEqual(postings,['scheduler:'+state.row.id]);
  assert.deepEqual(state.attempts,[[state.row.id,1,'SUCCEEDED',null]]);
  assert.equal(state.row.transactionId,state.receipt.id);
  assert.deepEqual(state.entries.map(e=>[e.accountId,e.side,e.amount]),[
    [schedule.senderId,'DEBIT',schedule.amount],[schedule.receiverId,'CREDIT',schedule.amount]]);
});

test('transient debit rollback precedes separate failure log and reuses durable key',async()=>{
  const {prisma,state,events,schedule,postings}=fixture({fault:true});
  for(const delay of [5,30,120,null]){
    await processOne(prisma);
    assert.equal(state.row.delay,delay);
    assert.equal(state.row.status,delay===null?'FAILED':'RETRY');
  }
  assert.ok(events.includes('2:rollback') && events.indexOf('2:rollback')<events.indexOf('3:attempt'));
  assert.equal(state.accounts.get(schedule.senderId).balance,schedule.amount);
  assert.equal(state.accounts.get(schedule.receiverId).balance,0n);
  assert.equal(state.receipt,undefined);
  assert.equal(state.entries.length,0);
  assert.deepEqual(postings,Array(4).fill('scheduler:'+state.row.id));
  assert.deepEqual(state.attempts.map(a=>a[1]),[1,2,3,4]);
  assert.ok(!JSON.stringify(state.attempts).includes('private'));
  assert.equal(await processOne(prisma),false);
});

test('permanent failures stop without debit, ownership denial precedes replay',async()=>{
  for(const opts of [{foreign:true},{unassigned:true},{balance:0n}]){
    const {prisma,state,events,receipts}=fixture(opts);
    await processOne(prisma);
    assert.equal(state.row.status,'FAILED');
    assert.equal(state.attempts.length,1);
    assert.ok(events.includes('3:attempt') && !events.includes('2:balance'));
    if(opts.balance!==0n)assert.equal(receipts.length,0);
  }
});

test('cancelled or stale claims cannot debit or overwrite newer work',async()=>{
  for(const opts of [{cancelled:true},{stale:true},{fault:true,staleRecovery:true}]){
    const {prisma,state,events}=fixture(opts);
    await processOne(prisma);
    if(opts.fault){
      assert.ok(events.includes('2:rollback'));
      assert.ok(events.includes('3:schedule'));
      assert.ok(events.includes('3:occurrence'));
    }
    assert.equal(state.attempts.length,0);
    assert.equal(state.receipt,undefined);
  }
});

test('aborted debit is audited after pause, cancel or skipped date without schedule reactivation',async()=>{
  for(const interruption of ['PAUSED','CANCELLED','ADVANCED']){
    const {prisma,state,events}=fixture({fault:true,interruption});
    await processOne(prisma);
    assert.ok(events.includes('2:rollback') && events.includes('3:attempt'));
    assert.ok(!events.includes('3:advance'));
    assert.equal(state.row.status,'FAILED');
    assert.equal(state.row.delay,null);
    assert.equal(state.attempts.length,1);
    assert.equal(state.attempts[0][2],'FAILED');
    assert.ok(!JSON.stringify(state.attempts).includes('private'));
    assert.equal(state.receipt,undefined);
  }
});

test('an unreclaimed lease can log failure after expiry, while a pre-post lock error cannot',async()=>{
  for(const opts of [{fault:true},{balance:0n}]){
    const {prisma,state}=fixture(opts);
    // Recovery SQL must match the lease without requiring it to be unexpired.
    await processOne(prisma);
    assert.equal(state.attempts[0][2],opts.fault?'RETRY':'FAILED');
  }
  const {prisma,state}=fixture({lockError:true});
  await assert.rejects(processOne(prisma),/lock error/);
  assert.equal(state.attempts.length,0);
});

test('ambiguous post-commit failure never adds a second attempt',async()=>{
  const {prisma,state}=fixture({lostResponse:true});
  await processOne(prisma);
  assert.equal(state.attempts.length,1);
  assert.equal(state.row.status,'SUCCEEDED');
  assert.equal(await processOne(prisma),false);
});

test('shutdown cancels sleep and prevents any further claims',{timeout:1500},async()=>{
  const control=new AbortController();
  let calls=0;
  const idle={$transaction:async()=>{calls++;return null;}};
  const worker=runWorker(idle,{pollMs:60000,batchSize:2},control.signal);
  await new Promise(resolve=>setImmediate(resolve));
  control.abort();
  await worker;
  assert.equal(await runBatch(idle,2,control.signal),0);
  assert.equal(calls,1);
});
