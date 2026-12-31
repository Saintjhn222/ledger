// Sequential, synthetic ledger_test fixtures only. Keep other workers stopped.
// Run after Project 2 live checks with STAGE5_QA_RUN=approved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import request from 'supertest';
import { createPrisma } from '../src/prisma/client.js';
import { createApp } from '../src/app.js';
import { verifyTarget } from '../src/target.js';
import { requireEquity, reconcile } from '../src/ledger.js';
import { processOne } from '../src/scheduler-worker.js';
import { configureHttp, connectTest, pins, testUrl } from './stage5-target.mjs';

async function runtime() {
  const db = createPrisma(testUrl());
  await db.$transaction(tx => verifyTarget(tx, pins));
  return db;
}

// No altered application SQL. Check the claimed ID before commit so an
// unrelated due schedule cannot be processed, even if it appears mid-run.
function work(db, id, hooks = {}) {
  let number = 0;
  return processOne({
    async $transaction(callback) {
      const n = ++number;
      if (n === 3) await hooks.afterAbort?.();
      const result = await db.$transaction(async tx => {
        const value = await callback(tx);
        if (n === 1 && value) {
          assert.equal(value.scheduleId, id, 'Unexpected schedule. Use an isolated, idle fixture.');
          await hooks.claimLocked?.(tx);
        }
        if (n === 2) await hooks.beforeCommit?.(tx);
        return value;
      });
      if (n === 1 && result) await hooks.claimed?.(result);
      if (n === 2) await hooks.committed?.();
      return result;
    }
  });
}

async function child(mode, id) {
  const db = await runtime();
  try {
    const taken = await work(db, id, {
      async beforeCommit(tx) {
        if (mode !== 'crash') return;
        const row = await tx.occurrence.findFirstOrThrow({ where: { scheduleId:id } });
        assert.equal(row.status, 'SUCCEEDED');
        assert.equal(await tx.ledgerEntry.count({ where:{ transactionId:row.transactionId } }), 2);
        process.exit(81); // Terminate this test child with an open PostgreSQL transaction.
      },
      committed() { if (mode === 'commit') process.exit(82); }
    });
    assert.equal(mode, 'restart');
    assert.equal(taken, false);
  } finally { await db.$disconnect(); }
}

function launch(mode, id, expected) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), mode, id],
    { windowsHide:true, timeout:15000, stdio:'ignore' });
  assert.equal(result.status, expected, 'Unexpected child exit during ' + mode);
}

