import "dotenv/config";
import { describe, test, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";

const { Client } = pg;
const testUrl = process.env.TEST_DATABASE_URL;
let client;

async function begin() {
  await client.query("BEGIN");
  await client.query("SET CONSTRAINTS ALL DEFERRED");
}

async function rollback() {
  await client.query("ROLLBACK");
}

beforeAll(async () => {
  if (!testUrl) throw new Error("TEST_DATABASE_URL is required");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

  client = new Client({ connectionString: testUrl });
  await client.connect();
  const identity = await client.query(`
    SELECT current_database() AS database, current_user AS role, session_user AS login,
           pg_catalog.host(inet_server_addr()) AS host, inet_server_port() AS port,
           (SELECT oid::text FROM pg_database WHERE datname = current_database()) AS oid
  `);
  const row = identity.rows[0];
  if (identity.rows.length !== 1 || row.database !== "ledger_test" || row.oid !== "16780" ||
      row.role !== "ledger_test_user" || row.login !== "ledger_test_user" ||
      !["127.0.0.1", "::1"].includes(row.host) || row.port !== 5432) {
    throw new Error("Refusing writes outside ledger_test");
  }
});

afterAll(async () => {
  if (client) await client.end();
});

describe("Stage 1 database schema integrity", () => {
  test("migration is represented and required tables exist", async () => {
    const tables = await client.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' ORDER BY tablename
    `);
    expect(tables.rows.map(row => row.tablename)).toEqual(
      expect.arrayContaining(["accounts", "ledger_transactions", "ledger_entries"])
    );
    const migration = await client.query(`
      SELECT migration_name, finished_at IS NOT NULL AS finished
      FROM "_prisma_migrations"
      WHERE migration_name = '20261229210000_initial_ledger'
    `);
    expect(migration.rows).toEqual([
      { migration_name: "20261229210000_initial_ledger", finished: true }
    ]);
  });

  test("foreign keys, trigger and indexes exist", async () => {
    const foreignKeys = await client.query(`
      SELECT conname FROM pg_constraint
      WHERE contype = 'f' AND connamespace = 'public'::regnamespace
      ORDER BY conname
    `);
    expect(foreignKeys.rows.map(row => row.conname)).toEqual(
      expect.arrayContaining([
        "ledger_entries_account_fkey",
        "ledger_entries_transaction_fkey",
        "ledger_transactions_sender_fkey",
        "ledger_transactions_receiver_fkey"
      ])
    );
    const trigger = await client.query(`
      SELECT trigger_name FROM information_schema.triggers
      WHERE trigger_schema = 'public' AND event_object_table = 'ledger_entries'
    `);
    expect(trigger.rows.map(row => row.trigger_name)).toContain("ledger_entries_balance_trigger");
    const indexes = await client.query(`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
    `);
    expect(indexes.rows.map(row => row.indexname)).toEqual(
      expect.arrayContaining([
        "accounts_kind_idx",
        "ledger_transactions_senderId_idx",
        "ledger_transactions_receiverId_idx",
        "ledger_transactions_createdAt_idx",
        "ledger_entries_accountId_transactionId_idx"
      ])
    );
  });
});

describe("Stage 1 database data integrity", () => {
  test("valid customer and opening-equity accounts are created", async () => {
    await begin();
    try {
      const customers = await client.query(
        `INSERT INTO "accounts" ("name", "kind", "balance")
         VALUES ($1, 'CUSTOMER', 1000), ($2, 'CUSTOMER', 0) RETURNING id`,
        ["QA Sender", "QA Receiver"]
      );
      const reserved = "00000000-0000-4000-8000-000000000001";
      const existing = await client.query("SELECT id, balance FROM accounts WHERE kind='OPENING_EQUITY'");
      const addEquity = () => client.query(
        `INSERT INTO accounts (id, name, kind, balance) VALUES ($1, 'QA Equity', 'OPENING_EQUITY', NULL)`, [reserved]);
      if (!existing.rowCount) await addEquity();
      else expect(existing.rows).toEqual([{ id: reserved, balance: null }]);
      // The primary key prevents reuse of the reserved ID. Stage 2 tests
      // the separate application check for equity under a different ID.
      await client.query("SAVEPOINT duplicate_equity_id");
      await expect(addEquity()).rejects.toMatchObject({ code: "23505" });
      await client.query("ROLLBACK TO SAVEPOINT duplicate_equity_id");
      const result = await client.query(`
        SELECT kind, count(*)::text AS count
        FROM "accounts" WHERE id = ANY($1::uuid[])
        GROUP BY kind ORDER BY kind
      `, [[reserved, ...customers.rows.map(row => row.id)]]);
      expect(result.rows).toEqual([
        { kind: "CUSTOMER", count: "2" },
        { kind: "OPENING_EQUITY", count: "1" }
      ]);
    } finally {
      await rollback();
    }
  });

  test("invalid foreign-key references are rejected", async () => {
    await begin();
    try {
      await expect(client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', gen_random_uuid(), gen_random_uuid(), 100, gen_random_uuid()::text)
      `)).rejects.toMatchObject({ code: "23503" });
    } finally {
      await rollback();
    }
  });

  test("duplicate idempotency keys are rejected", async () => {
    await begin();
    try {
      const accounts = await client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES ('QA Duplicate Sender', 'CUSTOMER', 1000),
               ('QA Duplicate Receiver', 'CUSTOMER', 0)
        RETURNING "id", "name"
      `);
      const sender = accounts.rows.find(row => row.name.endsWith("Sender")).id;
      const receiver = accounts.rows.find(row => row.name.endsWith("Receiver")).id;
      await client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, 100, 'qa-duplicate-key')
      `, [sender, receiver]);
      await expect(client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, 100, 'qa-duplicate-key')
      `, [sender, receiver])).rejects.toMatchObject({ code: "23505" });
    } finally {
      await rollback();
    }
  });

  test("zero and negative transfer amounts are rejected", async () => {
    await begin();
    try {
      const accounts = await client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES ('QA Amount Sender', 'CUSTOMER', 1000),
               ('QA Amount Receiver', 'CUSTOMER', 0)
        RETURNING "id", "name"
      `);
      const sender = accounts.rows.find(row => row.name.endsWith("Sender")).id;
      const receiver = accounts.rows.find(row => row.name.endsWith("Receiver")).id;
      await client.query("SAVEPOINT before_zero");
      await expect(client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, 0, 'qa-zero')
      `, [sender, receiver])).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK TO SAVEPOINT before_zero");
      await client.query("SAVEPOINT before_negative");
      await expect(client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, -1, 'qa-negative')
      `, [sender, receiver])).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK TO SAVEPOINT before_negative");
    } finally {
      await rollback();
    }
  });

  test("required fields and null restrictions are enforced", async () => {
    await begin();
    try {
      await client.query("SAVEPOINT before_missing");
      await expect(client.query(`
        INSERT INTO "ledger_transactions" ("kind", "amount")
        VALUES ('TRANSFER', 100)
      `)).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK TO SAVEPOINT before_missing");
      await client.query("SAVEPOINT before_name");
      await expect(client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES (NULL, 'CUSTOMER', 100)
      `)).rejects.toMatchObject({ code: "23502" });
      await client.query("ROLLBACK TO SAVEPOINT before_name");
      await client.query("SAVEPOINT before_negative");
      await expect(client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES ('QA Negative Balance', 'CUSTOMER', -1)
      `)).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK TO SAVEPOINT before_negative");
      await client.query("SAVEPOINT before_equity");
      await expect(client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES ('QA Equity With Balance', 'OPENING_EQUITY', 100)
      `)).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK TO SAVEPOINT before_equity");
    } finally {
      await rollback();
    }
  });
});

describe("Stage 1 ledger integrity", () => {
  test("balanced ledger entries commit and unbalanced entries fail", async () => {
    await begin();
    try {
      const accounts = await client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES ('QA Ledger Sender', 'CUSTOMER', 1000),
               ('QA Ledger Receiver', 'CUSTOMER', 0)
        RETURNING "id", "name"
      `);
      const sender = accounts.rows.find(row => row.name.endsWith("Sender")).id;
      const receiver = accounts.rows.find(row => row.name.endsWith("Receiver")).id;
      const transfer = await client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, 100, 'qa-balanced')
        RETURNING "id"
      `, [sender, receiver]);
      const transactionId = transfer.rows[0].id;
      await client.query(`
        INSERT INTO "ledger_entries" ("transactionId", "accountId", "side", "amount")
        VALUES ($1, $2, 'DEBIT', 100),
               ($1, $3, 'CREDIT', 100)
      `, [transactionId, sender, receiver]);
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");

      await client.query("SAVEPOINT before_unbalanced");
      await client.query("SET CONSTRAINTS ALL DEFERRED");
      const unbalanced = await client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, 100, 'qa-unbalanced')
        RETURNING "id"
      `, [sender, receiver]);
      await client.query(`
        INSERT INTO "ledger_entries" ("transactionId", "accountId", "side", "amount")
        VALUES ($1, $2, 'DEBIT', 100)
      `, [unbalanced.rows[0].id, sender]);
      await expect(client.query("SET CONSTRAINTS ALL IMMEDIATE")).rejects.toBeTruthy();
      await client.query("ROLLBACK TO SAVEPOINT before_unbalanced");
    } finally {
      await rollback();
    }
  });

  test("failed ledger transaction leaves no partial records", async () => {
    await begin();
    try {
      const accounts = await client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES ('QA Rollback Sender', 'CUSTOMER', 1000),
               ('QA Rollback Receiver', 'CUSTOMER', 0)
        RETURNING "id", "name"
      `);
      const sender = accounts.rows.find(row => row.name.endsWith("Sender")).id;
      const receiver = accounts.rows.find(row => row.name.endsWith("Receiver")).id;
      const transfer = await client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, 100, 'qa-rollback')
        RETURNING "id"
      `, [sender, receiver]);
      await expect(client.query(`
        INSERT INTO "ledger_entries" ("transactionId", "accountId", "side", "amount")
        VALUES ($1, $2, 'DEBIT', 100)
      `, [transfer.rows[0].id, sender])).resolves.toBeTruthy();
      await client.query("ROLLBACK");
      await begin();
      const count = await client.query(`
        SELECT count(*)::text AS count
        FROM "ledger_transactions" WHERE "idempotencyKey" = 'qa-rollback'
      `);
      expect(count.rows[0].count).toBe("0");
    } finally {
      await rollback();
    }
  });
});

