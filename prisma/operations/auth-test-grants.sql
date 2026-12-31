-- Stage 5 test database only. Independently verify the pinned cluster identity before execution.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $$
BEGIN
    IF current_user <> 'ledger_migrator' OR session_user <> current_user
       OR current_database() <> 'ledger_test'
       OR (SELECT oid FROM pg_database WHERE datname = current_database()) <> 16780
       OR inet_server_addr() IS DISTINCT FROM '::1'::inet
       OR inet_server_port() IS DISTINCT FROM 5432 OR pg_is_in_recovery()
       OR NOT EXISTS (
           SELECT 1 FROM public._prisma_migrations
           WHERE migration_name = '20261231190000_add_user_sessions_and_account_ownership'
             AND checksum = '400bfbd58662fe1ff12b3bd279857708832c7707dd11dda7015776bcfee53c25'
             AND finished_at IS NOT NULL AND rolled_back_at IS NULL
       ) THEN
        RAISE EXCEPTION 'Unexpected test target or migration';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles r WHERE rolname = 'ledger_app'
          AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
          AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
          AND NOT EXISTS (SELECT 1 FROM pg_roles p WHERE p.oid <> r.oid
                          AND pg_has_role(r.oid, p.oid, 'MEMBER'))
    ) OR (SELECT count(*) FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
            AND relname IN ('users', 'sessions', 'account_owners')
            AND relowner = current_user::regrole) <> 3 THEN
        RAISE EXCEPTION 'Unexpected runtime privileges or table ownership';
    END IF;
END $$;

GRANT CONNECT ON DATABASE ledger_test TO ledger_app;
GRANT USAGE ON SCHEMA public TO ledger_app;
GRANT SELECT, INSERT ON public.accounts, public.ledger_transactions, public.ledger_entries TO ledger_app;
GRANT UPDATE (balance) ON public.accounts TO ledger_app;

GRANT SELECT (id, email, "passwordHash"), INSERT (email, "passwordHash")
    ON public.users TO ledger_app;
GRANT SELECT ("tokenHash", "userId", "expiresAt", "revokedAt"),
      INSERT ("tokenHash", "userId", "expiresAt"), UPDATE ("revokedAt")
    ON public.sessions TO ledger_app;
GRANT SELECT ("accountId", "userId"), INSERT ("accountId", "userId")
    ON public.account_owners TO ledger_app;

DO $$
DECLARE
    t regclass;
    col name;
BEGIN
    IF NOT has_database_privilege('ledger_app',current_database(),'CONNECT')
       OR NOT has_schema_privilege('ledger_app','public','USAGE') THEN
        RAISE EXCEPTION 'Missing test runtime access';
    END IF;
    FOREACH t IN ARRAY ARRAY['public.accounts'::regclass,'public.ledger_transactions'::regclass,
                             'public.ledger_entries'::regclass] LOOP
        IF NOT has_table_privilege('ledger_app', t, 'SELECT')
           OR NOT has_table_privilege('ledger_app', t, 'INSERT')
           OR has_table_privilege('ledger_app', t, 'UPDATE, DELETE, TRUNCATE, TRIGGER, MAINTAIN')
           OR has_any_column_privilege('ledger_app', t, 'REFERENCES') THEN
            RAISE EXCEPTION 'Unexpected ledger privileges on %',t;
        END IF;
        FOR col IN SELECT attname FROM pg_attribute
                   WHERE attrelid = t AND attnum > 0 AND NOT attisdropped LOOP
            IF has_column_privilege('ledger_app', t, col, 'UPDATE') <>
                    (col='balance' AND t='public.accounts'::regclass) THEN
                RAISE EXCEPTION 'Unexpected ledger column privileges';
            END IF;
        END LOOP;
    END LOOP;
    FOREACH t IN ARRAY ARRAY['public.users'::regclass, 'public.sessions'::regclass,
                             'public.account_owners'::regclass] LOOP
        IF has_table_privilege('ledger_app', t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, MAINTAIN')
           OR has_any_column_privilege('ledger_app', t, 'REFERENCES') THEN
            RAISE EXCEPTION 'Excessive table privileges on %', t;
        END IF;
        FOR col IN SELECT attname FROM pg_attribute
                   WHERE attrelid = t AND attnum > 0 AND NOT attisdropped LOOP
            IF has_column_privilege('ledger_app', t, col, 'SELECT') <>
                 (col IN ('email','passwordHash','tokenHash','userId','expiresAt','revokedAt','accountId')
                  OR (col = 'id' AND t = 'public.users'::regclass))
               OR has_column_privilege('ledger_app', t, col, 'INSERT') <>
                 (col IN ('email','passwordHash','tokenHash','userId','expiresAt','accountId'))
               OR has_column_privilege('ledger_app', t, col, 'UPDATE') <>
                 (col = 'revokedAt' AND t = 'public.sessions'::regclass) THEN
                RAISE EXCEPTION 'Unexpected column privileges on %.%', t, col;
            END IF;
        END LOOP;
    END LOOP;
END $$;
COMMIT;