if (process.argv[2]) {
  assert.ok(['crash','commit','restart'].includes(process.argv[2]));
  await child(process.argv[2], process.argv[3]);
} else test('Scheduled payments on isolated PostgreSQL', async t => {
  configureHttp();
  const db = await runtime();
  t.after(() => db.$disconnect());
  const peer = await runtime();
  t.after(() => peer.$disconnect());
  const owner = await connectTest('ledger_migrator');
  t.after(() => owner.end());
  const equity = (await requireEquity(db)).id;
  const api = request(createApp({ prisma:db }));
  const post = (path, actor) => {
    const req = api.post(path).set('Origin',process.env.APP_ORIGIN).set('X-Ledger-Request','1');
    return actor ? req.set('Cookie',actor.cookie) : req;
  };
  const get = (path, actor) => api.get(path).set('Cookie',actor.cookie);
  const run = async (name, fn) => {
    let passed = false;
    await t.test(name, async () => { await fn(); passed = true; });
    assert.ok(passed, 'Stop after ' + name);
  };
  const clock = async () => (await db.$queryRaw`SELECT now() AS stamp`)[0].stamp.getTime();
  const iso = millis => new Date(millis).toISOString();
  const account = async (actor, openingBalance) => (await post('/accounts',actor)
    .send({ name:'Scheduler fixture',openingBalance }).expect(201)).body.id;
  async function user(balance) {
    const credentials = { email:randomUUID()+'@example.test', password:randomUUID() };
    await post('/register').send(credentials).expect(201);
    const login = await post('/login').send(credentials).expect(200);
    const actor = { id:login.body.id, cookie:login.headers['set-cookie'][0].split(';')[0] };
    actor.account = await account(actor,balance);
    return actor;
  }
  const alice = await user('9007199254741993'), bob = await user('0');
  const pay = { senderId:alice.account,receiverId:bob.account,amount:'7' };
  const create = input => post('/schedules',alice).send(input);
  const detail = async id => (await get('/schedules/'+id,alice).expect(200)).body;
  const command = (id,action) => post('/schedules/'+id+'/'+action,alice);
  const balances = () => db.account.findMany({
    where:{id:{in:[alice.account,bob.account]}}, select:{id:true,balance:true}, orderBy:{id:'asc'}
  });
  const occurrence = id => db.occurrence.findFirstOrThrow({where:{scheduleId:id},include:{
    attempts:{orderBy:{attemptNo:'asc'}}
  }});
  // Use the runtime's granted insert columns to seed already-due fixtures.
  async function due({senderId=alice.account,amount=7n,days=null} = {}) {
    const start = await clock() - 2000;
    const end = days === null ? null : iso(start + days * 86400000);
    const [row] = await db.$queryRaw`INSERT INTO public.schedules
      ("ownerId","senderId","receiverId",amount,cadence,"startAt","endAt","nextDueAt")
      VALUES (${alice.id}::uuid,${senderId}::uuid,${bob.account}::uuid,${amount}::bigint,
        ${end ? 'DAILY':'ONCE'}::public."ScheduleCadence",${iso(start)}::timestamptz,
        ${end}::timestamptz,${iso(start)}::timestamptz) RETURNING id`;
    return row.id;
  }

  await run('AC-01/02/08: date, amount, identity, CSRF, no early posting and reserved keys', async () => {
    const before = await balances();
    const start = await clock() + 60000;
    const input = {...pay,cadence:'ONCE',startAt:iso(start)};
    for (const [extra,status] of [
      [{amount:'0'},422],[{amount:'1.1'},422],[{receiverId:alice.account},422],
      [{startAt:iso(start-120000)},422],[{startAt:'2037-02-29T00:00:00Z'},400],
      [{endAt:iso(start)},400],[{cadence:'DAILY'},400],[{senderId:equity},403],
      [{receiverId:equity},403],[{ownerId:bob.id},400]
    ]) await create({...input,...extra}).expect(status);
    await post('/schedules',bob).send(input).expect(403);
    const {id} = (await create(input).expect(201)).body;
    assert.equal(await work(db,id),false);
    const url = '/schedules/'+id;
    await api.get('/schedules').expect(401);
    await api.get(url).expect(401);
    await get(url,bob).expect(403);
    assert.equal((await get('/schedules',bob).expect(200)).body.schedules.length,0);
    assert.deepEqual((await get('/schedules',alice).expect(200)).body.schedules.map(s=>s.id),[id]);
    for (const path of ['/schedules',url+'/pause',url+'/resume',url+'/cancel']) {
      await api.post(path).expect(401);
      await api.post(path).set('Cookie',alice.cookie).expect(403);
      await post(path,alice).set('Origin','https://foreign.example').expect(403);
      if (path !== '/schedules') await post(path,bob).expect(403);
    }
    await post('/transfers',alice).set('Idempotency-Key','scheduler:'+randomUUID()).send(pay).expect(400);
    await command(id,'cancel').expect(200);
    await command(id,'resume').expect(409);
    assert.deepEqual(await balances(),before);
  });

  await run('AC-03/04: competing workers skip held lock, post exactly once and advance UTC day', async () => {
    const id = await due({amount:9007199254740993n,days:1});
    let skipped = false;
    assert.equal(await work(db,id,{async claimLocked(){
      skipped = !(await work(peer,id));
    }}),true);
    assert.ok(skipped);
    const row = await detail(id);
    assert.equal(row.occurrences.length,1);
    const [item] = row.occurrences;
    assert.equal(item.attempts.length,1);
    assert.equal(item.status,'SUCCEEDED');
    assert.equal(item.idempotencyKey,'scheduler:'+item.id);
    assert.equal(Date.parse(row.nextDueAt)-Date.parse(row.startAt),86400000);
    const entries = await db.ledgerEntry.findMany({where:{transactionId:item.transactionId},orderBy:{side:'asc'}});
    assert.deepEqual(entries.map(r=>[r.accountId,r.side,r.amount]),[
      [alice.account,'DEBIT',9007199254740993n],[bob.account,'CREDIT',9007199254740993n]
    ]);
    assert.equal((await db.account.findUniqueOrThrow({where:{id:alice.account}})).balance,1000n);
    await command(id,'cancel').expect(200);
  });

  await run('AC-05: child crash rolls back, lease expires after 30 seconds, restart cannot replay', async () => {
    const id = await due();
    const before = await balances();
    const start = await clock();
    launch('crash',id,81);
    const pending = await occurrence(id);
    assert.equal(pending.status,'PENDING');
    assert.equal(pending.attempts.length,0);
    assert.deepEqual(await balances(),before);
    const lease = pending.nextAttemptAt.getTime();
    assert.ok(lease >= start + 29999 && lease <= await clock() + 30001);
    assert.equal(await work(peer,id),false);
    await sleep(Math.max(0,lease - await clock() + 120));
    launch('commit',id,82);
    launch('restart',id,0);
    const done = await occurrence(id);
    assert.equal(done.id,pending.id);
    assert.equal(done.attempts.length,1);
    assert.equal(done.status,'SUCCEEDED');
    assert.equal(await db.ledgerTransaction.count({where:{idempotencyKey:pending.idempotencyKey}}),1);
    assert.equal((await db.account.findUniqueOrThrow({where:{id:alice.account}})).balance,993n);
  });

  // Force a real PostgreSQL serialization error after all posting writes.
  async function abort(tx) {
    await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION 'QA rollback' USING ERRCODE='40001'; END $$`;
  }
  await run('AC-06: aborted posting, separate audit, exact delays and four-attempt ceiling', async () => {
    const before = await balances();
    const id = await due();
    let count = 0;
    for (const seconds of [5,30,120,null]) {
      let rolledBack = false;
      await work(db,id,{ beforeCommit:abort, async afterAbort(){
        const current = await occurrence(id);
        assert.equal(current.attempts.length,count);
        assert.equal(current.transactionId,null);
        assert.deepEqual(await balances(),before);
        rolledBack = true;
      }});
      assert.ok(rolledBack);
      const row = await occurrence(id);
      assert.equal(row.attempts.length,++count);
      assert.equal(row.attemptCount,count);
      assert.equal(row.status,seconds ? 'RETRY':'FAILED');
      assert.equal(row.attempts.at(-1).outcome,row.status);
      assert.equal(row.attempts.at(-1).errorCode,'TEMPORARILY_UNAVAILABLE');
      assert.deepEqual(await balances(),before);
      assert.equal(await work(peer,id),false);
      if (seconds) {
        assert.equal(row.nextAttemptAt-row.attempts.at(-1).createdAt,seconds*1000);
        if (process.env.SCHEDULER_QA_REAL_DELAYS === '1') await sleep(seconds*1000+100);
        else await db.$executeRaw`UPDATE public.occurrences SET "nextAttemptAt"=now()
          WHERE id=${row.id}::uuid AND status='RETRY'`;
      } else assert.equal(row.nextAttemptAt,null);
    }
    assert.equal((await detail(id)).status,'COMPLETED');
  });

  await run('AC-07/09: insufficient funds and ownership change after claim cause no debit',async()=>{
    const before = await balances();
    const empty = await due({amount:1001n});
    await work(db,empty);
    assert.equal((await occurrence(empty)).attempts[0].errorCode,'INSUFFICIENT_FUNDS');
    const senderId = await account(alice,'40');
    const id = await due({senderId});
    await work(db,id,{ async claimed() {
      const result = await owner.query('UPDATE account_owners SET "userId"=$1 WHERE "accountId"=$2 AND "userId"=$3',
        [bob.id,senderId,alice.id]);
      assert.equal(result.rowCount,1);
    }});
    const row = await occurrence(id);
    assert.equal(row.status,'FAILED');
    assert.equal(row.attempts[0].errorCode,'FORBIDDEN');
    assert.equal(row.transactionId,null);
    assert.equal((await db.account.findUniqueOrThrow({where:{id:senderId}})).balance,40n);
    assert.deepEqual(await balances(),before);
  });

  await run('AC-10: pause and cancel after claim, resume skipping, completion and rollback audit', async () => {
    const before = await balances();
    for (const action of ['pause','cancel']) {
      const id = await due({days:1});
      await work(db,id,{claimed:()=>command(id,action).expect(200)});
      const row = await detail(id);
      assert.equal(row.status,action==='pause'?'PAUSED':'CANCELLED');
      assert.equal(row.occurrences[0].attempts.length,0);
      if (action === 'pause') {
        const resumed = (await command(id,'resume').expect(200)).body;
        assert.equal(resumed.nextDueAt,row.endAt);
        await command(id,'cancel').expect(200);
      }
      await command(id,'resume').expect(409);
    }
    const last = await due({days:0});
    await command(last,'pause').expect(200);
    const resumed = (await command(last,'resume').expect(200)).body;
    assert.equal(resumed.status,'COMPLETED');
    assert.equal(resumed.nextDueAt,null);
    const id = await due();
    await work(db,id,{beforeCommit:abort,afterAbort:()=>command(id,'cancel').expect(200)});
    const cancelled = await detail(id);
    assert.equal(cancelled.status,'CANCELLED');
    assert.equal(cancelled.occurrences[0].attempts[0].outcome,'FAILED');
    assert.deepEqual(await balances(),before);
  });

  await run('AC-11/12: effective grants, immutable audit, no remaining work and exact reconciliation', async () => {
    const grants = await db.$queryRaw`SELECT table_name,privilege_type,column_name FROM information_schema.column_privileges
      WHERE table_schema='public' AND table_name IN ('schedules','occurrences','attempts')
        AND grantee='ledger_app'`;
    const matrix = {
      schedules:['id ownerId senderId receiverId amount cadence startAt endAt nextDueAt status',
        'ownerId senderId receiverId amount cadence startAt endAt nextDueAt','status nextDueAt'],
      occurrences:['id scheduleId dueAt status attemptCount nextAttemptAt idempotencyKey transactionId',
        'id scheduleId dueAt nextAttemptAt idempotencyKey','status attemptCount nextAttemptAt transactionId'],
      attempts:['id occurrenceId attemptNo outcome errorCode createdAt','occurrenceId attemptNo outcome errorCode','']
    };
    for (const [name,columns] of Object.entries(matrix)) {
      for (const [i,privilege] of ['SELECT','INSERT','UPDATE'].entries()) {
        const fields = grants.filter(r=>r.table_name===name && r.privilege_type===privilege).map(r=>r.column_name);
        assert.deepEqual(fields.sort(),columns[i].split(' ').filter(Boolean).sort());
      }
    }
    await assert.rejects(db.$executeRaw`UPDATE attempts SET outcome=outcome WHERE false`,
      e=>e.meta?.code==='42501'||e.meta?.driverAdapterError?.cause?.originalCode==='42501');
    assert.equal(await work(db,null),false);
    assert.equal((await reconcile(db)).ok,true);
    await post('/logout',alice).expect(204);
    await post('/logout',bob).expect(204);
  });
});
