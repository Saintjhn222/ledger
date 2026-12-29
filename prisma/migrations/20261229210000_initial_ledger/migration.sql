CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE "AccountKind" AS ENUM ('CUSTOMER', 'OPENING_EQUITY');
CREATE TYPE "LedgerTransactionKind" AS ENUM ('TRANSFER', 'OPENING_BALANCE');
CREATE TYPE "LedgerEntrySide" AS ENUM ('DEBIT', 'CREDIT');

CREATE TABLE "accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "kind" "AccountKind" NOT NULL,
    "balance" BIGINT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "accounts_customer_balance_check"
        CHECK ("kind" <> 'CUSTOMER' OR ("balance" IS NOT NULL AND "balance" >= 0)),
    CONSTRAINT "accounts_opening_equity_balance_check"
        CHECK ("kind" <> 'OPENING_EQUITY' OR "balance" IS NULL)
);

CREATE INDEX "accounts_kind_idx" ON "accounts"("kind");

CREATE TABLE "ledger_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "LedgerTransactionKind" NOT NULL,
    "senderId" UUID,
    "receiverId" UUID,
    "amount" BIGINT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_transactions_idempotency_key_key"
        UNIQUE ("idempotencyKey"),
    CONSTRAINT "ledger_transactions_transfer_payload_check"
        CHECK (
            "kind" <> 'TRANSFER'
            OR (
                "senderId" IS NOT NULL
                AND "receiverId" IS NOT NULL
                AND "senderId" <> "receiverId"
                AND "amount" IS NOT NULL
                AND "amount" > 0
                AND "idempotencyKey" IS NOT NULL
            )
        ),
    CONSTRAINT "ledger_transactions_opening_payload_check"
        CHECK (
            "kind" <> 'OPENING_BALANCE'
            OR (
                "senderId" IS NULL
                AND "receiverId" IS NOT NULL
                AND "amount" IS NOT NULL
                AND "amount" > 0
                AND "idempotencyKey" IS NULL
            )
        ),
    CONSTRAINT "ledger_transactions_sender_fkey"
        FOREIGN KEY ("senderId") REFERENCES "accounts"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ledger_transactions_receiver_fkey"
        FOREIGN KEY ("receiverId") REFERENCES "accounts"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ledger_transactions_senderId_idx"
    ON "ledger_transactions"("senderId");
CREATE INDEX "ledger_transactions_receiverId_idx"
    ON "ledger_transactions"("receiverId");
CREATE INDEX "ledger_transactions_createdAt_idx"
    ON "ledger_transactions"("createdAt");

CREATE TABLE "ledger_entries" (
    "transactionId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "side" "LedgerEntrySide" NOT NULL,
    "amount" BIGINT NOT NULL,

    CONSTRAINT "ledger_entries_pkey"
        PRIMARY KEY ("transactionId", "accountId"),
    CONSTRAINT "ledger_entries_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "ledger_entries_transaction_fkey"
        FOREIGN KEY ("transactionId") REFERENCES "ledger_transactions"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ledger_entries_account_fkey"
        FOREIGN KEY ("accountId") REFERENCES "accounts"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ledger_entries_accountId_transactionId_idx"
    ON "ledger_entries"("accountId", "transactionId");

CREATE OR REPLACE FUNCTION "check_ledger_transaction"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    transaction_record "ledger_transactions"%ROWTYPE;
    entry_transaction_id UUID;
    entry_count INTEGER;
    debit_total BIGINT;
    credit_total BIGINT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        entry_transaction_id := OLD."transactionId";
    ELSE
        entry_transaction_id := NEW."transactionId";
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM "ledger_transactions"
        WHERE "id" = entry_transaction_id
    ) THEN
        RETURN NULL;
    END IF;

    SELECT * INTO transaction_record
    FROM "ledger_transactions"
    WHERE "id" = entry_transaction_id;

    SELECT COUNT(*),
           COALESCE(SUM("amount") FILTER (WHERE "side" = 'DEBIT'), 0),
           COALESCE(SUM("amount") FILTER (WHERE "side" = 'CREDIT'), 0)
    INTO entry_count, debit_total, credit_total
    FROM "ledger_entries"
    WHERE "transactionId" = transaction_record."id";

    IF entry_count <> 2 OR debit_total <> credit_total THEN
        RAISE EXCEPTION 'Ledger transaction must have exactly two balanced entries';
    END IF;

    IF transaction_record."kind" = 'TRANSFER' THEN
        IF transaction_record."senderId" IS NULL
           OR transaction_record."receiverId" IS NULL
           OR transaction_record."amount" IS NULL
           OR debit_total <> transaction_record."amount"
           OR NOT EXISTS (
               SELECT 1
               FROM "ledger_entries"
               WHERE "transactionId" = transaction_record."id"
                 AND "side" = 'DEBIT'
                 AND "accountId" = transaction_record."senderId"
           )
           OR NOT EXISTS (
               SELECT 1
               FROM "ledger_entries"
               WHERE "transactionId" = transaction_record."id"
                 AND "side" = 'CREDIT'
                 AND "accountId" = transaction_record."receiverId"
           )
           OR NOT EXISTS (
               SELECT 1
               FROM "accounts"
               WHERE "id" = transaction_record."senderId"
                 AND "kind" = 'CUSTOMER'
           )
           OR NOT EXISTS (
               SELECT 1
               FROM "accounts"
               WHERE "id" = transaction_record."receiverId"
                 AND "kind" = 'CUSTOMER'
           ) THEN
            RAISE EXCEPTION 'Transfer ledger entries do not match the transaction';
        END IF;
    ELSE
        IF transaction_record."senderId" IS NOT NULL
           OR transaction_record."receiverId" IS NULL
           OR transaction_record."amount" IS NULL
           OR debit_total <> transaction_record."amount"
           OR NOT EXISTS (
               SELECT 1
               FROM "ledger_entries" entry
               JOIN "accounts" account ON account."id" = entry."accountId"
               WHERE entry."transactionId" = transaction_record."id"
                 AND entry."side" = 'DEBIT'
                 AND account."kind" = 'OPENING_EQUITY'
           )
           OR NOT EXISTS (
               SELECT 1
               FROM "ledger_entries" entry
               JOIN "accounts" account ON account."id" = entry."accountId"
               WHERE entry."transactionId" = transaction_record."id"
                 AND entry."side" = 'CREDIT'
                 AND entry."accountId" = transaction_record."receiverId"
                 AND account."kind" = 'CUSTOMER'
           ) THEN
            RAISE EXCEPTION 'Opening ledger entries do not match the transaction';
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ledger_entries_balance_trigger"
AFTER INSERT OR UPDATE OR DELETE ON "ledger_entries"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "check_ledger_transaction"();
