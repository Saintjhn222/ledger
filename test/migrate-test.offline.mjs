import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runTestMigration } from "../scripts/migrate-test.mjs";

const url = "postgresql://ledger_migrator:synthetic%40only@localhost:5432/ledger_test";
const identity = {
  database: "ledger_test", oid: "16780", role: "ledger_migrator",
  session_role: "ledger_migrator", address: "127.0.0.1", port: 5432,
};

function mockRun({ target = url, rows = [identity], args = [], failure, result = { status: 0 } } = {}) {
  const events = [];
  const env = {
    TEST_MIGRATION_DATABASE_URL: target,
    MIGRATION_DATABASE_URL: url.replace("ledger_test", "ledger_dev"),
    PGDATABASE: "ledger_dev", PGHOST: "example.invalid", NODE_OPTIONS: "discard",
  };
  class Client {
    constructor({ connectionString }) { events.push(["client", connectionString]); }
    async connect() {
      events.push("connect");
      if (failure === "connect") throw Error(url);
    }
    async query(sql) {
      events.push("query");
      // PG19 inet::text includes /32. The guard compares a bare address.
      assert.match(sql, /pg_catalog\.host\(inet_server_addr\(\)\)\s+AS address/i);
      for (const fn of ["current_database", "current_user", "session_user", "inet_server_addr", "inet_server_port", "oid"]) {
        assert.ok(sql.includes(fn));
      }
      if (failure === "query") throw Error(url);
      return { rows };
    }
    async end() {
      events.push("end");
      if (failure === "end") throw Error(url);
    }
  }
  function spawn(...params) {
    events.push(["spawn", ...params]);
    if (failure === "spawn") throw Error(url);
    return result;
  }
  const run = () => runTestMigration({ env, args, Client, spawn });
  return { events, run };
}

test("test migration command calls the guarded launcher", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts["prisma:migrate:test"], "node scripts/migrate-test.mjs");
});

for (const [label, target] of Object.entries({
  missing: null, empty: "", development: url.replace("ledger_test", "ledger_dev"),
  shadow: url.replace("ledger_test", "ledger_shadow"), remote: url.replace("localhost", "example.invalid"),
  role: url.replace("ledger_migrator", "ledger_test_user"), port: url.replace("5432", "5433"),
  override: url + "?host=example.invalid", schema: url + "?schema=other",
  malformed: url.replace("%40", "%00"), missingPassword: url.replace("synthetic%40only", ""),
})) {
  test("rejects configuration before connection: " + label, async () => {
    const { events, run } = mockRun({ target });
    await assert.rejects(run, /^Error: Test migration blocked\.[^:]*$/);
    assert.deepEqual(events, []);
  });
}

test("refuses additional CLI arguments", async () => {
  const { events, run } = mockRun({ args: ["--config", "other.ts"] });
  await assert.rejects(run, /blocked/);
  assert.deepEqual(events, []);
});

for (const [label, rows] of Object.entries({
  empty: [], ambiguous: [identity, identity],
  ...Object.fromEntries(Object.entries({
    database: "ledger_dev", oid: "99999", role: "ledger_app", session_role: "postgres",
    address: "192.0.2.1", port: 5433,
  }).map(([key, value]) => [key, [{ ...identity, [key]: value }]])),
})) {
  test("stops after unexpected server response: " + label, async () => {
    const { events, run } = mockRun({ rows });
    await assert.rejects(run, /blocked/);
    assert.deepEqual(events.slice(1), ["connect", "query", "end"]);
  });
}

for (const failure of ["connect", "query", "end", "spawn"]) {
  test("redacts driver or launcher error: " + failure, async () => {
    const { events, run } = mockRun({ failure });
    await assert.rejects(run, error => {
      assert.doesNotMatch(error.message, /synthetic|postgresql/);
      assert.match(error.message, failure === "spawn" ? /failed/ : /blocked/);
      return true;
    });
    assert.ok(events.includes("end"));
    assert.equal(events.some(event => event[0] === "spawn"), failure === "spawn");
  });
}

for (const result of [{ status: 1 }, { status: 0, signal: "SIGTERM" }, { error: Error(url) }]) {
  test("reports simulated deployment failure " + (result.signal ?? result.status ?? "error"), async () => {
    const { run } = mockRun({ result });
    await assert.rejects(run, /^Error: Test migration failed\. Verify migration state before retrying\.$/);
  });
}

for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
  test("passes only the verified connection to mocked Prisma: " + host, async () => {
    const address = host === "[::1]" ? "::1" : "127.0.0.1";
    const target = url.replace("localhost", host) + "?schema=public";
    const { events, run } = mockRun({ target, rows: [{ ...identity, address }] });
    await run();
    assert.equal(events.length, 5);
    assert.deepEqual(events.slice(1, 4), ["connect", "query", "end"]);
    const verified = url.replace("localhost", host === "localhost" ? address : host);
    assert.deepEqual(events[0], ["client", verified]);
    const [name, exe, args, opts] = events[4];
    assert.equal(name, "spawn");
    assert.equal(exe, process.execPath);
    assert.deepEqual(args.slice(1), ["migrate", "deploy"]);
    assert.match(args[0], /prisma[\\/]build[\\/]index\.js$/);
    assert.equal(opts.shell, false);
    assert.equal(opts.stdio, "ignore");
    assert.deepEqual(opts.env, { MIGRATION_DATABASE_URL: verified });
  });
}
