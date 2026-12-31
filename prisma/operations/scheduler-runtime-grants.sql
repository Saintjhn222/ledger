-- Development only. Run with error-stop as ledger_migrator.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $$
BEGIN
    IF current_user <> 'ledger_migrator' OR session_user <> current_user
       OR current_database() <> 'ledger_dev'
       OR (SELECT oid FROM pg_database WHERE datname = current_database()) <> 16779
       OR (SELECT system_identifier FROM pg_control_system()) <> 7723573707994057444
       OR inet_server_addr() IS DISTINCT FROM '::1'::inet
       OR inet_server_port() IS DISTINCT FROM 5432 OR pg_is_in_recovery()
       OR NOT EXISTS (
           SELECT 1 FROM public._prisma_migrations
           WHERE migration_name = '20270101000000_add_payment_scheduler'
             AND checksum = '76559f81c08e2ee5209ec5d47a0ed523f9f3a8515a553c2b190222a15efbafd6'
             AND finished_at IS NOT NULL AND rolled_back_at IS NULL
       ) THEN
        RAISE EXCEPTION 'Unverified development database or migration';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles r WHERE rolname = 'ledger_app'
          AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
          AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
          AND NOT EXISTS (SELECT 1 FROM pg_roles p WHERE p.oid <> r.oid
                          AND pg_has_role(r.oid, p.oid, 'MEMBER'))
    ) OR (SELECT count(*) FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
            AND relname IN ('schedules', 'occurrences', 'attempts')
            AND relowner = current_user::regrole) <> 3 THEN
        RAISE EXCEPTION 'Unexpected runtime privileges or table ownership';
    END IF;
END $$;

GRANT SELECT (id, "ownerId", "senderId", "receiverId", amount, cadence, "startAt", "endAt", "nextDueAt", status),
      INSERT ("ownerId", "senderId", "receiverId", amount, cadence, "startAt", "endAt", "nextDueAt"),
      UPDATE (status, "nextDueAt") ON public.schedules TO ledger_app;
GRANT SELECT (id, "scheduleId", "dueAt", status, "attemptCount", "nextAttemptAt", "idempotencyKey", "transactionId"),
      INSERT (id, "scheduleId", "dueAt", "nextAttemptAt", "idempotencyKey"),
      UPDATE (status, "attemptCount", "nextAttemptAt", "transactionId") ON public.occurrences TO ledger_app;
GRANT SELECT (id, "occurrenceId", "attemptNo", outcome, "errorCode", "createdAt"),
      INSERT ("occurrenceId", "attemptNo", outcome, "errorCode") ON public.attempts TO ledger_app;

DO $$
DECLARE
    t regclass;
    col name;
BEGIN
    FOREACH t IN ARRAY ARRAY['public.schedules'::regclass, 'public.occurrences'::regclass,
                             'public.attempts'::regclass] LOOP
        IF has_table_privilege('ledger_app', t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, MAINTAIN')
           OR has_any_column_privilege('ledger_app', t, 'REFERENCES') THEN
            RAISE EXCEPTION 'Excessive table privileges on %', t;
        END IF;
        FOR col IN SELECT attname FROM pg_attribute
                   WHERE attrelid = t AND attnum > 0 AND NOT attisdropped LOOP
            IF NOT has_column_privilege('ledger_app', t, col, 'SELECT')
               OR has_column_privilege('ledger_app', t, col, 'INSERT') <>
                 (col NOT IN ('id','status','attemptCount','transactionId','createdAt')
                  OR (col = 'id' AND t = 'public.occurrences'::regclass))
               OR has_column_privilege('ledger_app', t, col, 'UPDATE') <>
                 (col IN ('status','nextDueAt','attemptCount','nextAttemptAt','transactionId')) THEN
                RAISE EXCEPTION 'Unexpected column privileges on %.%', t, col;
            END IF;
        END LOOP;
    END LOOP;
END $$;
COMMIT;
