import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";

const root = fileURLToPath(new URL("../", import.meta.url));

function testTarget(raw) {
  // Accept only a local TCP endpoint. Query options can override URL fields in pg.
  if (typeof raw !== "string" ||
      !/^postgres(?:ql)?:\/\/ledger_migrator:[^@/?#\s]+@(localhost|127\.0\.0\.1|\[::1\]):5432\/ledger_test(?:\?schema=public)?$/.test(raw)) {
    throw new Error("Invalid test migration configuration.");
  }

  const url = new URL(raw);
  const password = decodeURIComponent(url.password);
  if (!password || password.includes("\0")) throw new Error("Invalid password.");
  // Canonicalize once so both clients use the same address and credentials.
  const host = url.hostname === "[::1]" ? "[::1]" : "127.0.0.1";
  return new URL(`postgresql://ledger_migrator:${encodeURIComponent(password)}@${host}:5432/ledger_test`);
}

export async function runTestMigration({ env, args, Client, spawn }) {
  let deploying = false;
  try {
    if (args.length) throw new Error("Unexpected migration arguments.");
    const target = testTarget(env.TEST_MIGRATION_DATABASE_URL);
    const client = new Client({ connectionString: target.href, connectionTimeoutMillis: 5000 });
    try {
      await client.connect();
      const { rows } = await client.query(`
        SELECT current_database() AS database, oid::text AS oid,
               current_user AS role, session_user AS session_role,
               pg_catalog.host(inet_server_addr()) AS address, inet_server_port() AS port
        FROM pg_catalog.pg_database WHERE datname = current_database()
      `);
      const row = rows[0];
      if (rows.length !== 1 || row.database !== "ledger_test" || row.oid !== "16780" ||
          row.role !== "ledger_migrator" || row.session_role !== "ledger_migrator" ||
          row.address !== target.hostname.replace(/[\[\]]/g, "") || row.port !== 5432) {
        throw new Error("Unexpected test database identity.");
      }
    } finally {
      await client.end();
    }

    // Pass the verified URL to the existing Prisma config only in this child.
    // Do not inherit connection overrides, custom engines or dotenv overrides.
    const childEnv = { MIGRATION_DATABASE_URL: target.href };
    for (const key of ["SystemRoot", "PATH", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA"]) {
      if (env[key]) childEnv[key] = env[key];
    }
    deploying = true;
    const result = spawn(process.execPath, [
      fileURLToPath(import.meta.resolve("prisma/build/index.js")), "migrate", "deploy",
    ], { cwd: root, env: childEnv, shell: false, stdio: "ignore" });
    if (result.error || result.signal || result.status !== 0) throw new Error("Deployment failed.");
  } catch {
    // Driver, URL parser and Prisma diagnostics may contain credentials.
    throw new Error(deploying
      ? "Test migration failed. Verify migration state before retrying."
      : "Test migration blocked. Check arguments, TEST_MIGRATION_DATABASE_URL and database identity.");
  }
}

if (import.meta.main) {
  dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
  try {
    await runTestMigration({
      env: process.env, args: process.argv.slice(2), Client: pg.Client, spawn: spawnSync,
    });
    console.log("Test migration succeeded.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
