// Supertest against the actual Express and ledger code. In-memory storage
// models single-request rollback only, not PostgreSQL locks or constraints.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid, randomBytes, createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';

Object.assign(process.env, {
  SESSION_COOKIE_NAME: 'ledger_sid', SESSION_COOKIE_SECURE: 'false',
  SESSION_TTL_SECONDS: '28800', APP_ORIGIN: 'http://127.0.0.1:3000',
});
const equity = '00000000-0000-4000-8000-000000000001';
const balance = id => '/accounts/' + id + '/balance';
const history = id => '/accounts/' + id + '/transactions';
const opening = { name: 'Customer', openingBalance: '10' };

function fixture() {
  const legacy = uuid();
  const state = {
    accounts: new Map([
      [equity, { id: equity, kind: 'OPENING_EQUITY', balance: null }],
      [legacy, { id: legacy, kind: 'CUSTOMER', balance: 0n }],
    ]),
    owners: new Map(), transactions: [], entries: [],
  };
  const events = [];
  const faults = {};
  const sessions = new Map();
  function session(extra = {}) {
    const token = randomBytes(32).toString('base64url');
    const row = { userId: uuid(), expiresAt: Date.now() + 60000, revokedAt: null, ...extra };
    sessions.set(createHash('sha256').update(token).digest('hex'), row);
    return { cookie: 'ledger_sid=' + token, id: row.userId };
  }

  function adapter(db) {
    function transaction(data) {
      const row = { ...data, id: uuid(), createdAt: new Date() };
      db.transactions.push(row);
      return row;
    }
    return {
      account: {
        findMany: () => [db.accounts.get(equity)],
        create({ data }) {
          const row = { ...data, id: uuid(), createdAt: new Date() };
          db.accounts.set(row.id, row);
          return row;
        },
        findUnique({ where: { id } }) {
          events.push(id);
          const row = db.accounts.get(id);
          return row && { ...row, ownership: db.owners.get(id) ?? null };
        },
        update({ where: { id }, data }) {
          return Object.assign(db.accounts.get(id), data);
        },
      },
      accountOwner: {
        create({ data }) {
          if (faults.owner) throw Error('owner failure');
          db.owners.set(data.accountId, data);
          return { accountId: data.accountId };
        },
      },
      ledgerTransaction: {
        create: ({ data }) => transaction(data),
        findUnique({ where }) {
          events.push('replay');
          return db.transactions.find(t => t.idempotencyKey === where.idempotencyKey);
        },
      },
      ledgerEntry: {
        createMany({ data }) {
          if (faults.entries) throw Error('entry failure');
          db.entries.push(...data);
          return { count: data.length };
        },
      },
      $queryRaw(parts, ...args) {
        const sql = parts.join('?');
        if (sql.includes('FROM public.sessions')) {
          assert.match(sql, /"revokedAt" IS NULL/);
          assert.match(sql, /"expiresAt" > CURRENT_TIMESTAMP/);
          const row = sessions.get(args[0]);
          return row && !row.revokedAt && row.expiresAt > Date.now() ? [{ userId: row.userId }] : [];
        }
        if (sql.includes('FOR UPDATE')) {
          events.push('lock');
          return args.map(id => db.accounts.get(id)).filter(a => a?.kind === 'CUSTOMER');
        }
        if (sql.includes('INSERT INTO public.ledger_transactions')) {
          const [senderId, receiverId, amount, idempotencyKey] = args;
          return [transaction({ senderId, receiverId, amount, idempotencyKey, kind: 'TRANSFER' })];
        }
        if (sql.includes('FROM public.ledger_transactions')) {
          return db.transactions.filter(t => [t.senderId, t.receiverId].includes(args[0])).reverse();
        }
        throw Error('Unexpected SQL');
      },
    };
  }
  const prisma = {
    ...adapter(state),
    async $transaction(work) {
      const draft = structuredClone(state);
      const result = await work(adapter(draft));
      Object.assign(state, draft);
      return result;
    },
  };
  const api = request(createApp({ prisma }));
  const get = (user, path) => api.get(path).set('Cookie', user.cookie);
  const post = (user, path) => api.post(path).set('Cookie', user.cookie).set('X-Ledger-Request', '1');
  const create = async (user, amount = '10') =>
    (await post(user, '/accounts').send({ ...opening, openingBalance: amount }).expect(201)).body.id;
  const send = (user, senderId, receiverId, amount = '1', key = uuid()) =>
    post(user, '/transfers').set('Idempotency-Key', key).send({ senderId, receiverId, amount });
  return { api, session, get, post, create, send, state, events, faults, legacy };
}

