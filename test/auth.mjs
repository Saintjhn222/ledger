// Standalone HTTP checks. No Prisma client or database connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import argon2 from 'argon2';

const origin = 'http://127.0.0.1:3000';
Object.assign(process.env, {
  SESSION_COOKIE_NAME: 'ledger_sid',
  SESSION_TTL_SECONDS: '28800',
  SESSION_COOKIE_SECURE: 'false',
  APP_ORIGIN: origin,
});
const { createApp } = await import('../src/app.js');
const { requireCustomerAccount } = await import('../src/auth.js');
const credentials = { email: 'alice@example.test', password: 'test-only password 123' };

function fixture() {
  const users = [], sessions = [];
  const project = (row, select) => row && select
    ? Object.fromEntries(Object.keys(select).filter(k => select[k]).map(k => [k, row[k]]))
    : row ?? null;
  const matches = where => row => Object.entries(where).every(([key, value]) =>
    value?.gt ? row[key] > value.gt : row[key] === value);
  const prisma = {
    async $queryRaw(parts, ...values) {
      const sql = parts.join('?').replace(/\s+/g, ' ').trim();
      if (sql.startsWith('INSERT INTO public.users')) {
        assert.match(sql, /ON CONFLICT \(email\) DO NOTHING RETURNING id, email$/);
        const [email, passwordHash] = values;
        if (users.some(u => u.email === email)) return [];
        const id = randomUUID();
        users.push({ id, email, passwordHash });
        return [{ id, email }];
      }
      assert.match(sql, /^SELECT "userId" FROM public.sessions WHERE "tokenHash" = \? AND "revokedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP$/);
      return sessions.filter(matches({ tokenHash: values[0], revokedAt: null, expiresAt: { gt: new Date() } }))
        .map(({ userId }) => ({ userId }));
    },
    async $executeRaw(parts, ...values) {
      const sql = parts.join('?').replace(/\s+/g, ' ').trim();
      if (sql.startsWith('UPDATE public.sessions')) {
        assert.equal(sql, 'UPDATE public.sessions SET "revokedAt" = CURRENT_TIMESTAMP WHERE "tokenHash" = ? AND "revokedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP');
        const now = new Date();
        const rows = sessions.filter(matches({tokenHash: values[0], revokedAt: null, expiresAt: { gt: now }}));
        for (const row of rows) row.revokedAt = now;
        return rows.length;
      }
      assert.equal(sql, `INSERT INTO public.sessions ("userId", "tokenHash", "expiresAt") VALUES (?::uuid, ?, CURRENT_TIMESTAMP + ?::int * INTERVAL '1 second')`);
      const [userId,tokenHash,seconds] = values;
      assert.equal(seconds,28800);
      sessions.push({ userId, tokenHash, expiresAt: new Date(Date.now()+seconds*1000), revokedAt: null });
      return 1;
    },
    user: {
      async findUnique({ where, select }) {
        return project(users.find(matches(where)), select);
      },
    },
  };
  const api = request(createApp({ prisma }));
  const post = path => api.post(path).set('X-Ledger-Request', '1');
  return { api, post, users, sessions };
}

function publicResponse(res) {
  assert.doesNotMatch(res.text, /password|tokenHash|\$argon2id\$/i);
}

test('registration validates credentials, enforces unique email and salts Argon2id hashes', async () => {
  const { post, users } = fixture();
  const register = body => post('/register').send(body);
  await register({ ...credentials, email: 'invalid' }).expect(400);
  await register({ ...credentials, password: 'a'.repeat(14) }).expect(400);
  await register({ ...credentials, password: 'a'.repeat(129) }).expect(400);
  await register(credentials).expect(201).expect(publicResponse);
  await register({ ...credentials, email: credentials.email.toUpperCase() }).expect(409);
  await register({ ...credentials, email: 'bob@example.test' }).expect(201);
  assert.equal(users.length, 2);
  assert.notEqual(users[0].passwordHash.split('$')[4], users[1].passwordHash.split('$')[4]);
  for (const user of users) {
    assert.match(user.passwordHash, /^\$argon2id\$/);
    const [, memory, iterations] = /m=(\d+),t=(\d+),p=1\$/.exec(user.passwordHash);
    assert.ok(Number(memory) >= 19456 && Number(iterations) >= 2);
    assert.equal(await argon2.verify(user.passwordHash, credentials.password), true);
    assert.ok(!JSON.stringify(user).includes(credentials.password));
  }
});

test('login, session lookup, cookie flags, logout and replay', async () => {
  const { api, post, users, sessions } = fixture();
  await post('/register').send(credentials).expect(201);
  const login = body => post('/login').send(body);
  const wrong = await login({ ...credentials, password: 'wrong password 12345' }).expect(401);
  const unknown = await login({ ...credentials, email: 'nobody@example.test' }).expect(401);
  assert.deepEqual(wrong.body, unknown.body);
  assert.equal(sessions.length, 0);
  const result = await login(credentials).expect(200).expect(publicResponse);
  const [header] = result.headers['set-cookie'];
  for (const flag of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=28800']) {
    assert.ok(header.split('; ').includes(flag), flag);
  }
  assert.doesNotMatch(header, /; (Secure|Domain=)/i);
  const cookie = header.split(';')[0];
  assert.match(cookie, /^ledger_sid=.+/);
  const token = cookie.slice('ledger_sid='.length);
  assert.equal(Buffer.from(token, 'base64url').length, 32);
  assert.equal(sessions.length, 1);
  const [session] = sessions;
  assert.equal(session.tokenHash, createHash('sha256').update(token).digest('hex'));
  assert.ok(!JSON.stringify(session).includes(token));
  assert.ok(!result.text.includes(token));
  assert.ok(Math.abs(session.expiresAt.getTime() - Date.now() - 28800000) < 5000);
  const me = () => api.get('/me').set('Cookie', cookie);
  await api.get('/me').expect(401);
  await api.get('/me').set('Cookie', 'ledger_sid=forged').expect(401);
  const profile = await me().expect(200).expect(publicResponse);
  const identity = profile.body.user ?? profile.body;
  assert.equal(identity.id, users[0].id);
  assert.equal(identity.email, credentials.email);
  const expiry = session.expiresAt;
  session.expiresAt = new Date(0);
  await me().expect(401);
  await post('/logout').set('Cookie', cookie).expect(401);
  assert.equal(session.revokedAt, null);
  session.expiresAt = expiry;
  await api.post('/logout').set('Cookie', cookie).expect(403);
  await me().expect(200);
  const logout = await post('/logout').set('Cookie', cookie).expect(204);
  assert.match(logout.headers['set-cookie'][0], /^ledger_sid=;.*(?:1970|Max-Age=0)/);
  assert.ok(session.revokedAt instanceof Date);
  await me().expect(401);
});

test('write guards reject missing headers and foreign origins, allow local origin', async () => {
  const { api, post, users } = fixture();
  for (const path of ['/register', '/login', '/logout']) {
    await api.post(path).expect(403);
    await post(path).set('Origin', 'https://foreign.example').expect(403);
  }
  assert.equal(users.length, 0);
  await post('/register').type('form').send(credentials).expect(400);
  await post('/login').set('Host', 'foreign.example').send(credentials).expect(403);
  await post('/register').set('Origin', origin).send(credentials).expect(201);
});

test('ownership helper accepts only CUSTOMER accounts', () => {
  const customer = { kind: 'CUSTOMER' };
  assert.equal(requireCustomerAccount(customer), customer);
  for (const account of [null, {}, { kind: 'OPENING_EQUITY' }]) {
    assert.throws(() => requireCustomerAccount(account), { status: 403 });
  }
});

test('registration and login have independent limits of 10 requests per IP', async () => {
  const { post } = fixture();
  for (const path of ['/register', '/login']) {
    for (let i = 0; i < 10; i++) await post(path).send({}).expect(400);
    await post(path).send({}).expect(429);
  }
});
