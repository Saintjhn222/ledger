-- Read-only, after separate approval and independent target verification.
-- Compare server, database name, OID and role against the approved inventory.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog, public, pg_temp;
SELECT inet_server_addr(), inet_server_port(), current_database(), oid, current_user
FROM pg_database WHERE datname = current_database();

SELECT migration_name, finished_at, rolled_back_at
FROM public._prisma_migrations ORDER BY started_at;

-- Review any ownership, membership or elevated privilege before proceeding.
WITH runtime AS (
    SELECT * FROM pg_roles
    WHERE rolname = CASE current_database()
        WHEN 'ledger_test' THEN 'ledger_test_user'
        WHEN 'ledger_dev' THEN 'ledger_app'
    END
)
SELECT r.rolname, r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolreplication, r.rolbypassrls,
       ARRAY(SELECT p.rolname FROM pg_roles p
             WHERE p.oid <> r.oid AND pg_has_role(r.oid, p.oid, 'MEMBER')) AS memberships,
       has_schema_privilege(r.oid, 'public', 'CREATE') AS schema_create,
       c.relname, pg_get_userbyid(c.relowner) AS owner,
       has_table_privilege(r.oid, c.oid, 'SELECT') AS can_read,
       has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
       has_any_column_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
       has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete,
       has_table_privilege(r.oid, c.oid, 'TRUNCATE') AS can_truncate,
       has_table_privilege(r.oid, c.oid, 'TRIGGER') AS can_create_trigger
FROM runtime r CROSS JOIN pg_class c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('accounts', 'ledger_transactions', 'ledger_entries');

-- Expect zero. Include parents with no entries. Never repair historical rows here.
SELECT count(*) AS inconsistent_transactions
FROM (
    SELECT t.id
    FROM public.ledger_transactions t
    LEFT JOIN public.ledger_entries e ON e."transactionId" = t.id
    LEFT JOIN public.accounts a ON a.id = e."accountId"
    GROUP BY t.id
    HAVING count(e."transactionId") <> 2
        OR count(*) FILTER (WHERE e.side = 'CREDIT' AND e.amount = t.amount
                            AND a.id = t."receiverId" AND a.kind = 'CUSTOMER') <> 1
        OR count(*) FILTER (WHERE e.side = 'DEBIT' AND e.amount = t.amount AND (
            (t.kind = 'TRANSFER' AND a.id = t."senderId" AND a.kind = 'CUSTOMER')
            OR (t.kind = 'OPENING_BALANCE' AND a.kind = 'OPENING_EQUITY')
        )) <> 1
) invalid;
ROLLBACK;
