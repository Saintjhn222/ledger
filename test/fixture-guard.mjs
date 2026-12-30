import { assertFixtureIdentity, fixtureIdentitySql } from "../scripts/fixture-identity.mjs";

export async function connectFixture(role, url, env, Client) {
  const oid = env.LEDGER_QA_DISPOSABLE_OID;
  if (env.LEDGER_QA_FIXTURE !== "approved-disposable" ||
      !/^[1-9][0-9]*$/.test(oid) || oid === "16780" ||
      !["ledger_migrator", "ledger_test_user"].includes(role)) {
    throw Error("Invalid fixture inventory");
  }
  const expected = new RegExp("^postgres(?:ql)?://" + role +
    ":[^@/?#\\s]+@127\\.0\\.0\\.1:55432/ledger_test$");
  if (!expected.test(url)) throw Error("Dedicated local fixture URL required");
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const { rows } = await client.query(fixtureIdentitySql);
    if (rows.length !== 1) throw Error("Missing or ambiguous fixture identity");
    assertFixtureIdentity(rows[0], role, env);
    await client.query("SET search_path = pg_catalog, public, pg_temp");
    return client;
  } catch {
    await client.end();
    throw Error("Disposable fixture connection or identity check failed");
  }
}
