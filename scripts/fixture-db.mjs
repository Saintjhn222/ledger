// Disposable PG19 only. Start in an isolated process with no inherited PG settings.
// create prints database OIDs. Pin them independently before the remaining commands:
// identity, deploy, grants, status, replay, drift. No service control or cleanup.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { adminIdentitySql, fixtureIdentitySql, assertFixtureIdentity } from "./fixture-identity.mjs";

const env = process.env;
const admin = "fixture_admin", owner = "ledger_migrator", runtime = "ledger_test_user";
const test = "ledger_test", shadow = "ledger_shadow";
const root = new URL("../", import.meta.url);
const sql = name => readFileSync(new URL("prisma/operations/fixture-" + name + ".sql", root), "utf8");
function password(role) {
  const value = env["LEDGER_QA_" + role.toUpperCase() + "_PASSWORD"];
  if (!/^[a-f0-9]{64}$/.test(value ?? "")) throw Error("Missing fixture credentials");
  return value;
}

async function checked(role, db, action) {
  const url = `postgresql://${role}:${password(role)}@127.0.0.1:55432/${db}`;
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const { rows } = await client.query(role === admin ? adminIdentitySql : fixtureIdentitySql);
    if (rows.length !== 1) throw Error("Missing identity");
    assertFixtureIdentity(rows[0], role, env, db);
    await action(client, rows[0], url);
  } finally {
    await client.end();
  }
}

async function create(client) {
  if (new Set([admin, owner, runtime].map(password)).size !== 3) throw Error("Distinct secrets required");
  const { rows } = await client.query(`SELECT datname FROM pg_database WHERE NOT datistemplate`);
  if (rows.length !== 1 || rows[0].datname !== "postgres") throw Error("Expected fresh cluster");
  // Role names are constants and generated passwords are restricted to hex above.
  for (const role of [owner, runtime]) {
    await client.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOREPLICATION NOBYPASSRLS PASSWORD '${password(role)}'`);
  }
  for (const name of [test, shadow]) {
    await client.query(`CREATE DATABASE ${name} OWNER ledger_migrator`);
    await client.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
  }
  await client.query("GRANT CONNECT ON DATABASE ledger_test TO ledger_test_user");
  const inventory = await client.query(`SELECT datname, oid::text AS oid FROM pg_database
    WHERE datname IN ('ledger_test','ledger_shadow')`);
  if (inventory.rows.length !== 2 || inventory.rows.some(r => r.oid === "16780")) throw Error("Unsafe OID");
  console.log(inventory.rows);
}

const commands = new Map([
  ["deploy", ["deploy"]],
  ["status", ["status"]],
  ["replay", ["diff", "--from-migrations", "prisma/migrations", "--to-config-datasource", "--exit-code"]],
  ["drift", ["diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"]],
]);
function prisma(command, url, shadowUrl) {
  const child = {
    MIGRATION_DATABASE_URL: url, SHADOW_DATABASE_URL: shadowUrl,
    DOTENV_CONFIG_PATH: "NUL", DOTENV_CONFIG_QUIET: "true",
  };
  for (const key of ["SystemRoot", "PATH", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA"]) {
    if (env[key]) child[key] = env[key];
  }
  const result = spawnSync(process.execPath, [
    fileURLToPath(import.meta.resolve("prisma/build/index.js")), "migrate", ...commands.get(command),
  ], { env: child, cwd: fileURLToPath(root), shell: false, stdio: "ignore" });
  if (result.error || result.signal || result.status !== 0) throw Error("Fixture Prisma operation failed");
}

async function main(command) {
  if (process.argv.length !== 3 || env.LEDGER_QA_FIXTURE !== "approved-disposable" ||
      Object.keys(env).some(k => /^PG/i.test(k))) throw Error("Isolated invocation required");
  if (command === "create") return checked(admin, "postgres", create);
  if (command === "identity") {
    for (const db of [test, shadow]) await checked(admin, db, c => c.query(sql("identity")));
    return;
  }
  if (command === "grants") {
    return checked(owner, test, async (client, row) => {
      await client.query(`SELECT set_config('ledger.expected_oid',$1,false),
        set_config('ledger.expected_system_id',$2,false), set_config('ledger.expected_data_dir',$3,false)`,
        [row.oid, row.system_id, row.data_dir]);
      await client.query(sql("grants"));
    });
  }
  if (!commands.has(command)) throw Error("Unknown fixture action");
  await checked(owner, test, (_client, _row, url) =>
    checked(owner, shadow, (_other, _pin, shadowUrl) => prisma(command, url, shadowUrl)));
}

if (import.meta.main) {
  try {
    await main(process.argv[2]);
    console.log("Fixture operation succeeded");
  } catch {
    console.error("Fixture operation blocked or failed. Inspect state before continuing.");
    process.exitCode = 1;
  }
}