test('AC-08 missing, unknown, revoked and expired sessions fail on all ledger routes', async () => {
  const { api, session, state, legacy } = fixture();
  const before = structuredClone(state);
  for (const cookie of [null, 'ledger_sid=' + 'A'.repeat(43), session({ revokedAt: new Date() }).cookie,
    session({ expiresAt: Date.now() - 1000 }).cookie]) {
    for (const req of [api.get(balance(legacy)), api.get(history(legacy)),
      api.post('/accounts').send(opening), api.post('/transfers').send({})]) {
      if (cookie) req.set('Cookie', cookie).set('X-Ledger-Request', '1');
      const { body } = await req.expect(401);
      assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message']);
    }
  }
  assert.deepEqual(state, before);
});

test('Both ledger writes require the custom header and reject a foreign origin', async () => {
  const { api, session, post, state } = fixture();
  const user = session();
  for (const path of ['/accounts', '/transfers']) {
    await api.post(path).set('Cookie', user.cookie).send(opening).expect(403);
    await post(user, path).set('Origin', 'https://foreign.example').send(opening).expect(403);
  }
  await post(user, '/accounts').send({ ...opening, name: 'x'.repeat(16384) }).expect(400);
  await post(user, '/accounts').send({ ...opening, userId: uuid() }).expect(400);
  assert.equal(state.accounts.size, 2);
});

test('AC-09 unauthorized sender cannot probe a used key or replay a receipt', async () => {
  const { session, get, create, send, state, events } = fixture();
  const alice = session(), bob = session(), key = uuid();
  const a = await create(alice), b = await create(bob);
  await send(alice, a, b, '3', key).expect(201);
  const before = structuredClone(state);
  for (const path of [balance(a), history(a)]) await get(bob, path).expect(403);
  events.length = 0;
  for (const amount of ['3', '4']) await send(bob, a, b, amount, key).expect(403);
  await send(bob, a, b).expect(403);
  assert.ok(!events.includes('replay') && !events.includes('lock'));
  assert.deepEqual(state, before);
});

test('AC-10 owner linking, exact cross-user transfer, balanced entries and one replay', async () => {
  const { session, get, create, send, state, events } = fixture();
  const alice = session(), bob = session(), key = uuid(), large = '9007199254740993';
  const a = await create(alice, large), b = await create(bob, '0');
  assert.equal(state.owners.get(a).userId, alice.id);
  assert.equal(state.owners.get(b).userId, bob.id);
  events.length = 0;
  const { body } = await send(alice, a, b, large, key).expect(201);
  assert.equal(events[0], a);
  assert.ok(events.indexOf('replay') > 0);
  assert.equal(body.amount, large);
  assert.deepEqual((await send(alice, a, b, large, key).expect(201)).body, body);
  await send(alice, a, b, '1', key).expect(409);
  assert.equal((await get(alice, balance(a)).expect(200)).body.balance, '0');
  assert.equal((await get(bob, balance(b)).expect(200)).body.balance, large);
  assert.equal((await get(bob, history(b)).expect(200)).body.transactions.length, 1);
  assert.equal(state.transactions.length, 2);
  assert.equal(state.entries.length, 4);
  for (const row of state.transactions) {
    const entries = state.entries.filter(e => e.transactionId === row.id);
    assert.deepEqual(entries.map(e => [e.accountId, e.side, e.amount]), [
      [row.senderId ?? equity, 'DEBIT', BigInt(large)], [row.receiverId, 'CREDIT', BigInt(large)],
    ]);
  }
});

test('AC-11 legacy and equity are forbidden even if equity has an erroneous owner link', async () => {
  const { session, get, create, send, state, legacy } = fixture();
  const user = session(), a = await create(user);
  state.owners.set(equity, { userId: user.id, accountId: equity });
  const before = structuredClone(state);
  for (const id of [legacy, equity]) {
    await get(user, balance(id)).expect(403);
    await get(user, history(id)).expect(403);
    await send(user, id, a).expect(403);
    await send(user, a, id).expect(403);
  }
  await get(user, balance(uuid())).expect(404);
  assert.deepEqual(state, before);
});

test('Project 1 amounts, insufficient funds and failed ownership or entry writes leave no changes', async () => {
  const { session, create, send, post, state, faults } = fixture();
  const user = session(), a = await create(user), b = await create(user);
  const before = structuredClone(state);
  for (const amount of ['-1', '0', '1.5', 1]) await send(user, a, b, amount).expect(422);
  await send(user, a, a).expect(422);
  await send(user, a, b, '11').expect(409);
  faults.owner = true;
  await post(user, '/accounts').send(opening).expect(500);
  faults.owner = false;
  faults.entries = true;
  await send(user, a, b).expect(500);
  await post(user, '/accounts').send(opening).expect(500);
  assert.deepEqual(state, before);
});
