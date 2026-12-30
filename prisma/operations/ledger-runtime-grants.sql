-- Proposal only. Separate approval required for each target after migration.
-- Keep writes paused. Supply ledger.expected_database and ledger.expected_oid as
-- session settings from the independently verified inventory, never by discovery.
-- Execute as ledger_migrator on the verified local instance, never on shadow.
BEGIN;
SET LOCAL search_path = pg_catalog, public, pg_temp;
DO $$
DECLARE
    runtime_role name;
    ledger_table regclass;
BEGIN
    IF current_user <> 'ledger_migrator' OR session_user <> current_user
       OR current_database() NOT IN ('ledger_dev', 'ledger_test')
       OR current_database() IS DISTINCT FROM current_setting('ledger.expected_database', true)
       OR (SELECT oid::text FROM pg_database WHERE datname = current_database())
          IS DISTINCT FROM current_setting('ledger.expected_oid', true)
       OR inet_server_addr() IS NULL OR inet_server_addr() NOT IN ('127.0.0.1', '::1')
       OR inet_server_port() <> 5432 THEN
        RAISE EXCEPTION 'Unexpected or unverified ledger grant target';
    END IF;

    runtime_role := CASE current_database()
        WHEN 'ledger_test' THEN 'ledger_test_user'
        WHEN 'ledger_dev' THEN 'ledger_app'
    END;
    IF NOT EXISTS (
        SELECT 1 FROM public._prisma_migrations
        WHERE migration_name = '20261230160000_protect_ledger_history'
          AND finished_at IS NOT NULL AND rolled_back_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Expected ledger migration has not completed';
    END IF;

    -- Stop for separate review if the role can inherit or assume other powers.
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles r WHERE r.rolname = runtime_role
          AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
          AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
          AND NOT EXISTS (SELECT 1 FROM pg_roles p WHERE p.oid <> r.oid
                          AND pg_has_role(r.oid, p.oid, 'MEMBER'))
    ) THEN
        RAISE EXCEPTION 'Missing or elevated runtime role requires review';
    END IF;

    FOREACH ledger_table IN ARRAY ARRAY[
        'public.ledger_transactions'::regclass, 'public.ledger_entries'::regclass
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = ledger_table
                       AND relowner = current_user::regrole) THEN
            RAISE EXCEPTION 'Unexpected ledger table owner';
        END IF;
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %s FROM %I', ledger_table, runtime_role);
        EXECUTE format('GRANT SELECT, INSERT ON TABLE %s TO %I', ledger_table, runtime_role);
        -- Effective checks include PUBLIC and column grants. Do not alter other roles.
        IF has_any_column_privilege(runtime_role, ledger_table, 'UPDATE, REFERENCES')
           OR has_table_privilege(runtime_role, ledger_table, 'DELETE, TRUNCATE, TRIGGER')
           OR NOT has_table_privilege(runtime_role, ledger_table, 'SELECT')
           OR NOT has_table_privilege(runtime_role, ledger_table, 'INSERT') THEN
            RAISE EXCEPTION 'Unexpected effective runtime grants on %', ledger_table;
        END IF;
    END LOOP;
END;
$$;
COMMIT;
