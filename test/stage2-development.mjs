// Separate explicit post-bootstrap check. Never import the application startup path.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';
import { pathToFileURL } from 'node:url';

async function verify(){
  assert.ok(!Object.keys(process.env).some(k=>/^PG/i.test(k)));
  const raw=dotenv.parse(readFileSync('.env')).DATABASE_URL;
  assert.ok(/^postgres(?:ql)?:\/\/ledger_app:[^@/?#\s]+@(?:localhost|\[::1\]):5432\/ledger_dev(?:\?schema=public)?$/.test(raw));
  const client=new pg.Client({
    host:'::1',port:5432,database:'ledger_dev',user:'ledger_app',password:decodeURIComponent(new URL(raw).password),
    options:'-c default_transaction_read_only=on -c statement_timeout=5000',connectionTimeoutMillis:5000
  });
  try{
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const identity=await client.query(`SELECT 1 FROM pg_catalog.pg_database CROSS JOIN pg_catalog.pg_control_system()
      WHERE datname=current_database() AND datname='ledger_dev' AND oid=16779
      AND current_user='ledger_app' AND session_user=current_user
      AND host(inet_server_addr())='::1' AND inet_server_port()=5432
      AND system_identifier::text='7723573707994057444' AND current_setting('transaction_read_only')='on'`);
    assert.equal(identity.rowCount,1);
    const access=await client.query(`SELECT 1 FROM pg_catalog.pg_class WHERE relnamespace='public'::regnamespace
      AND relname IN ('ledger_transactions','ledger_entries')
      AND has_table_privilege(oid,'SELECT') AND has_table_privilege(oid,'INSERT')
      AND NOT has_any_column_privilege(oid,'UPDATE,REFERENCES')
      AND NOT has_table_privilege(oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')`);
    assert.equal(access.rowCount,2);
    const state=await client.query(`SELECT 1 FROM public.accounts WHERE kind='OPENING_EQUITY'
      AND id='00000000-0000-4000-8000-000000000001' AND balance IS NULL
      AND (SELECT count(*) FROM public.accounts)=1
      AND NOT EXISTS(SELECT FROM public.ledger_transactions)
      AND NOT EXISTS(SELECT FROM public.ledger_entries)`);
    assert.equal(state.rowCount,1);
    await client.query('ROLLBACK');
    console.log('PASS read-only development identity, ledger grants, one reserved equity, zero customers, transactions and entries');
  }finally{await client.end()}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href && process.argv[2]==='verify-development'){
  verify().catch(()=>{console.error('Development QA verification failed');process.exitCode=1});
}
