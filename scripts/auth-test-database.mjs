// Stage 5. Inspect first, then run the existing pinned test migration command.
import pg from 'pg';
import dotenv from 'dotenv';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash, randomUUID, randomBytes } from 'node:crypto';

const env = dotenv.parse(readFileSync('.env'));
const mode = process.argv[2] ?? 'inspect';
assert(['inspect', 'grant', 'scheduler-grant', 'check', 'scheduler-check'].includes(mode));
const runtimeProbe = mode === 'check' || mode === 'scheduler-check';
const role = runtimeProbe ? 'ledger_app' : 'ledger_migrator';
const url = new URL(runtimeProbe ? env.DATABASE_URL : env.TEST_MIGRATION_DATABASE_URL);
assert(url.username === role && url.pathname === (runtimeProbe ? '/ledger_dev' : '/ledger_test'));
assert(url.hostname === 'localhost' && url.port === '5432');
const client = new pg.Client({
  host: '::1', database: 'ledger_test', port: 5432, user: role,
  password: decodeURIComponent(url.password), connectionTimeoutMillis: 5000,
  options: '-c statement_timeout=15000 -c lock_timeout=3000' +
    (mode === 'inspect' ? ' -c default_transaction_read_only=on' : ''),
});
const query = async (sql, args) => (await client.query(sql, args)).rows;
let stage = 'identity';
try {
  await client.connect();
  const [pin] = await query(`SELECT current_user,session_user,current_database(),oid::text,
    host(inet_server_addr()),inet_server_port(),current_setting('server_version_num') AS v,
    pg_get_userbyid(datdba) AS owner,has_database_privilege('ledger_app',oid,'CONNECT') AS connect,
    has_database_privilege(current_user,oid,'CONNECT WITH GRANT OPTION') AS can_grant,
    has_schema_privilege('ledger_app','public','USAGE') AS usage,
    has_function_privilege('pg_control_system()','EXECUTE') AS control
    FROM pg_database WHERE datname=current_database()`);
  assert.deepEqual(Object.values(pin).slice(0,6), [role,role,'ledger_test','16780','::1',5432]);
  assert(pin.v.startsWith('19'));
  console.log(pin);
  assert(pin.control);
  assert.equal((await query('SELECT system_identifier::text AS id FROM pg_catalog.pg_control_system()'))[0].id,'7723573707994057444');
  stage = 'inventory';
  if (!runtimeProbe) {
    const history = await query(`SELECT migration_name,checksum,finished_at IS NOT NULL AND rolled_back_at IS NULL
      AND applied_steps_count=1 AS ok FROM public._prisma_migrations ORDER BY migration_name`);
    const names = ['20261229210000_initial_ledger','20261230160000_protect_ledger_history',
      '20261231190000_add_user_sessions_and_account_ownership','20270101000000_add_payment_scheduler'];
    assert(history.length===4 || (mode!=='scheduler-grant' && history.length===3)
      || (mode==='inspect' && history.length===2));
    history.forEach(({migration_name,checksum,ok}, i) => {
      assert(ok && migration_name===names[i]);
      assert.equal(checksum,createHash('sha256').update(readFileSync('prisma/migrations/'+migration_name+'/migration.sql')).digest('hex'));
    });
    console.log('verified migration checksums',history.length);
    console.log(await query(`SELECT relname,relacl::text FROM pg_class
      WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname`));
    console.log(await query('SELECT kind,count(*) FROM public.accounts GROUP BY kind'),
      await query('SELECT count(*) FROM public.ledger_transactions'));
    const [triggers] = await query(`SELECT count(*) FILTER (WHERE tgenabled='O') AS enabled,
      md5(string_agg(pg_get_triggerdef(t.oid)||pg_get_functiondef(t.tgfoid),',' ORDER BY tgname)) AS digest
      FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      WHERE relnamespace='public'::regnamespace AND NOT tgisinternal`);
    assert.equal(triggers.enabled,'7');
    console.log(triggers);
  }
  if (mode==='scheduler-grant') {
    stage='scheduler test grants';
    const sql=readFileSync('prisma/operations/scheduler-test-grants.sql','utf8');
    const runtime=readFileSync('prisma/operations/scheduler-runtime-grants.sql','utf8');
    assert.equal(sql.slice(sql.indexOf('GRANT SELECT')).replaceAll('\r\n','\n'),
      runtime.slice(runtime.indexOf('GRANT SELECT')).replaceAll('\r\n','\n'));
    await client.query(sql);
    console.log('scheduler test grants verified');
  }
  if (mode==='grant') {
    stage='test grants';
    await client.query(readFileSync('prisma/operations/auth-test-grants.sql','utf8'));
    console.log('test grants verified');
  }
  if (runtimeProbe) {
    stage='runtime permission probe';
    await query('BEGIN');
    try {
      const email=randomUUID()+'@example.test';
      const tokenHash=createHash('sha256').update(randomBytes(32)).digest('hex');
      const insert=`INSERT INTO public.users (email,"passwordHash") VALUES ($1,$2)
        ON CONFLICT (email) DO NOTHING RETURNING id,email`;
      const [user]=await query(insert,[email,'disabled-test-record']);
      assert.equal(user.email,email);
      assert.equal((await query(insert,[email,'disabled-test-record'])).length,0);
      await query(`INSERT INTO public.sessions ("userId","tokenHash","expiresAt")
        VALUES ($1,$2,CURRENT_TIMESTAMP+interval '8 hours')`,[user.id,tokenHash]);
      const active=()=>query(`SELECT "userId" FROM public.sessions
        WHERE "tokenHash"=$1 AND "revokedAt" IS NULL AND "expiresAt">CURRENT_TIMESTAMP`,[tokenHash]);
      assert.equal((await active())[0].userId,user.id);
      await query('UPDATE public.sessions SET "revokedAt"=CURRENT_TIMESTAMP WHERE "tokenHash"=$1',[tokenHash]);
      assert.equal((await active()).length,0);
      const [account]=await query("INSERT INTO public.accounts(name,kind,balance) VALUES ('QA','CUSTOMER',0) RETURNING id");
      const [owner]=await query(`INSERT INTO public.account_owners("accountId","userId")
        VALUES($1,$2) RETURNING "accountId"`,[account.id,user.id]);
      assert.equal(owner.accountId,account.id);
      if (mode==='scheduler-check') {
        const [receiver]=await query("INSERT INTO public.accounts(name,kind,balance) VALUES ('QA','CUSTOMER',0) RETURNING id");
        await query('INSERT INTO public.account_owners("accountId","userId") VALUES ($1,$2)',[receiver.id,user.id]);
        const [schedule]=await query(`INSERT INTO public.schedules
          ("ownerId","senderId","receiverId",amount,cadence,"startAt","nextDueAt")
          VALUES ($1,$2,$3,1,'ONCE',now(),now()) RETURNING *`,[user.id,account.id,receiver.id]);
        const id=randomUUID();
        const [occurrence]=await query(`INSERT INTO public.occurrences
          (id,"scheduleId","dueAt","idempotencyKey") VALUES ($1,$2,now(),$3) RETURNING *`,
          [id,schedule.id,'scheduler:'+id]);
        assert.equal(occurrence.attemptCount,0);
        const [attempt]=await query(`INSERT INTO public.attempts ("occurrenceId","attemptNo",outcome,"errorCode")
          VALUES ($1,1,'FAILED','QA') RETURNING *`,[id]);
        assert.equal(attempt.occurrenceId,id);
        const [failed]=await query(`UPDATE public.occurrences SET status='FAILED',"attemptCount"=1,
          "nextAttemptAt"=NULL,"transactionId"=NULL WHERE id=$1 RETURNING *`,[id]);
        assert.equal(failed.status,'FAILED');
        const [completed]=await query(`UPDATE public.schedules SET status='COMPLETED',"nextDueAt"=NULL
          WHERE id=$1 RETURNING *`,[schedule.id]);
        assert.equal(completed.status,'COMPLETED');
        const [acl]=await query(`SELECT has_any_column_privilege('public.attempts','UPDATE')
          OR has_table_privilege('public.attempts','DELETE,TRUNCATE') AS mutable`);
        assert.equal(acl.mutable,false);
      }
    } finally {
      await query('ROLLBACK');
    }
    console.log('runtime insert, duplicate conflict, lookup, revocation, ownership RETURNING verified and rolled back');
    if (mode==='scheduler-check') console.log('scheduler RETURNING, lifecycle updates and append-only grants verified and rolled back');
  }
} catch (e) {
  console.error(stage, e.code || e.name);
  process.exitCode=1;
} finally {
  await client.end();
}
