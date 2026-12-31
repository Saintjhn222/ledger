import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
import dotenv from 'dotenv';

const local=process.env.LOCALAPPDATA;

assert(/^ledger-stage2-[0-9a-f]{32}$/.test(process.env.LEDGER_STAGE2_DIR ?? ''));
const temp=path.join(local,process.env.LEDGER_STAGE2_DIR);
assert.equal(fs.realpathSync.native(temp).toLowerCase(),temp.toLowerCase());
const backupDir=temp;
const database='ledger_stage2_qa',port=55434,host='127.0.0.1';
const dataDir=path.join(temp,'data');
const archive=path.join(backupDir,'ledger_dev.dump');
const dev={port:5432,database:'ledger_dev',oid:'16779',systemId:'7723573707994057444',dataDir:'C:/Program Files/PostgreSQL/19/data',host:'::1'};
const appRole='ledger_app', ownerRole='ledger_migrator', admin='postgres';
const hash=x=>createHash('sha256').update(x).digest('hex');
const read=file=>fs.readFileSync(file,'utf8');
const save=(file,obj)=>fs.writeFileSync(file,JSON.stringify(obj),{flag:'wx'});
const load=file=>JSON.parse(read(file));
const pinsFile=path.join(temp,'pins.json'),secretFile=path.join(temp,'private.json');
const env=process.env;
assert(!Object.keys(env).some(k=>/^PG/i.test(k)));
let stage='start';
function password(p,user){
  if(p===dev){
    assert([ownerRole,appRole].includes(user));
    const raw=dotenv.parse(read('.env'))[user===ownerRole?'MIGRATION_DATABASE_URL':'DATABASE_URL'];
    assert(/^postgres(?:ql)?:\/\/(ledger_migrator|ledger_app):[^@/?#\s]+@(?:localhost|\[::1\]):5432\/ledger_dev(?:\?schema=public)?$/.test(raw));
    const url=new URL(raw);
    assert.equal(url.username,user);
    return decodeURIComponent(url.password);
  }
  const value=load(secretFile)[user];
  assert(/^[a-f0-9]{64}$/.test(value));
  return value;
}
function run(name,args,settings={}){
  stage=name;
  const result=spawnSync('C:/Program Files/PostgreSQL/19/bin/'+name+'.exe',args,{
    stdio:name==='pg_ctl'?'ignore':'pipe',windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:16000000,
    env:{SystemRoot:env.SystemRoot,PATH:env.PATH,TEMP:env.TEMP,TMP:env.TMP,LOCALAPPDATA:local,USERPROFILE:env.USERPROFILE,APPDATA:env.APPDATA,LC_ALL:'C',...settings}});
  if(result.status!==0){
    console.log('exit',result.status,result.error?.code);
    throw Error();
  }
  return result.stdout;
}
async function connected(p,user,ro,action){
  stage='connect '+user;
  const c=new pg.Client({host:p.host,port:p.port,database:p.database,user,password:password(p,user),
    options:'-c timezone=UTC -c statement_timeout=15000'+(ro?' -c default_transaction_read_only=on':''),connectionTimeoutMillis:5000});
  try{
    await c.connect();
    stage='identity '+user;
    const r=(await c.query(`SELECT current_database() AS db,oid::text,current_user AS role,session_user AS login,
      host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,
      current_setting('server_version_num')::int AS version,pg_get_userbyid(datdba) AS owner,
      extract(epoch from pg_postmaster_start_time())::bigint::text AS started,
      system_identifier::text AS sys FROM pg_database CROSS JOIN pg_control_system() WHERE datname=current_database()`)).rows[0];
    assert(r.db===p.database && r.oid===p.oid && r.role===user && r.login===user && r.port===p.port &&
      r.host===p.host && r.version>=190000 && r.version<200000 && r.sys===p.systemId &&
      r.owner===(p.database==='postgres'?admin:ownerRole) && (!ro||r.ro==='on'));
    if(p!==dev && user===admin)assert.equal(path.normalize((await c.query('SHOW data_directory')).rows[0].data_directory),dataDir);
    return await action(c);
  }finally{await c.end()}
}
const migrations=['20261229210000_initial_ledger','20261230160000_protect_ledger_history',
  '20261231190000_add_user_sessions_and_account_ownership','20270101000000_add_payment_scheduler'];
const checks=['5ae8dc227e8e1cba699b1788f07f419f761c67a190f2623a9c332a33cec19df4','04e42ae9db8db22926af1597786b9b334f4b28867ce4324bd65f69f3779abfda',
  '400bfbd58662fe1ff12b3bd279857708832c7707dd11dda7015776bcfee53c25',
  '76559f81c08e2ee5209ec5d47a0ed523f9f3a8515a553c2b190222a15efbafd6'];
const dataTables=['account_owners','accounts','attempts','ledger_entries','ledger_transactions',
  'occurrences','schedules','sessions','users'];
const baseline=path.join(temp,'baseline.json'),oidFile=path.join(temp,'oid.json');
async function inspect(c,bootstrapped=false){
  const rows=async sql=>(await c.query(sql)).rows;
  stage='empty database';
  assert.equal((await rows("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()")).length,0);
  assert.equal((await rows("SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()")).length,0);
  if(bootstrapped){
    stage='singleton equity';
    assert.deepEqual(await rows("SELECT kind::text AS kind,balance IS NULL AS valid FROM public.accounts LIMIT 2"),[{kind:'OPENING_EQUITY',valid:true}]);
    assert(!(await rows('SELECT 1 FROM public.ledger_transactions UNION ALL SELECT 1 FROM public.ledger_entries LIMIT 1')).length);
  }else assert.equal((await rows('SELECT 1 FROM public.accounts UNION ALL SELECT 1 FROM public.ledger_transactions UNION ALL SELECT 1 FROM public.ledger_entries LIMIT 1')).length,0);
  stage='migration history';
  const history=await rows('SELECT migration_name,checksum,finished_at IS NOT NULL AND rolled_back_at IS NULL AND applied_steps_count=1 AS done FROM public._prisma_migrations ORDER BY migration_name');
  assert.deepEqual(history,migrations.map((migration_name,i)=>({migration_name,checksum:checks[i],done:true})));
  stage='roles';
  const roles=await rows(`SELECT rolname,rolinherit,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,
    ARRAY(SELECT p.rolname::text FROM pg_roles p WHERE p.oid<>r.oid AND pg_has_role(r.oid,p.oid,'MEMBER')) AS memberships
    FROM pg_roles r WHERE rolname IN ('ledger_app','ledger_migrator') ORDER BY rolname`);
  assert(roles.length===2 && roles.every(r=>r.rolcanlogin&&!r.rolinherit&&!r.rolsuper&&!r.rolcreatedb&&!r.rolcreaterole&&!r.rolreplication&&!r.rolbypassrls));
  assert.deepEqual(roles[0].memberships,[]);
  stage='schema and ACL';
  const tables=await rows(`SELECT relname,pg_get_userbyid(relowner) AS owner,relacl::text AS acl FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname COLLATE "C"`);
  assert.deepEqual(tables.map(t=>t.relname),['_prisma_migrations',...dataTables]);
  assert(tables.every(t=>t.owner===ownerRole));
  const columns=await rows("SELECT relname,attname,attacl::text AS acl FROM pg_attribute JOIN pg_class ON pg_class.oid=attrelid WHERE relnamespace='public'::regnamespace AND attacl IS NOT NULL ORDER BY relname,attname");
  const triggers=await rows("SELECT tgname,tgenabled,pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE relnamespace='public'::regnamespace AND NOT tgisinternal ORDER BY tgname");
  assert(triggers.length===7&&triggers.every(t=>t.tgenabled==='O'));
  const db=await rows("SELECT datcollate,datctype,datlocprovider,datacl::text AS acl FROM pg_database WHERE datname=current_database()");
  const schema=await rows("SELECT nspacl::text AS acl FROM pg_namespace WHERE nspname='public'");
  for(const r of [...tables,...columns,...db,...schema])if(r.acl)r.acl=r.acl.slice(1,-1).split(',').sort();
  return {history,roles,tables,columns,triggers,db,schema};
}
async function capture(){
  assert(!fs.readdirSync(temp).length);
  await connected(dev,appRole,true,async c=>{
    const r=(await c.query("SELECT has_column_privilege('public.accounts','balance','UPDATE') AND has_table_privilege('public.accounts','SELECT') AND has_table_privilege('public.accounts','INSERT') AS ok")).rows[0];
    assert(r.ok);
  });
  await connected(dev,ownerRole,true,async c=>{
    const before=await inspect(c);
    run('pg_dump',['-w','-h',dev.host,'-p','5432','-U',ownerRole,'-d',dev.database,'-Fc','-f',archive,
      ...dataTables.map(table=>'--exclude-table-data=public.'+table)],
      {PGPASSWORD:password(dev,ownerRole),PGOPTIONS:'-c default_transaction_read_only=on'});
    const list=run('pg_restore',['--list',archive]);
    // Only Prisma's migration history may carry rows into a disposable fixture.
    const payloads=list.split(/\r?\n/).filter(line=>line.includes(' TABLE DATA '));
    assert(payloads.length===1 && payloads[0].includes(' TABLE DATA public _prisma_migrations '));
    assert.deepEqual(await inspect(c),before);
    const sha=hash(fs.readFileSync(archive));
    save(baseline,{before,sha});
    console.log('Verified empty dev, four migrations, seven triggers, no other clients or prepared transactions. Archive SHA',sha);
  });
}
if(import.meta.main && process.argv[2]==='capture'){
  try{await capture()}catch(e){console.log('STOP',stage,e.code);process.exitCode=1}
}
function pins(boot=false){
  const p=load(pinsFile);
  const lines=read(path.join(dataDir,'postmaster.pid')).split(/\r?\n/);
  assert(/^\d+$/.test(p.pid) && lines[0]===p.pid && path.normalize(lines[1])===dataDir && lines[3]===String(port) && lines[5]===host && lines[7].trim()==='ready');
  assert(/^\d{18,20}$/.test(p.systemId) && p.systemId!==dev.systemId);
  assert(run('pg_controldata',[dataDir]).includes(p.systemId));
  const oid=boot?'5':load(oidFile);
  if(!boot)assert(/^\d+$/.test(oid) && !['5','16779','16780','17058'].includes(oid));
  return {host,port,systemId:p.systemId,database:boot?'postgres':database,oid};
}
function verifyArchive(){
  stage='archive';
  assert.equal(hash(fs.readFileSync(archive)),load(baseline).sha);
}
async function start(){
  verifyArchive();
  assert(!fs.existsSync(dataDir));
  const server=(await import('node:net')).createServer();
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,host,resolve));
  await new Promise(resolve=>server.close(resolve));
  const secrets=Object.fromEntries([admin,ownerRole,appRole].map(role=>[role,randomBytes(32).toString('hex')]));
  save(secretFile,secrets);
  const pw=path.join(temp,'bootstrap.txt');
  fs.writeFileSync(pw,secrets[admin]+'\n',{flag:'wx'});
  run('initdb',['-D',dataDir,'-U',admin,'--pwfile='+pw,'-A','scram-sha-256','--encoding=UTF8','--locale=English_United States.1252']);
  const systemId=run('pg_controldata',[dataDir]).match(/Database system identifier:\s*(\d+)/)?.[1];
  assert(systemId && systemId!==dev.systemId);
  fs.appendFileSync(path.join(dataDir,'postgresql.conf'),"\nlisten_addresses = '127.0.0.1'\nport = 55434\nlog_statement = 'none'\nlog_min_error_statement = 'panic'\n");
  run('pg_ctl',['-D',dataDir,'-l',path.join(temp,'server.log'),'-w','start']);
  const pid=read(path.join(dataDir,'postmaster.pid')).split(/\r?\n/)[0];
  save(pinsFile,{pid,systemId});
  await connected(pins(true),admin,true,async c=>{
    assert.deepEqual((await c.query('SELECT datname FROM pg_database WHERE NOT datistemplate')).rows,[{datname:'postgres'}]);
    console.log('fresh isolated cluster',systemId,pid);
  });
}
async function create(){
  verifyArchive();
  const boot=pins(true);
  await connected(boot,admin,false,async c=>{
    stage='roles';
    assert.deepEqual((await c.query('SELECT datname FROM pg_database WHERE NOT datistemplate')).rows,[{datname:'postgres'}]);
    for(const role of [ownerRole,appRole]){
      await c.query("CREATE ROLE "+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password(boot,role)+"'");
    }
    await c.query("CREATE ROLE ledger_test_user NOLOGIN NOINHERIT");
    stage='empty database';
    await c.query('CREATE DATABASE ledger_stage2_qa OWNER ledger_migrator TEMPLATE template0');
    const {oid}=(await c.query("SELECT oid::text FROM pg_database WHERE datname='ledger_stage2_qa'")).rows[0];
    save(oidFile,oid);
    pins();
    await c.query('REVOKE ALL ON DATABASE ledger_stage2_qa FROM PUBLIC');
    await c.query('GRANT CONNECT ON DATABASE ledger_stage2_qa TO ledger_app');
    console.log('created isolated database OID',oid);
  });
}
async function restore(){
  verifyArchive();
  const p=pins();
  await connected(p,admin,true,async c=>{
    assert(!(await c.query("SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace")).rowCount);
    run('pg_restore',['-w','-h',host,'-p',String(port),'-U',admin,'-d',database,'--exit-on-error','--single-transaction',archive],{PGPASSWORD:password(p,admin)});
  });
  verifyArchive();
  await verify();
}
async function verify(){
  const p=pins();
  await connected(p,ownerRole,true,async c=>{
    const actual=await inspect(c),expected=load(baseline).before;
    for(const table of dataTables) {
      assert.equal((await c.query('SELECT 1 FROM public.'+table+' LIMIT 1')).rowCount,0);
    }
    for(const k in expected){
      stage='parity '+k;
      assert.deepEqual(actual[k],expected[k]);
    }
  });
  await connected(p,appRole,true,async c=>{await c.query('SELECT 1 FROM public.accounts LIMIT 1')});
  const ready=path.join(temp,'ready.json');
  if(!fs.existsSync(ready))save(ready,p);
  assert.deepEqual(load(ready),p);
  console.log('verified restore, empty business tables, history, ACL, triggers, runtime');
}
export async function withFixture(callback){
  const p=pins();
  assert.deepEqual(load(path.join(temp,'ready.json')),p);
  return connected(p,appRole,true,async ()=>{
    const url='postgresql://'+appRole+':'+password(p,appRole)+'@'+host+':'+port+'/'+database;
    return callback({...p,url});
  });
}
async function stop(){
  const p=pins();
  await connected(p,admin,true,async c=>{
    assert(!(await c.query("SELECT 1 FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()")).rowCount);
    assert(!(await c.query('SELECT 1 FROM pg_prepared_xacts')).rowCount);
    assert.deepEqual((await c.query('SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname')).rows,[{datname:database},{datname:'postgres'}]);
  });
  assert.deepEqual(pins(),p);
  run('pg_ctl',['-D',dataDir,'-m','smart','-w','stop']);
  assert(!fs.existsSync(path.join(dataDir,'postmaster.pid')));
  const state=run('pg_controldata',[dataDir]);
  assert(state.includes(p.systemId) && /Database cluster state:\s*shut down\s*$/m.test(state));
  console.log('fixture clean shutdown',p.systemId);
}
async function auditDev(){
  verifyArchive();
  const expected=load(baseline);
  assert.equal(expected.sha,env.LEDGER_STAGE2_EXPECTED_SHA);
  await connected(dev,ownerRole,true,async c=>{
    const actual=await inspect(c,process.argv[2]==='auditDev');
    for(const k in expected.before){
      stage='dev parity '+k;
      assert.deepEqual(actual[k],expected.before[k]);
    }
    // Ignore only the generated prologue, epilogue and random psql guard.
    const canonical=sql=>{
      const text=sql.replaceAll('\r','');
      const start=text.indexOf('SET statement_timeout = 0;');
      const end=text.lastIndexOf('-- PostgreSQL database dump complete');
      assert(start>=0 && end>start);
      return text.slice(start,end).replace(/^\\(?:un)?restrict .*$/gm,'').trim();
    };
    const before=canonical(run('pg_restore',['--schema-only','-f','-',archive]));
    const after=canonical(run('pg_dump',['-w','-h',dev.host,'-p','5432','-U',ownerRole,'-d',dev.database,'--schema-only'],
      {PGPASSWORD:password(dev,ownerRole),PGOPTIONS:'-c default_transaction_read_only=on'}));
    stage='schema parity';
    assert(before.includes('CREATE TABLE public.accounts') && before===after);
    console.log('Development read-only audit passed',process.argv[2]==='auditDev'?'one null-balance equity and no other business data':'empty business tables','unchanged schema, grants, roles and migration checksums');
  });
}
if(import.meta.main && process.argv[2]!=='capture'){
  try{
    const steps=new Map(Object.entries({start,create,restore,verify,stop,auditDev,preDev:auditDev}));
    assert(steps.has(process.argv[2]));
    await steps.get(process.argv[2])();
  }catch(e){console.log('STOP',stage,e.code);process.exitCode=1}
}
