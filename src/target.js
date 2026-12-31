const DEVELOPMENT = Object.freeze({
  host: "::1", port: 5432, database: "ledger_dev",
  oid: "16779", systemId: "7723573707994057444",
});

function developmentClient() {
  require("dotenv").config({ quiet: true });
  const raw = process.env.DATABASE_URL;
  if (Object.keys(process.env).some((key) => /^PG/i.test(key)) ||
      !/^postgres(?:ql)?:\/\/ledger_app:[^@/?#\s]+@(?:localhost|\[::1\]):5432\/ledger_dev(?:\?schema=public)?$/.test(raw)) {
    throw new Error("Unexpected development configuration");
  }
  const url = new URL(raw);
  url.hostname = "[::1]";
  url.search = "";
  const { createPrisma } = require("./prisma/client");
  return createPrisma(url.href);
}

// Verify inside the transaction. Development remains the default even during QA.
async function verifyTarget(tx, pins = DEVELOPMENT) {
  const stage5 = process.env.STAGE5_QA_RUN === "approved" &&
    pins.host === "::1" && pins.port === 5432 && pins.database === "ledger_test" &&
    pins.oid === "16780" && pins.systemId === "7723573707994057444";
  if (pins !== DEVELOPMENT && !stage5 && !(pins.host === "127.0.0.1" && pins.port === 55434 &&
      pins.database === "ledger_stage2_qa" && /^\d+$/.test(pins.oid) &&
      /^\d+$/.test(pins.systemId) && pins.systemId !== DEVELOPMENT.systemId)) {
    throw new Error("Invalid fixture inventory");
  }
  const [actual] = await tx.$queryRaw`
    SELECT current_database()::text AS db, d.oid::text AS oid,
           host(inet_server_addr()) AS host, inet_server_port() AS port,
           current_user::text AS role, session_user::text AS login,
           c.system_identifier::text AS "systemId", pg_is_in_recovery() AS standby
      FROM pg_catalog.pg_database d CROSS JOIN pg_catalog.pg_control_system() c
     WHERE d.datname = current_database()`;
  if (!actual || actual.db !== pins.database || actual.oid !== pins.oid ||
      actual.systemId !== pins.systemId || actual.host !== pins.host ||
      actual.port !== pins.port || actual.role !== "ledger_app" ||
      actual.login !== "ledger_app" || actual.standby) {
    throw new Error("Database identity mismatch");
  }
}

module.exports = { developmentClient, verifyTarget };
