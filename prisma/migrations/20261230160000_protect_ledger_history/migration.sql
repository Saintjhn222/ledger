BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, public, pg_temp;

-- Keep the history scan and installation atomic. Stop if another writer is active.
LOCK TABLE public.accounts, public.ledger_transactions, public.ledger_entries
    IN ACCESS EXCLUSIVE MODE;

-- The initial checks already require positive amounts and valid parent payloads.
-- Matching both entries individually avoids summing potentially large BIGINTs.
CREATE FUNCTION public.validate_ledger_transaction(transaction_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.ledger_transactions t
        JOIN public.ledger_entries e ON e."transactionId" = t.id
        JOIN public.accounts a ON a.id = e."accountId"
        WHERE t.id = transaction_id
        GROUP BY t.id
        HAVING count(*) = 2
           AND count(*) FILTER (
               WHERE e.side = 'CREDIT' AND e.amount = t.amount
                 AND a.id = t."receiverId" AND a.kind = 'CUSTOMER'
           ) = 1
           AND count(*) FILTER (
               WHERE e.side = 'DEBIT' AND e.amount = t.amount
                 AND (
                     (t.kind = 'TRANSFER' AND a.id = t."senderId" AND a.kind = 'CUSTOMER')
                     OR (t.kind = 'OPENING_BALANCE' AND a.kind = 'OPENING_EQUITY')
                 )
           ) = 1
    ) THEN
        RAISE EXCEPTION 'Ledger transaction requires two matching balanced entries'
            USING ERRCODE = '23514';
    END IF;
END;
$$;

-- Existing transactions do not fire insert triggers. Refuse inconsistent history.
DO $$
BEGIN
    PERFORM public.validate_ledger_transaction(t.id) FROM public.ledger_transactions t;
END;
$$;

ALTER TABLE public.ledger_entries
    DROP CONSTRAINT ledger_entries_transaction_fkey,
    ADD CONSTRAINT ledger_entries_transaction_fkey
        FOREIGN KEY ("transactionId") REFERENCES public.ledger_transactions(id)
        ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION public.check_ledger_transaction()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF TG_TABLE_NAME = 'ledger_transactions' THEN
        PERFORM public.validate_ledger_transaction(NEW.id);
    ELSE
        PERFORM public.validate_ledger_transaction(NEW."transactionId");
    END IF;
    RETURN NULL;
END;
$$;

-- Parent inserts schedule validation even when no entries are inserted.
CREATE CONSTRAINT TRIGGER ledger_transactions_balance_trigger
AFTER INSERT ON public.ledger_transactions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.check_ledger_transaction();

DROP TRIGGER ledger_entries_balance_trigger ON public.ledger_entries;
CREATE CONSTRAINT TRIGGER ledger_entries_balance_trigger
AFTER INSERT ON public.ledger_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.check_ledger_transaction();

CREATE FUNCTION public.reject_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Protected ledger record cannot be changed on %', TG_TABLE_NAME
        USING ERRCODE = '23001';
END;
$$;

CREATE TRIGGER accounts_protect_identity
BEFORE UPDATE ON public.accounts
FOR EACH ROW WHEN (OLD.id IS DISTINCT FROM NEW.id OR OLD.kind IS DISTINCT FROM NEW.kind)
EXECUTE FUNCTION public.reject_ledger_mutation();

CREATE TRIGGER ledger_transactions_append_only
BEFORE UPDATE OR DELETE ON public.ledger_transactions
FOR EACH ROW EXECUTE FUNCTION public.reject_ledger_mutation();

CREATE TRIGGER ledger_entries_append_only
BEFORE UPDATE OR DELETE ON public.ledger_entries
FOR EACH ROW EXECUTE FUNCTION public.reject_ledger_mutation();

-- TRUNCATE bypasses row triggers. Runtime privileges are restricted separately.
CREATE TRIGGER ledger_transactions_protect_truncate
BEFORE TRUNCATE ON public.ledger_transactions
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_ledger_mutation();

CREATE TRIGGER ledger_entries_protect_truncate
BEFORE TRUNCATE ON public.ledger_entries
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_ledger_mutation();

COMMIT;
