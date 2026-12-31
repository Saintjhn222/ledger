// Run sequentially after Stage 2 and Phase B on the approved ledger_test.
// Synthetic records are retained. These checks never reset or copy the DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import argon2 from 'argon2';
import { createPrisma } from '../src/prisma/client.js';
import { createApp } from '../src/app.js';
import { verifyTarget } from '../src/target.js';
import { reconcile, requireEquity } from '../src/ledger.js';
import { configureHttp, connectTest, pins, testUrl } from './stage5-target.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const credentials = () => ({ email: randomUUID() + '@example.test', password: randomUUID() });
const origin = 'http://127.0.0.1:3000';
const opening = { name: 'Stage 5 customer', openingBalance: '100' };
const post = (api, path) => api.post(path).set('Origin', origin).set('X-Ledger-Request', '1');
const cookie = res => res.headers['set-cookie'][0].split(';')[0];
const tokenOf = header => header.slice('ledger_sid='.length);
const endpoints = id => ['/accounts/' + id + '/balance', '/accounts/' + id + '/transactions'];

// Only transaction delegates are instrumented. Every query still executes on PostgreSQL.
function observe(prisma, callback) {
  return new Proxy(prisma, {
    get(target, key) {
      if (key !== '$transaction') return target[key];
      return (work, options) => prisma.$transaction(tx => callback(tx, work), options);
    }
  });
}

