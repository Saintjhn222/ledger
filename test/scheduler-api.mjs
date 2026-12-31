// Real Express, simulated session lookup, schedules and PostgreSQL clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid, randomBytes, createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';

const origin = 'http://127.0.0.1:3000';
Object.assign(process.env, { APP_ORIGIN: origin, SESSION_COOKIE_SECURE: 'false',
  SESSION_COOKIE_NAME: 'ledger_sid', SESSION_TTL_SECONDS: '28800' });
const startAt = '2040-01-01T12:00:00.000Z';
const daily = { cadence: 'DAILY', endAt: '2040-01-10T12:00:00.000Z' };
const root = '/schedules';
const path = id => root+'/'+id;

function fixture() {
  const sessions = new Map();
  function user() {
    const token = randomBytes(32).toString('base64url');
    const userId = uuid();
    sessions.set(createHash('sha256').update(token).digest('hex'), { userId });
    return { userId, cookie: 'ledger_sid='+token };
  }
  const alice = user(), bob = user(), legacy = uuid(), equity = uuid();
  const senderId = uuid(), receiverId = uuid();
  const accounts = new Map([[legacy,{ kind:'CUSTOMER' }], [equity,{ kind:'OPENING_EQUITY' }],
    [senderId,{ kind:'CUSTOMER', ownership:{ userId:alice.userId } }],
    [receiverId,{ kind:'CUSTOMER', ownership:{ userId:bob.userId } }]]);
  const payment = { senderId, receiverId, amount:'9007199254740993' };
  const once = { ...payment, cadence:'ONCE', startAt };
  const schedules = new Map(), clock = { now:new Date('2040-01-01T00:00:00Z') };
  const prisma = {
    $transaction: fn => fn(prisma),
    account: { findUnique: ({where}) => accounts.get(where.id) },
    schedule: {
      findMany: ({where}) => [...schedules.values()].filter(s => s.ownerId === where.ownerId),
      findUnique: ({where,include}) => {
        assert.ok(include.occurrences.include.attempts);
        const item=schedules.get(where.id);
        return item?.ownerId===where.ownerId ? item : null;
      },
      update: ({where,data}) => Object.assign(schedules.get(where.id), data),
    },
    occurrence: { updateMany: () => ({count:0}) },
    $queryRaw(parts, ...args) {
      const sql = parts.join('?');
      if (sql.includes('public.sessions')) return sessions.has(args[0]) ? [sessions.get(args[0])] : [];
      if (/INSERT INTO public.schedules/i.test(sql)) {
        assert.match(sql, /now\(\)|CURRENT_TIMESTAMP|clock_timestamp\(\)/i);
        const [ownerId,senderId,receiverId,amount,cadence,start,end] = args;
        const startAt=new Date(start), endAt=end && new Date(end);
        if (startAt <= clock.now) return [];
        const row = {id:uuid(), ownerId,senderId,receiverId,amount,cadence,startAt,endAt,
          nextDueAt:startAt,status:'ACTIVE',occurrences:[]};
        schedules.set(row.id,row);
        return [row];
      }
      if (/FOR UPDATE/i.test(sql)) return schedules.has(args[0]) ? [schedules.get(args[0])] : [];
      if (/clock_timestamp/i.test(sql)) return [clock];
      throw Error('Unexpected SQL');
    }
  };
  const api = request(createApp({prisma}));
  const post = (url, who=alice) => api.post(url).set('Cookie',who.cookie)
    .set('X-Ledger-Request','1').set('Origin',origin);
  const get = (url, who=alice) => api.get(url).set('Cookie',who.cookie);
  return { api, alice, bob, once, payment, legacy, equity, post, get, clock, schedules };
}

test('manual transfers cannot claim any scheduler key', async () => {
  const {post,payment}=fixture();
  for (const suffix of ['',uuid(),'arbitrary']) {
    await post('/transfers').set('Idempotency-Key','scheduler:'+suffix).send(payment).expect(400);
  }
});

