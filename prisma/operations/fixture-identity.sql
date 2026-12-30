-- Installed by fixture_admin only on newly created, independently pinned databases.
BEGIN;
CREATE SCHEMA fixture_guard AUTHORIZATION fixture_admin;
REVOKE ALL ON SCHEMA fixture_guard FROM PUBLIC;
CREATE FUNCTION fixture_guard.cluster_identity()
RETURNS TABLE(system_id text, data_dir text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
    SELECT system_identifier::text, current_setting('data_directory')
    FROM pg_catalog.pg_control_system()
    WHERE current_setting('server_version_num')::int BETWEEN 190000 AND 199999
$$;
REVOKE ALL ON FUNCTION fixture_guard.cluster_identity() FROM PUBLIC;
GRANT USAGE ON SCHEMA fixture_guard TO ledger_migrator, ledger_test_user;
GRANT EXECUTE ON FUNCTION fixture_guard.cluster_identity() TO ledger_migrator, ledger_test_user;
COMMIT;