test('Stage 5 authenticated ledger on isolated PostgreSQL', async t => {
  configureHttp();
  const owner = await connectTest('ledger_migrator');
  t.after(() => owner.end());
  const db = createPrisma(testUrl());
  t.after(() => db.$disconnect());
  await db.$transaction(tx => verifyTarget(tx, pins));
  const equity = (await requireEquity(db)).id;
  const run = async (name, action) => {
    let passed = false;
    await t.test(name, async () => { await action(); passed = true; });
    assert.ok(passed, 'Stopped after ' + name);
  };
  const api = request(createApp({ prisma: db }));
  const alice = credentials(), bob = { ...credentials(), password: alice.password };
  let a, b, aliceCookie, bobCookie, legacy, transfer;
  const register = data => post(api, '/register').send(data);
  const login = data => post(api, '/login').send(data);
  const get = (auth, path) => api.get(path).set('Cookie', auth);
  const create = auth => post(api, '/accounts').set('Cookie', auth).send(opening);
  const send = (auth, input, key, client = api) => post(client, '/transfers')
    .set('Cookie', auth).set('Idempotency-Key', key).send(input);
  const key = randomUUID();
  const counts = async () => Promise.all([
    db.account.count(), db.accountOwner.count(), db.ledgerTransaction.count(), db.ledgerEntry.count()
  ]);

  await run('AC-14 and AC-15: migration checksums and enabled ledger triggers', async () => {
    const migrations = (await owner.query(`
      SELECT migration_name,checksum FROM public._prisma_migrations
      WHERE rolled_back_at IS NULL AND finished_at IS NOT NULL ORDER BY migration_name`)).rows;
    const expected = ['20261229210000_initial_ledger','20261230160000_protect_ledger_history',
      '20261231190000_add_user_sessions_and_account_ownership',
      '20270101000000_add_payment_scheduler'];
    assert.deepEqual(migrations.map(row => row.migration_name), expected);
    for (const { migration_name, checksum } of migrations) {
      assert.equal(sha(readFileSync('prisma/migrations/' + migration_name + '/migration.sql')), checksum);
    }
    const triggers = await owner.query(`
      SELECT tgname,tgenabled,tgfoid='public.reject_ledger_mutation()'::regprocedure AS protected
      FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN
      ('public.accounts'::regclass,'public.ledger_transactions'::regclass,'public.ledger_entries'::regclass)`);
    assert.equal(triggers.rowCount, 7);
    assert.equal(triggers.rows.filter(r => r.protected).length, 5);
    assert.ok(triggers.rows.every(r => r.tgenabled === 'O'));
  });

  await run('AC-01/02: duplicate registration race, normalized email, Argon2id and distinct salts', async () => {
    const responses = await Promise.all([register(alice), register({ ...alice, email: ' ' + alice.email.toUpperCase() + ' ' })]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
    await register(alice).expect(409);
    await register(bob).expect(201);
    for (const length of [14, 129]) await register({ ...credentials(), password: 'x'.repeat(length) }).expect(400);
    for (const length of [15, 128]) await register({ ...credentials(), password: 'x'.repeat(length) }).expect(201);
    const users = await db.user.findMany({ where: { email: { in: [alice.email, bob.email] } },
      select: { email: true, passwordHash: true, id: true } });
    assert.equal(users.length, 2);
    const salts = new Set();
    for (const { passwordHash } of users) {
      assert.ok(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/.test(passwordHash));
      assert.ok(await argon2.verify(passwordHash, alice.password));
      salts.add(passwordHash.split('$')[4]);
    }
    assert.equal(salts.size, 2);
  });

  await run('AC-03 through AC-06: generic 401, cookie attributes, SHA-256 persistence and identity', async () => {
    const bad = await login({ ...alice, password: randomUUID() }).expect(401);
    const unknown = await login(credentials()).expect(401);
    assert.deepEqual(unknown.body, bad.body);
    const success = await login(alice).expect(200);
    aliceCookie = cookie(success);
    bobCookie = cookie(await login(bob).expect(200));
    const flags = success.headers['set-cookie'][0].split('; ').slice(1);
    for (const flag of ['HttpOnly','SameSite=Lax','Path=/','Max-Age=28800']) assert.ok(flags.includes(flag));
    assert.ok(!flags.some(flag => /^(Secure|Domain=)/i.test(flag)));
    const token = tokenOf(aliceCookie);
    assert.equal(Buffer.from(token,'base64url').length,32);
    const rows = await db.$queryRaw`SELECT "userId", "revokedAt",
      EXTRACT(EPOCH FROM "expiresAt" - CURRENT_TIMESTAMP)::integer AS ttl FROM public.sessions
      WHERE "tokenHash"=${sha(token)}`;
    assert.equal(rows.length,1);
    assert.ok(rows[0].ttl >= 28790 && rows[0].ttl <= 28800, 'Session must last eight hours on the database clock');
    assert.equal(rows[0].revokedAt,null);
    assert.equal((await db.$queryRaw`SELECT 1 FROM public.sessions WHERE "tokenHash"=${token}`).length,0);
    const profile = await get(aliceCookie,'/me').expect(200);
    assert.deepEqual(profile.body,{ id: rows[0].userId, email: alice.email });
    assert.deepEqual(profile.body,success.body);
    process.env.SESSION_COOKIE_SECURE = 'true';
    process.env.APP_ORIGIN = 'https://127.0.0.1:3000';
    try {
      const secure = request(createApp({prisma:db}));
      const response = await secure.post('/login').set('X-Ledger-Request','1')
        .set('Origin',process.env.APP_ORIGIN).send(alice).expect(200);
      assert.ok(response.headers['set-cookie'][0].split('; ').includes('Secure'));
      await secure.post('/logout').set('X-Ledger-Request','1').set('Cookie',cookie(response)).expect(204);
    } finally { configureHttp(); }
  });

  await run('AC-13: both CSRF checks on every POST, invalid owner field and size limit', async () => {
    const before = await counts();
    for (const path of ['/register','/login','/logout','/accounts','/transfers']) {
      await api.post(path).set('Cookie',aliceCookie).send({}).expect(403);
      await api.post(path).set('X-Ledger-Request','1').set('Origin','https://other.example')
        .set('Cookie',aliceCookie).send({}).expect(403);
    }
    await post(api,'/accounts').set('Cookie',aliceCookie).send({...opening,userId:randomUUID()}).expect(400);
    await post(api,'/accounts').set('Cookie',aliceCookie).send({...opening,name:'x'.repeat(16384)}).expect(400);
    assert.deepEqual(await counts(),before);
  });

  await run('AC-10: atomic rollback after account, ownership and balanced opening writes', async () => {
    const before = await counts();
    let observed = false;
    const faulty = observe(db, async (tx,work) => {
      const row = await work(tx);
      const link = await tx.accountOwner.findUnique({ where:{accountId:row.id} });
      const entries = await tx.ledgerEntry.count({ where:{ accountId:row.id } });
      observed = Boolean(link && entries === 1);
      throw Error('synthetic rollback marker');
    });
    const response = await post(request(createApp({ prisma:faulty })),'/accounts')
      .set('Cookie',aliceCookie).send(opening).expect(500);
    assert.ok(observed && !response.text.includes('synthetic rollback marker'));
    assert.deepEqual(await counts(),before);
  });

  await run('AC-09/10: cross-user receipts, exact entries and sender check before replay', async () => {
    [a,b] = await Promise.all([create(aliceCookie).expect(201),create(bobCookie).expect(201)].map(async task => (await task).body.id));
    for (const [auth,id] of [[aliceCookie,a],[bobCookie,b]]) {
      const me = await get(auth,'/me').expect(200);
      const link = await db.accountOwner.findUniqueOrThrow({where:{accountId:id}});
      assert.equal(link.userId,me.body.id);
    }
    transfer = {senderId:a,receiverId:b,amount:'37'};
    const [first,replay] = await Promise.all([send(aliceCookie,transfer,key).expect(201),send(aliceCookie,transfer,key).expect(201)]);
    assert.deepEqual(first.body,replay.body);
    const before = await counts();
    let probes = 0;
    const instrumented = observe(db, (tx,work) => work(new Proxy(tx,{
      get(target,property) {
        if (property === 'ledgerTransaction') probes++;
        return target[property];
      }
    })));
    const client = request(createApp({prisma:instrumented}));
    for (const path of endpoints(a)) await get(bobCookie,path).expect(403);
    for (const amount of ['37','38']) await send(bobCookie,{...transfer,amount},key,client).expect(403);
    await send(bobCookie,transfer,randomUUID(),client).expect(403);
    assert.equal(probes,0);
    assert.deepEqual(await counts(),before);
    const lines = await db.ledgerEntry.findMany({where:{transactionId:first.body.transactionId},orderBy:{side:'asc'}});
    assert.deepEqual(lines.map(e=>[e.accountId,e.side,e.amount]),[[a,'DEBIT',37n],[b,'CREDIT',37n]]);
    for (const [auth,id,value] of [[aliceCookie,a,'63'],[bobCookie,b,'137']]) {
      const [balance,history] = endpoints(id);
      assert.equal((await get(auth,balance).expect(200)).body.balance,value);
      assert.equal((await get(auth,history).expect(200)).body.transactions.length,2);
    }
  });

  await run('AC-11: unassigned customer and equity denied in both transfer directions and reads', async () => {
    legacy = (await db.account.create({ data: {name:'Stage 5 legacy',balance:0n,kind:'CUSTOMER'} })).id;
    const before = await counts();
    for (const id of [legacy,equity]) {
      for (const path of endpoints(id)) await get(aliceCookie,path).expect(403);
      await send(aliceCookie,{...transfer,senderId:id},randomUUID()).expect(403);
      await send(aliceCookie,{...transfer,receiverId:id},randomUUID()).expect(403);
      assert.equal(await db.accountOwner.count({where:{accountId:id}}),0);
    }
    assert.deepEqual(await counts(),before);
  });

  await run('AC-07/08: logout, replay, missing, invalid and expired sessions across all protected routes', async () => {
    const me = await get(aliceCookie,'/me').expect(200);
    const expired = randomBytes(32).toString('base64url');
    await db.$executeRaw`INSERT INTO public.sessions ("userId","tokenHash","expiresAt")
      VALUES (${me.body.id}::uuid,${sha(expired)},CURRENT_TIMESTAMP - INTERVAL '1 hour')`;
    const logout = await post(api,'/logout').set('Cookie',aliceCookie).expect(204);
    assert.ok(logout.headers['set-cookie'][0].startsWith('ledger_sid=;'));
    const revoked = await db.$queryRaw`SELECT "revokedAt" FROM public.sessions WHERE "tokenHash"=${sha(tokenOf(aliceCookie))}`;
    assert.ok(revoked[0].revokedAt instanceof Date);
    const before = await counts();
    const [balance, history] = endpoints(a);
    const checks = {
      'GET /me': () => api.get('/me'),
      'GET balance': () => api.get(balance),
      'GET transactions': () => api.get(history),
      'POST /accounts': () => post(api,'/accounts').send(opening),
      'POST /transfers': () => post(api,'/transfers').set('Idempotency-Key',key).send(transfer),
      'POST /logout': () => post(api,'/logout')
    };
    const cookies = {
      missing: null, forged: 'ledger_sid='+randomBytes(32).toString('base64url'),
      expired: 'ledger_sid='+expired, revoked: aliceCookie
    };
    for (const [kind,auth] of Object.entries(cookies)) {
      for (const [label,make] of Object.entries(checks)) {
        const req = make();
        if (auth) req.set('Cookie',auth);
        assert.equal((await req).status,401,kind+' session on '+label);
      }
    }
    const rejected = await db.$queryRaw`SELECT "revokedAt" FROM public.sessions WHERE "tokenHash"=${sha(expired)}`;
    assert.equal(rejected[0].revokedAt,null,'An expired session cannot be revoked by logout');
    assert.deepEqual(await counts(),before);
    await get(bobCookie,'/me').expect(200);
    const race = await Promise.all([1,2].map(() => post(api,'/logout').set('Cookie',bobCookie)));
    assert.deepEqual(race.map(r => r.status).sort(),[204,401]);
  });

  await run('AC-12: independent 10 request limits for registration and login', async () => {
    const fresh = request(createApp({prisma:db}));
    for (const path of ['/register','/login']) {
      const body = {...alice,password:randomUUID()};
      for (let i=0; i<10; i++) await post(fresh,path).send(body).expect(path==='/register'?409:401);
      const response = await post(fresh,path).send(body).expect(429);
      assert.ok(Number(response.headers['retry-after']) > 880 && Number(response.headers['retry-after']) <= 900);
    }
  });
  await run('AC-16: final exact ledger reconciliation', async () => {
    assert.equal((await reconcile(db)).ok,true);
  });
  t.diagnostic('Synthetic unassigned account in ledger_test: ' + legacy);
});