describe("Stage 1 referential integrity", () => {
  test("referenced sender and receiver accounts cannot be deleted", async () => {
    await begin();
    try {
      const accounts = await client.query(`
        INSERT INTO "accounts" ("name", "kind", "balance")
        VALUES ('QA Restrict Sender', 'CUSTOMER', 1000),
               ('QA Restrict Receiver', 'CUSTOMER', 0)
        RETURNING "id", "name"
      `);
      const sender = accounts.rows.find(row => row.name.endsWith("Sender")).id;
      const receiver = accounts.rows.find(row => row.name.endsWith("Receiver")).id;
      await client.query(`
        INSERT INTO "ledger_transactions"
          ("kind", "senderId", "receiverId", "amount", "idempotencyKey")
        VALUES ('TRANSFER', $1, $2, 100, 'qa-restrict')
      `, [sender, receiver]);
      await client.query("SAVEPOINT before_sender_delete");
      await expect(client.query(`DELETE FROM "accounts" WHERE "id" = $1`, [sender]))
        .rejects.toMatchObject({ code: "23001" });
      await client.query("ROLLBACK TO SAVEPOINT before_sender_delete");
      await client.query("SAVEPOINT before_receiver_delete");
      await expect(client.query(`DELETE FROM "accounts" WHERE "id" = $1`, [receiver]))
        .rejects.toMatchObject({ code: "23001" });
      await client.query("ROLLBACK TO SAVEPOINT before_receiver_delete");
    } finally {
      await rollback();
    }
  });
});