test('all schedule routes require a session, every write requires CSRF checks', async () => {
  const {api,alice,post}=fixture();
  const id=path(uuid());
  for (const url of [root,id]) await api.get(url).expect(401);
  for (const url of [root,id+'/pause',id+'/resume',id+'/cancel']) {
    await api.post(url).expect(401);
    await api.post(url).set('Cookie',alice.cookie).expect(403);
    await post(url).set('Origin','https://foreign.example').expect(403);
  }
  await post(root).send({data:'a'.repeat(16384)}).expect(400);
});

test('exact UGX, strict UTC calendar and database time validation', async () => {
  const {once,post,clock,schedules}=fixture();
  for (const change of [{amount:'0'},{amount:'-1'},{amount:1},{amount:'1.5'},
    {amount:'9223372036854775808'},{senderId:once.receiverId},{ownerId:uuid()},
    {startAt:'2040-02-30T12:00:00Z'},{startAt:'2040-02-01T12:00:00+03:00'},
    {startAt:clock.now.toISOString()},{cadence:'DAILY'},{cadence:'WEEKLY'},
    {endAt:daily.endAt},{...daily,endAt:'2040-01-01T05:00:00Z'}]) {
    const res=await post(root).send({...once,...change});
    assert.ok([400,422].includes(res.status), JSON.stringify(change));
    assert.deepEqual(Object.keys(res.body.error).sort(),['code','message']);
  }
  assert.equal(schedules.size,0);
  const {body}=await post(root).send(once).expect(201);
  assert.equal(body.amount,once.amount);
  assert.equal(body.nextDueAt,startAt);
});

test('ownership on creation, listing, history and all lifecycle actions', async () => {
  const {once,post,get,bob,legacy,equity,schedules}=fixture();
  await post(root,bob).send(once).expect(403);
  for (const id of [legacy,equity]) {
    await post(root).send({...once,senderId:id}).expect(403);
    await post(root).send({...once,receiverId:id}).expect(403);
  }
  const {body}=await post(root).send(once).expect(201);
  const url=path(body.id);
  schedules.get(body.id).occurrences=[{id:uuid(),status:'FAILED',nextAttemptAt:new Date(),
    attempts:[{attemptNo:1,outcome:'FAILED'}]}];
  assert.equal((await get(root).expect(200)).body.schedules.length,1);
  assert.equal((await get(root,bob).expect(200)).body.schedules.length,0);
  const [failure]=(await get(url).expect(200)).body.occurrences;
  assert.equal(failure.attempts[0].attemptNo,1);
  assert.equal(failure.nextAttemptAt,null);
  await get(url,bob).expect(403);
  for (const action of ['pause','resume','cancel']) await post(url+'/'+action,bob).expect(403);
  assert.equal(schedules.get(body.id).status,'ACTIVE');
});

test('resume skips paused dates without shifting UTC anchor; cancellation is final', async () => {
  const {once,post,clock}=fixture();
  const url=path((await post(root).send({...once,...daily}).expect(201)).body.id);
  assert.equal((await post(url+'/pause').expect(200)).body.status,'PAUSED');
  clock.now=new Date('2040-01-04T13:00:00Z');
  assert.equal((await post(url+'/resume').expect(200)).body.nextDueAt,'2040-01-05T12:00:00.000Z');
  const {body}=await post(url+'/cancel').expect(200);
  assert.equal(body.status,'CANCELLED');
  assert.equal(body.nextDueAt,null);
  await post(url+'/resume').expect(409);
  await post(url+'/pause').expect(409);
});

test('resuming after the last due time completes both cadences', async () => {
  for (const cadence of [{},daily]) {
    const {once,post,clock}=fixture();
    const url=path((await post(root).send({...once,...cadence}).expect(201)).body.id);
    await post(url+'/pause').expect(200);
    clock.now=new Date('2040-01-11T00:00:00Z');
    const {body}=await post(url+'/resume').expect(200);
    assert.equal(body.status,'COMPLETED');
    assert.equal(body.nextDueAt,null);
  }
});
