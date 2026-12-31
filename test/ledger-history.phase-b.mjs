/**
 * Phase B only. Run separately with node --test after explicit fixture approval.
 * Use a fresh disposable instance with its own ledger_test and pinned OID.
 * Use a separate isolated environment where 127.0.0.1:55432 belongs to this fixture.
 * Provision its schema and grants through a separately approved, identity-checked
 * fixture process. Do not repoint the normal S1 launcher (OID 16780) at this instance.
 * Set LEDGER_QA_FIXTURE=approved-disposable and LEDGER_QA_DISPOSABLE_OID from
 * the approved inventory along with LEDGER_QA_SYSTEM_ID and LEDGER_QA_DATA_DIR. Provide only fixture credentials via LEDGER_QA_OWNER_URL
 * and LEDGER_QA_RUNTIME_URL. No automatic env loading or cleanup. Successful
 * commits retain synthetic data until separately approved fixture disposal.
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import { connectFixture } from "./fixture-guard.mjs";
import { stage5, connectTest } from "./stage5-target.mjs";

async function refused(client, sql, values, code) {
  await client.query("BEGIN");
  try {
    await assert.rejects(client.query(sql, values), { code });
  } finally {
    await client.query("ROLLBACK");
  }
}

const amount = "9007199254740993"; // above JS safe integer, exact in PostgreSQL
const transfer = `INSERT INTO ledger_transactions
  (id, kind, "senderId", "receiverId", amount, "idempotencyKey")
  VALUES ($1, 'TRANSFER', $2, $3, $4, $5)`;
const entry = `INSERT INTO ledger_entries ("transactionId","accountId",side,amount)
  VALUES ($1,$2,$3,$4)`;

test("F1–F3 commit, rollback and protected history", async t => {
  const owner = stage5 ? await connectTest("ledger_migrator") :
    await connectFixture("ledger_migrator", process.env.LEDGER_QA_OWNER_URL, process.env, pg.Client);
  t.after(() => owner.end());
  const app = stage5 ? await connectTest("ledger_app") :
    await connectFixture("ledger_test_user", process.env.LEDGER_QA_RUNTIME_URL, process.env, pg.Client);
  t.after(() => app.end());
  const { rows } = await owner.query(`
    SELECT EXISTS(SELECT FROM _prisma_migrations
      WHERE migration_name='20261230160000_protect_ledger_history'
        AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS migrated,
      EXISTS(SELECT FROM pg_constraint WHERE conrelid='public.ledger_entries'::regclass
        AND conname='ledger_entries_transaction_fkey' AND confdeltype='r') AS restricted,
      EXISTS(SELECT FROM accounts) OR EXISTS(SELECT FROM ledger_transactions)
        OR EXISTS(SELECT FROM ledger_entries) AS occupied`);
  assert.deepEqual(rows, [{ migrated: true, restricted: true, occupied: stage5 }]);

  const [a, b, first, opening, key] = Array.from({ length: 5 }, () => randomUUID());
  const equity = stage5 ? "00000000-0000-4000-8000-000000000001" : randomUUID();
  if (stage5) {
    const existing = await owner.query("SELECT id FROM accounts WHERE kind='OPENING_EQUITY'");
    assert.deepEqual(existing.rows, [{ id: equity }], "Run Stage 2 bootstrap first");
  }
  await app.query("BEGIN");
  try {
    if (!stage5) await app.query("INSERT INTO accounts (id,name,kind,balance) VALUES ($1,'QA equity','OPENING_EQUITY',NULL)", [equity]);
    await app.query(`INSERT INTO accounts (id,name,kind,balance) VALUES
      ($1,'History A','CUSTOMER',0), ($2,'History B','CUSTOMER',$3)`, [a,b,amount]);
    await app.query(`INSERT INTO ledger_transactions (id,kind,"receiverId",amount)
      VALUES ($1,'OPENING_BALANCE',$2,$3)`, [opening,a,amount]);
    await app.query(entry, [opening,equity,"DEBIT",amount]);
    await app.query(entry, [opening,a,"CREDIT",amount]);
    await app.query(transfer, [first,a,b,amount,key]);
    await app.query(entry, [first,a,"DEBIT",amount]);
    await app.query(entry, [first,b,"CREDIT",amount]);
    await app.query("COMMIT");
  } catch (error) {
    await app.query("ROLLBACK");
    throw error;
  }

  async function snapshot() {
    return (await owner.query(`SELECT t.id, t."idempotencyKey", e."accountId", e.amount::text, e.side
      FROM ledger_transactions t JOIN ledger_entries e ON t.id=e."transactionId"
      ORDER BY t.id,e.side`)).rows;
  }
  const posted = await snapshot();
  assert.equal((stage5 ? posted.filter(row => row.id === first || row.id === opening) : posted).length, 4);
  assert.deepEqual(posted.filter(row => row.id === first), [
    { id:first, idempotencyKey:key, accountId:a, amount, side:"DEBIT" },
    { id:first, idempotencyKey:key, accountId:b, amount, side:"CREDIT" },
  ]);

  for (const [label, entries] of Object.entries({
    absent: [], incomplete: [[a,"DEBIT",amount]],
    unbalanced: [[a,"DEBIT",amount],[b,"CREDIT","1"]],
    mismatched: [[a,"DEBIT","1"],[b,"CREDIT","1"]],
    reversed: [[a,"CREDIT",amount],[b,"DEBIT",amount]],
    wrongRole: [[equity,"DEBIT",amount],[b,"CREDIT",amount]],
  })) {
    await t.test("rejected commit leaves no rows: " + label, async () => {
      const id = randomUUID();
      await app.query("BEGIN");
      try {
        await app.query(transfer, [id,label === "wrongRole" ? equity : a,b,amount,randomUUID()]);
        for (const values of entries) await app.query(entry, [id,...values]);
        await assert.rejects(app.query("COMMIT"), { code:"23514" });
        const check = `SELECT id FROM ledger_transactions WHERE id=$1
          UNION ALL SELECT "transactionId" FROM ledger_entries WHERE "transactionId"=$1`;
        for (const client of [app,owner]) assert.deepEqual((await client.query(check,[id])).rows, []);
      } finally {
        await app.query("ROLLBACK");
      }
    });
  }

  for (const [sql, values] of [
    ['UPDATE ledger_transactions SET amount=2 WHERE id=$1',[first]],
    ['UPDATE ledger_transactions SET "senderId"=$2 WHERE id=$1',[first,equity]],
    ['UPDATE ledger_transactions SET "idempotencyKey"=$2 WHERE id=$1',[first,randomUUID()]],
    ['DELETE FROM ledger_transactions WHERE id=$1',[first]],
    ['UPDATE ledger_entries SET "transactionId"=$2 WHERE "transactionId"=$1 AND "accountId"=$3',[first,opening,b]],
    ['UPDATE ledger_entries SET amount=2 WHERE "transactionId"=$1',[first]],
    ['DELETE FROM ledger_entries WHERE "transactionId"=$1',[first]],
  ]) {
    await refused(owner,sql,values,"23001");
    await refused(app,sql,values,"42501");
  }
  await refused(owner, "UPDATE accounts SET id=$2 WHERE id=$1",[a,randomUUID()],"23001");
  await refused(owner, "UPDATE accounts SET kind='OPENING_EQUITY', balance=NULL WHERE id=$1",[a],"23001");
  await refused(app,transfer,[randomUUID(),a,b,amount,key],"23505");
  for (const table of ["public.ledger_entries","public.ledger_transactions"]) {
    const result = await app.query(`SELECT has_table_privilege($1,'TRUNCATE') AS allowed`,[table]);
    assert.deepEqual(result.rows,[{ allowed:false }]);
  }
  assert.deepEqual(await snapshot(),posted);
});
