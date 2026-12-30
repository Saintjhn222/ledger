import test from "node:test";
import assert from "node:assert/strict";
import { connectFixture } from "./fixture-guard.mjs";

const env = {
  LEDGER_QA_FIXTURE: "approved-disposable",
  LEDGER_QA_DISPOSABLE_OID: "16390",
  LEDGER_QA_SHADOW_OID: "16391",
  LEDGER_QA_SYSTEM_ID: "7612345678901234567",
  LEDGER_QA_DATA_DIR: "C:/qa/isolated/data",
};
const role = "ledger_migrator";
const url = "postgresql://ledger_migrator:synthetic@127.0.0.1:55432/ledger_test";
const row = {
  db: "ledger_test", oid: env.LEDGER_QA_DISPOSABLE_OID, role, login: role,
  host: "127.0.0.1", port: 55432, system_id: env.LEDGER_QA_SYSTEM_ID,
  data_dir: env.LEDGER_QA_DATA_DIR,
};

function probe({ login = role, target = url, inventory = env, rows = [row] } = {}) {
  const events = [];
  class Client {
    constructor({ connectionString }) { events.push(connectionString); }
    async connect() { events.push("connect"); }
    async query(sql) {
      events.push(/^SET search_path/.test(sql) ? "configure" : "identity");
      return { rows };
    }
    async end() { events.push("end"); }
  }
  return { events, start: () => connectFixture(login, target, inventory, Client) };
}

for (const [name, options] of Object.entries({
  sharedPort: { target: url.replace(":55432", ":5432") },
  remote: { target: url.replace("127.0.0.1", "192.0.2.1") },
  swapped: { target: url.replace(role,"ledger_test_user") },
  administrator: { login: "postgres", target: url.replace(role,"postgres") },
  renamed: { target: url.replace("ledger_test","ledger_dev") },
  shadow: { target: url.replace("ledger_test","ledger_shadow") },
  override: { target: url + "?port=5432" },
  missingApproval: { inventory: { ...env, LEDGER_QA_FIXTURE: "" } },
  sharedOid: { inventory: { ...env, LEDGER_QA_DISPOSABLE_OID: "16780" } },
})) {
  test("fixture rejects before connecting: " + name, async () => {
    const { start, events } = probe(options);
    await assert.rejects(start);
    assert.deepEqual(events, []);
  });
}

for (const [name, rows] of Object.entries({
  none: [], ambiguous: [row, row],
  ...Object.fromEntries(Object.entries({
    db: "ledger_dev", oid: "16780", role: "ledger_app", login: "postgres",
    host: "127.0.0.2", port: 5432, system_id: "7612345678901234568",
    data_dir: "C:/qa/unrelated/data",
  }).map(([key, value]) => [key, [{ ...row, [key]: value }]])),
})) {
  test("fixture closes mismatched connection: " + name, async () => {
    const { start, events } = probe({ rows });
    await assert.rejects(start, /identity check failed/);
    assert.deepEqual(events, [url, "connect", "identity", "end"]);
  });
}

for (const login of [role, "ledger_test_user"]) {
  test("fixture accepts verified mock " + login, async () => {
    const target = url.replace(role,login);
    const { start, events } = probe({ login, target, rows: [{ ...row, login, role: login }] });
    const client = await start();
    await client.end();
    assert.deepEqual(events, [target, "connect", "identity", "configure", "end"]);
  });
}

import { assertFixtureIdentity, adminIdentitySql, fixtureIdentitySql } from "../scripts/fixture-identity.mjs";

for (const [db, login, oid] of [
  ["postgres","fixture_admin","5"], ["ledger_shadow",role,env.LEDGER_QA_SHADOW_OID],
  ["ledger_test","fixture_admin",env.LEDGER_QA_DISPOSABLE_OID],
]) {
  test("provisioning identity: " + db + " / " + login, () => {
    const identity = { ...row, db, oid, role: login, login };
    const check = (changes, pins = env) => assertFixtureIdentity({ ...identity, ...changes }, login, pins, db);
    check({});
    for (const changes of [
      { port: 5432 }, { oid: "16780" }, { db:"ledger_dev" }, { role:"postgres" },
      { login:"ledger_test_user" }, { system_id:"1" }, { data_dir:"C:/wrong" },
    ]) assert.throws(() => check(changes), /identity/);
    for (const key of ["LEDGER_QA_DATA_DIR","LEDGER_QA_SYSTEM_ID","LEDGER_QA_FIXTURE"]) {
      assert.throws(() => check({}, { ...env, [key]: undefined }), /identity/);
    }
  });
}

test("runtime cannot target shadow and migrator cannot target administrator database", () => {
  for (const [db, login, oid] of [
    ["ledger_shadow","ledger_test_user",env.LEDGER_QA_SHADOW_OID],
    ["postgres",role,"5"],
  ]) {
    assert.throws(() => assertFixtureIdentity(
      { ...row, db, role:login, login, oid }, login, env, db), /identity/);
  }
});

test("reject matching test and shadow OIDs", () => {
  assert.throws(() => assertFixtureIdentity(row, role,
    { ...env, LEDGER_QA_SHADOW_OID:row.oid }), /identity/);
});

test("fixture and bootstrap SQL select bare IPs without the PG19 /32 mask", () => {
  for (const sql of [adminIdentitySql, fixtureIdentitySql]) {
    assert.match(sql, /pg_catalog\.host\(inet_server_addr\(\)\)\s+AS host/i);
  }
});
