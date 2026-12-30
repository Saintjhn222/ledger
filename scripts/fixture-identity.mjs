import { win32 } from "node:path";

const connection = `SELECT current_database() AS db, d.oid::text AS oid,
  current_user AS role, session_user AS login,
  pg_catalog.host(inet_server_addr()) AS host, inet_server_port() AS port,
  i.system_id, i.data_dir
  FROM pg_catalog.pg_database d CROSS JOIN `;

export const fixtureIdentitySql = connection +
  "fixture_guard.cluster_identity() i WHERE d.datname = current_database()";
export const adminIdentitySql = connection + `(
  SELECT system_identifier::text AS system_id, current_setting('data_directory') AS data_dir
  FROM pg_catalog.pg_control_system()
) i WHERE d.datname = current_database() AND current_setting('server_version_num')::int
  BETWEEN 190000 AND 199999`;

export function assertFixtureIdentity(row, role, env, db = "ledger_test") {
  const test = env.LEDGER_QA_DISPOSABLE_OID;
  const shadow = env.LEDGER_QA_SHADOW_OID;
  const oid = db === "postgres" ? "5" : db === "ledger_test" ? test : shadow;
  const allowed = role === "fixture_admin" ||
    (role === "ledger_migrator" && db !== "postgres") ||
    (role === "ledger_test_user" && db === "ledger_test");
  const dir = env.LEDGER_QA_DATA_DIR;
  if (env.LEDGER_QA_FIXTURE !== "approved-disposable" || !allowed ||
      !["ledger_test", "ledger_shadow", "postgres"].includes(db) ||
      typeof oid !== "string" || !/^[1-9][0-9]*$/.test(oid) || oid === "16780" ||
      (db !== "postgres" && (oid === "5" || (test && test === shadow))) ||
      !row || row.db !== db || row.oid !== oid || row.role !== role || row.login !== role ||
      row.host !== "127.0.0.1" || row.port !== 55432 ||
      typeof row.system_id !== "string" || !/^[1-9][0-9]*$/.test(row.system_id) ||
      row.system_id !== env.LEDGER_QA_SYSTEM_ID ||
      !/^[a-z]:[\\/]/i.test(dir ?? "") || typeof row.data_dir !== "string" ||
      win32.normalize(row.data_dir) !== win32.normalize(dir)) {
    throw Error("Unexpected disposable fixture identity");
  }
}
