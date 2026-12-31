// Fixed inventory for the approved Stage 5 run. Never connect to the source
// database when reusing the ledger_app login from the local configuration.
import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';

export const stage5 = process.env.STAGE5_QA_RUN === 'approved';
export const pins = Object.freeze({
  database: 'ledger_test', host: '::1', port: 5432,
  oid: '16780', systemId: '7723573707994057444'
});

export function testUrl(role = 'ledger_app') {
  if (!stage5 || process.env.STAGE2_QA_RUN || process.env.LEDGER_QA_FIXTURE ||
      Object.keys(process.env).some(key => /^PG/i.test(key)) ||
      !['ledger_app', 'ledger_migrator'].includes(role)) throw Error('Stage 5 test isolation required');
  const local = dotenv.parse(readFileSync('.env'));
  const runtime = role === 'ledger_app';
  const raw = runtime ? local.DATABASE_URL : local.TEST_MIGRATION_DATABASE_URL;
  const db = runtime ? 'ledger_dev' : 'ledger_test';
  const pattern = new RegExp('^postgres(?:ql)?://' + role +
    ':[^@/?#\\s]+@(?:localhost|\\[::1\\]|127\\.0\\.0\\.1):5432/' + db + '(?:\\?schema=public)?$');
  if (!pattern.test(raw)) throw Error('Unexpected local configuration');
  const target = new URL('postgresql://' + role + '@[::1]:5432/ledger_test');
  target.password = new URL(raw).password;
  return target.href;
}

export async function connectTest(role) {
  const client = new pg.Client({ connectionString: testUrl(role), connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const check = await client.query(`
      SELECT 1 FROM pg_catalog.pg_database d CROSS JOIN pg_catalog.pg_control_system() c
      WHERE d.datname=current_database() AND d.datname='ledger_test' AND d.oid=16780
      AND c.system_identifier::text='7723573707994057444'
      AND host(inet_server_addr())='::1' AND inet_server_port()=5432
      AND current_user=$1 AND session_user=current_user AND NOT pg_is_in_recovery()`, [role]);
    if (check.rowCount !== 1) throw Error('Stage 5 database identity mismatch');
    return client;
  } catch (error) {
    await client.end();
    throw Error('Test connection or identity failed: ' + (error.code ?? 'unexpected target'));
  }
}

export function configureHttp() {
  Object.assign(process.env, {
    SESSION_COOKIE_NAME: 'ledger_sid', SESSION_COOKIE_SECURE: 'false',
    SESSION_TTL_SECONDS: '28800', APP_ORIGIN: 'http://127.0.0.1:3000'
  });
}
