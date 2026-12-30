-- Fixture only. The launcher verifies the same session before setting the pins.
BEGIN;
SET LOCAL search_path = pg_catalog, public, pg_temp;
DO $$
DECLARE
    target regclass;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_database d CROSS JOIN fixture_guard.cluster_identity() i
        WHERE current_database() = 'ledger_test' AND d.datname = current_database()
          AND current_user = 'ledger_migrator' AND session_user = current_user
          AND inet_server_addr() = '127.0.0.1' AND inet_server_port() = 55432
          AND d.oid <> 16780 AND d.oid::text = current_setting('ledger.expected_oid')
          AND i.system_id = current_setting('ledger.expected_system_id')
          AND i.data_dir = current_setting('ledger.expected_data_dir')
    ) OR NOT EXISTS (
        SELECT 1 FROM public._prisma_migrations
        WHERE migration_name = '20261230160000_protect_ledger_history'
          AND finished_at IS NOT NULL AND rolled_back_at IS NULL
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_roles r WHERE r.rolname = 'ledger_test_user'
          AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
          AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
          AND NOT EXISTS (SELECT FROM pg_roles p WHERE p.oid <> r.oid
                          AND pg_has_role(r.oid, p.oid, 'MEMBER'))
    ) THEN
        RAISE EXCEPTION 'Unexpected fixture target, migration or runtime role';
    END IF;
    GRANT SELECT, INSERT, UPDATE (balance) ON public.accounts TO ledger_test_user;
    FOREACH target IN ARRAY ARRAY[
        'public.ledger_transactions'::regclass, 'public.ledger_entries'::regclass
    ] LOOP
        IF NOT EXISTS (SELECT FROM pg_class WHERE oid = target AND relowner = current_user::regrole) THEN
            RAISE EXCEPTION 'Unexpected table owner';
        END IF;
        EXECUTE format('REVOKE ALL ON TABLE %s FROM ledger_test_user', target);
        EXECUTE format('GRANT SELECT, INSERT ON TABLE %s TO ledger_test_user', target);
        IF has_any_column_privilege('ledger_test_user', target, 'UPDATE, REFERENCES')
           OR has_table_privilege('ledger_test_user', target, 'DELETE, TRUNCATE, TRIGGER')
           OR NOT has_table_privilege('ledger_test_user', target, 'SELECT')
           OR NOT has_table_privilege('ledger_test_user', target, 'INSERT') THEN
            RAISE EXCEPTION 'Unexpected runtime privileges';
        END IF;
    END LOOP;
END;
$$;
COMMIT;
