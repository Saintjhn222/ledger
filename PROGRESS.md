# Project Progress

## Current stage

**Project 3 Stage 5 reviewed, awaiting owner acceptance.** The owner accepted Stage 3 and authorized its checkpoint, isolated live verification, the Postman update and security audit. Stage 5 corrections 0/3. Stage 6 commit and push await approval.

- Applied the scheduler migration as ledger_migrator to pinned ledger_test OID 16780. Four migration checksums matched. All seven ledger triggers remained enabled with an unchanged digest. Mirrored runtime column grants and verified INSERT and UPDATE RETURNING in rolled-back probes.
- The coordinator ran independent QA's tests. Project 1 passed database integrity 10/10, authenticated ledger 13/13 and history protection 7/7. Project 2 passed 11/11. Counts include Node parent tests. Six offline suites passed 84/84.
- Project 3 passed 8/8, bringing live results to 49/49. Ran `node test/scheduler-live.mjs` with STAGE5_QA_RUN=approved and SCHEDULER_QA_REAL_DELAYS=1 on idle ledger_test. Competing workers posted once. A child crashed before commit, a replacement reclaimed after 30 seconds and a post-commit restart did not duplicate payment. Injected PostgreSQL serialization failures exercised real 5, 30 and 120 second waits and separate attempt logs. Ownership changes, insufficient funds, lifecycle races, denied attempt updates and exact reconciliation passed. Synthetic fixtures remain on ledger_test. Independent security review approved Stage 5.
- The temporary Node harness ran all 58 Postman requests against the test launcher with synthetic data, including an injected transient failure and retry inspection. The environment template was unchanged. Native Postman and archive restoration were not run.

### Project 3 Stage 3 (accepted)

Committed as `57bcc7c` on `feat/project-3-scheduler` under the Stage 5 authorization.

- Added authenticated schedule routes, the manual key guard, UTC client sessions and a separate worker. Generated the local Prisma client. Offline SQL inspection found no grant mismatch, including RETURNING and the corrected occurrence update.
- S3-01 resolved in correction 1/3. After rollback, failure logging checks claim identity, attempt number and absence of a receipt separately from execution eligibility. It preserves later pause, cancellation or schedule advancement. Independent security re-review approved the correction.
- QA passed nine worker checks and 58 existing guard checks. The coordinator reran all six offline suites together. All 84 passed (15 new and 69 existing), zero skipped. Live checks were deferred to Stage 5.

### Project 3 Stage 2 (accepted)

Committed as `641511a` on `feat/project-3-scheduler` from `898ae0f`. Corrections 0/3.

- Prisma validation and independent offline QA passed. Applied `20270101000000_add_payment_scheduler` as ledger_migrator to pinned ledger_dev. All four migration checksums matched. All seven enabled ledger triggers and their functions retained the same definitions.
- Verified effective column grants from `prisma/operations/scheduler-runtime-grants.sql` and five zero-row RETURNING probes as ledger_app. Security Reviewer approved this scope. No ledger_test access.

### Project 2 checkpoint

**Project 2 Stage 5 accepted.** The owner's Stage 6 request authorized the Stage 5 checkpoint and push of `feat/project-2-auth` to origin. The owner will prepare the master document separately. Stage 5 corrections 1/3.

- The coordinator ran the Database Engineer's guarded scripts against PostgreSQL 19 on ::1 port 5432, ledger_test OID 16780. ledger_migrator deployed migration three. All three file hashes matched history. Seven enabled triggers retained the same definition digest. Five call reject_ledger_mutation(). The ledger_app runtime passed rolled-back insertion, duplicate, session and ownership probes. Development data was unchanged.
- S5-01 (medium, resolved). Two live runs returned 204 on expired logout and wrote revokedAt. The developer switched session creation and conditional logout to PostgreSQL time. Retesting proved expired sessions return 401 with no revocation and concurrent logout returns one 204 and one 401.
- The coordinator executed QA's final live tests. Vitest database integrity 10/10, authenticated Stage 2 13/13, protected history 7/7 and Stage 5 11/11 including Node parent tests. AC-01 through AC-16 passed, including rollback, duplicate registration, competing transfers, pre-replay authorization and exact reconciliation. Offline HTTP 11/11 and QA fixture/migration guards 58/58 passed. Synthetic records remain in ledger_test.
- To repeat live checks, run the Vitest database integrity file first. With STAGE5_QA_RUN=approved run test/stage2.mjs, test/ledger-history.phase-b.mjs and test/stage5-live.mjs sequentially using Node. The isolated fixture archive path now excludes all six application tables. No archive was restored.
- With the same flag, node scripts/stage5-postman.mjs starts the test listener on 127.0.0.1 port 3001. Import both postman/ JSON files, set legacyAccountId from the listener output and run in order with a fresh cookie jar and rate limits. A temporary Node harness exercised all 41 requests and assertions. Native Postman and TLS negotiation were not exercised. Secure cookie issuance was checked in HTTPS configuration.
- Independent Security Reviewer approved Stage 5 with no outstanding corrections.

### Project 2 Stage 4 (accepted)

The owner accepted Stage 4 and authorized checkpoint `fa952b8` on `feat/project-2-auth`. Stage 4 corrections 0/3.

- Protected all four ledger routes. Both POSTs use the request guard. Ownership creation shares the opening transaction. Sender and destination authorization precedes replay, including race recovery.
- The developer inspected nine Prisma statements offline. All matched existing grants. All three migration files matched the checkpoint checkout byte for byte. No database, permission or trigger changes.
- The coordinator ran QA's HTTP tests with `node --test test/auth.mjs test/ledger-auth.mjs` (11 passed, simulated persistence). QA ran 27 fixture and 31 migration guard checks (58 passed). AC-08 through AC-11 passed offline. Security Reviewer approved within scope.
- At the Stage 4 checkpoint, authenticated `test/stage2.mjs` had passed syntax validation only. Live permissions, locking, rollback and full regressions were deferred to Stage 5.

### Project 2 Stage 3 (accepted)

Committed as `a3f0f0f` on `feat/project-2-auth`. Stage 3 corrections 0/3.

- Database Engineer applied `prisma/operations/auth-runtime-grants.sql` to verified `ledger_dev`. Effective column permissions matched the script. All three migration checksums and seven enabled ledger triggers were preserved. No test database setup.
- Installed argon2 0.45.3, cookie-parser 1.4.7 and express-rate-limit 8.7.6. Regenerated the local Prisma client.
- Added POST /register, /login, /logout and GET /me. The developer captured six parameterized SQL statements with a mock Prisma adapter. Explicit queries avoid implicit createdAt writes and sessions.id reads outside the grants.
- Independent QA and coordinator each ran `node test/auth.mjs` with 5 passed, 0 failed and 0 skipped. AC-01 through AC-07, AC-12, AC-13 and customer-only validation used HTTP, real Argon2id and simulated persistence. Security Reviewer approved within scope. Live PostgreSQL endpoint execution and HTTPS cookie behavior remain unverified.

### Project 2 Stage 2 (accepted)

Created `feat/project-2-auth` from `4438043` and committed Stage 2 as `93d355b`. Correction count 0/3.

- Prisma validation and deployment to isolated `ledger_dev` passed for `20261231190000_add_user_sessions_and_account_ownership`. SHA-256 `400bfbd58662fe1ff12b3bd279857708832c7707dd11dda7015776bcfee53c25`. Test database unchanged.
- Independent QA checked the files and reconciled deployment evidence. Security review passed AC-14 and AC-15 preservation. Both historical files match the checkpoint checkout, including required initial CRLF. All three recorded hashes match. Seven new indexes and three restrictive foreign keys verified. All seven ledger triggers stayed enabled with unchanged trigger and function definitions. No behavioral mutation tests or ledger regression suite run.

**Historical Project 1 checkpoint.** On 2026-12-31 the Project Owner accepted the reviewed local simulated-money application with its documented limitations and authorized a local Stage 2 checkpoint. Final correction count 1/3.

### Previous milestone

**Stage 1 database foundation — complete.** The owner accepted Phases A, B and C and authorized release of the operational writer pause. The coordinator released it without changing database controls. On 2026-12-30 the Project Owner approved Stage 1 completion and temporarily accepted the six findings for trusted, local, simulated-money use only (Vitest UI, @vitest/mocker, Prisma, @prisma/config, effect and mysql2). Avoid Vitest UI, defer Prisma 8 and handle Vitest remediation in a separate future maintenance task.

## Historical evidence in execution order

Earlier findings describe conditions at the time of each check. Later remediation entries supersede the original blockers.

- Reviewed the existing project documentation, project instructions, and configured agent roles before planning.
- Lead Engineer proposed a local Node.js/Express ledger using PostgreSQL, then the Project Owner approved the architecture with Prisma as the primary database interaction layer.
- Database Engineer proposed the schema and integrity/transaction approach; the Project Owner approved that database design, including display names, PostgreSQL `BIGINT` / Prisma `BigInt`, and lifetime retention of idempotency keys.
- Documentation Engineer recorded the approved architecture and database design in PROJECT.md and DECISIONS.md, and updated this progress record.
- Stage 1 preparation installed the approved Node.js dependencies and created the initial Prisma/PostgreSQL foundation files. Prisma 7.10.1 validated the schema.
- PostgreSQL 19 was confirmed locally through the `postgresql-x64-19` Windows service and a local IPv6 loopback connection (`::1/128`, port 5432). The local data directory is `C:/Program Files/PostgreSQL/19/data`.
- The isolated `ledger_dev` and `ledger_test` databases were created, because neither existed. Both are reachable through their separate configured URLs, and their database OIDs are distinct.
- Prisma 7.10.1 schema validation passed. Read-only migration status initially showed the prepared migration unapplied in both databases; the migration was later applied under explicit Project Owner approval.
- Project Owner approved the initial migration for `ledger_dev` and `ledger_test`.
- The initial migration was successfully applied to `ledger_dev`; Prisma migration status reported the database up to date.
- The same initial migration was successfully applied to `ledger_test`; Prisma migration status reported the database up to date.
- Prisma 7.10.1 Client generation completed successfully.
- Both databases contain `accounts`, `ledger_transactions`, `ledger_entries`, the expected foreign keys, indexes, checks and `ledger_entries_balance_trigger`.
- Both databases have separate PostgreSQL database OIDs and remain connected through the local IPv6 loopback address.
- The initial live-to-schema review identified naming and referential-action discrepancies. Project Owner-approved corrections added explicit `map` attributes and `onDelete: Restrict`; no migration or database-object change was made.
- A dedicated `ledger_shadow` database was created and verified as distinct from `ledger_dev` and `ledger_test`.
- `SHADOW_DATABASE_URL` was configured in the ignored local `.env`; credentials are not recorded.
- `prisma validate` passed and Prisma Client 7.10.1 was regenerated.
- Migration status remains up to date for `ledger_dev` and `ledger_test`.
- The resolved sender and receiver delete-action discrepancy is documented; Prisma now preserves relationship optionality and all existing explicit PostgreSQL name mappings.
- Live PostgreSQL catalog verification confirms both sender and receiver foreign keys use `ON UPDATE CASCADE ON DELETE RESTRICT` in `ledger_dev` and `ledger_test`.
- Prisma 7.10.1 schema validation passed and Prisma Client regenerated successfully.
- Live schema-to-database drift is zero for both `ledger_dev` and `ledger_test`.
- Migration-history comparison using the isolated `ledger_shadow` database reports no difference.
- Prisma migration status reports no pending migrations for `ledger_dev` and `ledger_test`.
- Existing migration SQL remained unchanged; no migration or database-object alteration was performed.
- Catalog verification confirmed `ledger_dev` and `ledger_test` retain both foreign keys with `ON UPDATE CASCADE ON DELETE RESTRICT` and preserve the ledger balance trigger.
- Independent Stage 1 QA created a reusable Vitest/PostgreSQL suite at `test/database-integrity.test.mjs`.
- The suite executed 10 database-level tests: 10 passed and 0 failed.
- Tests verified migration presence, tables, foreign keys, indexes, trigger presence, valid accounts, invalid foreign keys, duplicate idempotency keys, amount checks, null restrictions, balanced and unbalanced ledger entries, rollback behavior and sender/receiver RESTRICT deletion.
- Cleanup verification found zero QA accounts, ledger transactions or ledger entries in `ledger_test`, `ledger_dev` and `ledger_shadow`.
- Active test identity was confirmed as `ledger_test` database OID `16780` over local loopback.
- An independent security review returned CONDITIONAL PASS: the database controls passed available checks, with role separation, listener configuration, dependency remediation and Git-history verification outstanding.
- Initial role verification found the administrative superuser active and owning all three databases, with CREATEDB and CREATEROLE privileges. This prompted the role separation recorded below.
- Live network verification confirmed PostgreSQL listens on IPv4 `0.0.0.0:5432` and IPv6 `[::]:5432`; host authentication is loopback-only with SCRAM-SHA-256.
- The earlier npm audit found 6 full-tree findings (1 critical, 4 high, 1 moderate) and 4 production-only high findings. Affected Prisma runtime dependencies included `effect` 3.20.0 and `mysql2` 3.24.4.
- At that time the direct test-tool candidate was Vitest 4.1.12. npm proposed Prisma 8.0.1 and identified no compatible newer 7.x patch. Reassess compatibility before requesting approval.
- Git index and redacted history checks found no tracked `.env`, private key, credential or token file; `.env.example` contains placeholders only. Remote Git history is outside the verified local scope.
- Project Owner approved least-privilege role separation and loopback-only listener remediation.
- `ledger_app`, `ledger_test_user` and `ledger_migrator` were created without superuser, `CREATEDB` or `CREATEROLE` privileges.
- Database ownership and application/test/migrator grants were applied only to the three local ledger databases.
- Cross-database connection checks passed: `ledger_app` could not connect to test/shadow, and `ledger_test_user` could not connect to dev/shadow.
- App/test isolated DML rollback checks passed.
- Migrator migration status passed for `ledger_dev` and `ledger_test`; Prisma validation passed.
- PostgreSQL loopback-only restart was attempted but Windows denied binding to `127.0.0.1` and `::1`. The original `listen_addresses = '*'` configuration was restored and the service restarted successfully.
- HBA remains loopback-only for host connections.
- Migration-history validation now passes with no differences after shadow ownership correction.
- Shadow ledger tables, enum types and `check_ledger_transaction` are owned by `ledger_migrator`.
- `ledger_dev` and `ledger_test` migration status is up to date.
- Loopback-only listeners are active on `127.0.0.1:5432` and `::1:5432`.
- Role isolation is verified and the 10-test database QA suite passes after remediation.
- Administrator intervention completed loopback-only listeners and PostgreSQL service restoration.
- Independent post-remediation QA rerun passed all 10 database tests.
- Independent verification confirmed cross-database connections are denied for `ledger_app` and `ledger_test_user`.
- Independent cleanup verification found zero QA records in `ledger_dev`, `ledger_test` or `ledger_shadow`.
- No migration, dependency, reset or destructive operation was performed during this continuation.

These results cover database foundation work. At that checkpoint no application behavior had been implemented.

## Codex workflow migration on 2026-12-30

- The owner approved the workflow migration. Reconciled the shared records, updated AGENTS.md and added six project profiles under .codex/agents plus .codex/config.toml. Copilot files remain in place.
- Python tomllib parsed all seven TOML files. Codex CLI 0.180.0-alpha.5.1 debug prompt-input loaded the coordinator instructions and listed all six role names and descriptions in the spawn tool in a temporary trusted validation environment. The initial isolated environment without trust did not list those roles.
- Historical migration check only. No live handoff or permission enforcement test was run at that point. Specialists inherit parent permissions. Role limits and owner confirmations depend on instructions. Use a manual prompt if the current session cannot select the named agent. No database, dependency or Stage 2 work was performed.

## Automatic handoffs on 2026-12-30

- Owner authorized automatic routing within approved tasks. Updated AGENTS.md and six Codex profiles. All seven TOML files parsed. No project workflow skills were present.
- The parent launched database-engineer (/root/db_check) and qa-engineer (/root/qa_check). Both used Select-String and returned read-only findings covering migration approval, independent review order and the shared three-round limit. No live correction cycle or permission enforcement test ran. No database access or application changes.

## Review status
- Stage 1: database role, listener and migration remediations are verified; prior QA passed within its scope. The initial review required changes. The owner approved the design on 2026-12-30. The owner accepted Phase A and approved Phase B on 2026-12-30. The owner subsequently accepted Phases B and C. See the closeout assessment below.

## Future maintenance

1. Revisit the accepted risks before expanding access.
2. Obtain separate approval before changing dependencies or pushing.

Engineering agents distribute routine documentation within their existing tasks where authorised. The Documentation Engineer periodically audits and consolidates the records.

## Blockers and unverified items

- The repository now contains the Prisma foundation, migration SQL and reusable database QA tests.
- The initial migration was verified on both local databases. Ledger protections passed Phase B on ledger_test and Phase C on ledger_dev.
- See Stage 2 evidence below for application verification.
- The four Stage 2 endpoints are documented in PROJECT.md.
- `DATABASE_URL`, `TEST_DATABASE_URL` and `SHADOW_DATABASE_URL` are configured in ignored local environment variables. Credential values are not recorded.
- The closeout assessment below covers the latest audit evidence and the advertised remote history. Dependency remediation remains unapproved.
- The five approved name mappings remain applied.
- Sender and receiver relations now explicitly use `onDelete: Restrict`.
- Prisma live drift and migration-history comparisons report no differences.
- The initial Prisma mapping alignment required no database changes. The subsequent integrity migration was applied in Phases B and C.

## Stage 1 security findings and approved design

The 2026-12-30 independent static review (Security Reviewer session 13-57-10) required changes. It supersedes the earlier conditional pass. The original report and Database Engineer proposal (session 14-00-23) were recovered from ledger session records. This resolves the earlier documentation gap. All four findings were open at that review. Subsequent Phase B and C reviews supersede this status.

| Finding | Original evidence and risk | Reconciliation and approved correction |
| --- | --- | --- |
| F1 High | Initial migration lines 104–131 and 196–200 schedule validation only on entry changes. Transactions without entries escape validation. Changes to amounts, participants or account kinds can invalidate history. | Existing balance tests miss these cases. Check both transaction and entry inserts at commit for exactly two balanced entries matching the amount, accounts and roles. Protect transaction details and account IDs and kinds. |
| F2 High | Initial migration lines 104–108 and 196–200 check only the destination when an entry moves. The original transaction can become incomplete. | Prior tests did not cover reassignment. Make entries append-only and test attempted moves between transactions. |
| F3 High, permission-dependent | Initial migration lines 84 and 110–116 and prisma/schema.prisma line 66 allow transaction deletion to cascade to entries. A missing parent skips validation. Deletion or key changes could release a lifetime idempotency key. | Existing deletion restrictions cover sender and receiver accounts. Role isolation leaves effective table privileges unverified. Restrict the entry-to-transaction foreign key, preserve posted transactions and keys, and verify and deny runtime UPDATE, DELETE and TRUNCATE on both ledger tables. |
| S1 Medium | package.json lines 7–10 and prisma.config.ts lines 9–12 use the generic migration URL without selecting the dedicated test migration URL. No wrong deployment was established. | Verified QA identity does not establish migration targeting. Require explicit test configuration with no fallback. Verify the local server, database identity and migrator role before passing the same settings to Prisma. Stop on mismatch. |

The recorded 10/10 QA results, loopback listeners, cross-database isolation, shadow ownership and zero drift remain valid within their scope. No checks were rerun. Future independent QA should cover the four findings, actual successful commits and failed-commit rollback (Q1), followed by security re-review. Committed test data requires an approved isolated lifecycle.

## Stage 1 implementation and migration plan — Phase A accepted

The Lead Engineer and Database Engineer supplied the sequence below on 2026-12-30. The owner subsequently approved Phase A for F1, F2, F3 and S1. Phases B and C each require separate approval. The approved design is recorded in DECISIONS.md.

### A. Prepare implementation files — approved

1. Developer prepares S1 in package.json, prisma.config.ts and a local launcher if needed using existing dependencies. Fail before Prisma deployment on missing configuration, swapped URLs, development or shadow targets, wrong server, database identity or role. Pass only the verified target settings to Prisma without logging secrets.
2. Database Engineer prepares one new transactional migration under prisma/migrations/ for F1–F3 and aligns prisma/schema.prisma. Preserve the applied migration and permitted balance updates. Prepare separate grant scripts so portable schema replay does not depend on local runtime roles.
3. Independent QA prepares regression tests under test/ and checks target rejection with a simulated deploy command. Verify that invalid inputs never invoke deployment and the valid path passes the verified settings. Report simulated results separately. Review file changes and provide exact targets, proposed permissions, recovery steps and test data lifecycle for execution approval.

### B. Original rehearsal outline — superseded by the execution proposal below

- Obtain explicit authorization for database access, test setup, migration execution, grant changes and any disposable fixture cleanup. Use ledger_test for rehearsal, ledger_shadow only for approved history comparison, and an approved isolated disposable fixture for successful commits that cannot be deleted through runtime roles.
- Database Engineer verifies target identity, migration history, recovery readiness, ownership and effective permissions including inherited and PUBLIC grants. Scan existing transactions for entry counts, amounts, participants and account roles. Stop on discrepancies without rewriting history.
- Pause writes, recheck data under lock and install the new controls in one transaction. Apply approved grants before reopening writes. Verify migration status, shadow replay, zero drift, triggers, foreign keys and actual runtime restrictions including TRUNCATE by privilege inspection.
- QA reruns the existing suite and exercises valid commits, failed commits with no partial records, missing or incorrect entries, edits, reassignment, deletion, key retention and migration targeting. Check trigger enforcement independently of role denial. Record retained fixture data and cleanup evidence. After QA passes, Security Reviewer independently reviews implementation and evidence.

### C. Development rollout — subsequently approved

After successful rehearsal and review, repeat identity checks, preflight and controlled installation on ledger_dev. Verify migration history, drift, controls, privileges and preservation of records. Route failures to the responsible implementer, then independent QA and security re-review. Lead Engineer consolidates evidence for owner acceptance. Use the current shared count recorded below. Stop before a fourth round.

At either deployment, roll back a failed installation transaction. After a committed change or uncertain outcome, keep writes paused, inspect actual migration state and seek approval for a corrective forward migration. No resets or edits to applied history.

### Phase A evidence — 2026-12-30

- Database Engineer prepared prisma/migrations/20261230160000_protect_ledger_history/migration.sql and aligned prisma/schema.prisma. The initial migration remains unchanged. The new migration is unapplied, so earlier zero-drift and 10/10 results are historical.
- prisma/operations/ledger-preflight.sql reports target, history, effective permissions and inconsistent transactions. ledger-runtime-grants.sql requires independently verified ledger.expected_database and ledger.expected_oid settings. It proposes SELECT and INSERT only on both ledger tables for ledger_test_user in ledger_test. The ledger_app path in ledger_dev is reserved for Phase C. Unexpected ownership or membership stops the script.
- Developer routed the test migration command through scripts/migrate-test.mjs. The dedicated URL must select ledger_migrator on local port 5432 and ledger_test OID 16780. The launcher normalizes localhost to IPv4 and accepts explicit IPv6 loopback. A changed OID requires independent verification before revising the guard.
- Independent QA ran node --test --test-reporter=dot test/migrate-test.offline.mjs. All 31 simulated checks passed, covering rejection before deployment, identity, error handling and verified URL forwarding. Both database client and deploy process were mocked.
- node --check test/ledger-history.phase-b.mjs passed syntax checking only. This opt-in suite requires a separately provisioned disposable local instance in an isolated environment on port 5432, with its own approved ledger_test OID other than 16780. Verify that identity independently before provisioning. Keep the ordinary S1 guard unchanged. Retain synthetic commits until separately authorized disposal.
- Independent Security Reviewer found no blocking issues in the supplied source and offline QA evidence. No corrections requested (0/3). F1, F2, F3 and S1 remain open pending live PostgreSQL, Prisma, grants, commit and rollback evidence and subsequent independent review.

## Phase B execution plan — approved

On 2026-12-30 the owner accepted Phase A and authorized Phase B planning only. The Lead Engineer, Database Engineer and QA Engineer provided the sequencing and test requirements. Local PostgreSQL 19 tools were found on PATH. No server availability, identity, permissions or recovery state were checked. The owner subsequently approved Phase B execution in full within these safeguards, explicitly preserving ledger_dev and the existing ledger_shadow. At that point Phase C, upgrades, commits and Stage 2 were unapproved.

1. **Fixture preparation.** Use existing tools only. QA adjusts test/ledger-history.phase-b.mjs for a fixed fixture endpoint at 127.0.0.1:55432. Database Engineer prepares separate fixture provisioning and equivalent grant checks. Preserve the ordinary S1 launcher and 5432 grant guard. Prove rejection of wrong ports, identities and roles offline before live work. Independently review these changes after offline QA passes.
2. **Temporary cluster.** Verify port availability and a new private, untracked data directory outside the project. Initialize a loopback-only PostgreSQL 19 instance with private temporary credentials, SCRAM and no shared service changes. Create fixture-only ledger_migrator and ledger_test_user roles without elevated privileges, an empty ledger_test and a disposable ledger_shadow. Record cluster system identifier, data directory and database OIDs independently at creation. Pin and compare them with endpoint, name and login before each operation. Reject test OID 16780 and any mismatch. Use the temporary administrator only for bootstrap and identity checks.
3. **Rehearse first.** Deploy both migrations to the verified fixture as its migrator. Apply equivalent runtime restrictions using the separate fixture path, with required account access. Permit Prisma history replay and reset only on the new temporary shadow. Verify schema alignment, migration history, guards and effective grants. Independent QA runs the opt-in fixture suite for real commits, failed commits with no partial rows, immutability, idempotency and role denial. Check TRUNCATE by privilege inspection. Require passing results before changing existing test data structures.
4. **Existing test database only.** Verify local port 5432, ledger_test OID 16780, ledger_migrator, ownership, effective privileges, initial migration checksum and only the expected pending migration. Confirm ledger_test_user can read migration history and perform existing account tests. Pause test writers, take a private local backup, verify archive readability and recovery arrangements, run ledger-preflight.sql and stop on inconsistencies. Through the unchanged S1 launcher deploy only 20261230160000_protect_ledger_history. Apply ledger-runtime-grants.sql with the independently verified database and OID settings. Restrict ledger_test_user to SELECT and INSERT on ledger_transactions and ledger_entries. No other shared permission changes.
5. **Verification and handoff.** Check migration status, zero schema drift, FK, triggers, effective grants and preservation of existing records. QA reruns the 31 offline checks and the existing 10 database tests against their intended targets, verifies cleanup and records actual results. Give redacted evidence to independent security review after tests pass. Lead Engineer consolidates for owner review. Retain the protected test backup for recovery. After review, stop and remove only the verified temporary cluster, its synthetic data and fixture secrets. Confirm disposal and preserve redacted evidence.
6. **Stop conditions.** On unexpected identity, missing prerequisites, failed tests or uncertain state, stop dependent work. Roll back uncommitted installations. Keep affected writes paused after committed or uncertain failures. Preserve evidence and seek approval before restoration or corrective database work. In-scope file corrections follow independent retest and review with the shared three-round limit. No existing database reset, shared shadow use, development changes, dependency changes, commit, Phase C or Stage 2.

### Phase B execution evidence

- Prepared scripts/fixture-db.mjs, scripts/fixture-identity.mjs, prisma/operations/fixture-identity.sql, prisma/operations/fixture-grants.sql, test/fixture-guard.mjs and test/fixture-guard.offline.mjs. Updated test/ledger-history.phase-b.mjs for 55432. This replaces the earlier fixture port assumption. The shared S1 guard remains unchanged.
- Independent QA passed **57/57 offline checks** across two suites (31/31 S1 launcher and 26/26 simulated fixture checks). The launcher and fixture suite passed syntax checks. Independent pre-live security review found no blocking defects. Provisioning and SQL received static review at this gate. Correction rounds 0/3.

- Parent relayed Database Engineer commands after interrupting the stalled child request and checking that no fixture existed. Initialized and started private PG19 instance under Windows Temp, ledger-qa-e4c72d23828b44139af31627913d41ea, system ID 7725068254292059584. On port 55432 bootstrap stopped at identity verification before role creation. PostgreSQL rendered the loopback inet address as 127.0.0.1/32.
- Correction 1/3 changed address projection in fixture and S1 queries to pg_catalog.host(inet_server_addr()). Exact role, address, port and OID checks remain intact.

- Round 1 independent review passed after 8/8 focused offline regressions. The parent ran the Database Engineer and QA commands via visible sandbox requests. Temporary test OID 16392 and temporary shadow OID 16393 were pinned to the new system on 55432. Both migrations, fixture grants, status, shadow replay and drift checks passed. Seven triggers enabled, two deferred, restrictive foreign keys, ledger read/insert only and zero inconsistent transactions verified.
- Live disposable QA passed 7/7 with no skips. The parent test verified real commits, immutable history, retained keys and permission denial. Six invalid commit cases left no partial records. QA confirmed the rehearsal gate.

- Existing ledger_test preflight via scripts/ledger-test-preflight.mjs verified both roles, OID 16780, initial checksum, no other clients, zero records and no inconsistencies. F3 was permission-relevant because the runtime role had UPDATE and DELETE on both ledger tables. Retained a user-only recovery archive at %LOCALAPPDATA%\ledger-test-backup-4a06c4aa76214ea79b7f87b36c50c374\ledger_test.dump (26633 bytes, SHA256 937586F28CB33FBD0AB82AE585C5F41FF8437EB134B28C0D9E9D2AD9A8DBF760). Verified table inventory and archive decoding, no restore performed.
- S1 deployed the single pending migration to ledger_test via scripts/migrate-test.mjs. Both migration checksums and completion states verified. Applied ledger-runtime-grants.sql only for ledger_test_user on both ledger tables. Verified SELECT/INSERT, no UPDATE, DELETE, TRUNCATE or TRIGGER, restrictive FK, seven enabled triggers including two initially deferred, zero inconsistent records. Prisma status and schema diff exited 0 with shared shadow disabled.
- The parent ran the independent QA suite through the visible sandbox approval. Vitest passed 10/10 on ledger_test with strengthened role and endpoint checks. Post-test counts remained zero for all three tables. QA confirmed the combined results.

- Independent Security Reviewer verified F1, F2, F3 and S1 for Phase B only. No blocking issues remained. The Database Engineer's teardown command verified live pins, process, path and clean shutdown. Confirmed the temporary cluster, synthetic records and credentials removed and port 55432 free. The protected backup remains outside the fixture. No operations targeted ledger_dev or the existing ledger_shadow.

### Phase B reconciliation and acceptance

The Project Owner explicitly accepted Phase B on 2026-12-30. Final correction count 1/3. QA reconciled the historical results against the records and test definitions. The 57 checks preceded correction 1. The 8/8 focused offline regressions followed it and do not establish a full rerun of all 57. The 7/7 live fixture cases comprised one parent and six rollback subtests. The 10/10 existing ledger_test tests were a separate run. The later closeout rerun covered all 58 current offline checks.

Git inventory at planning time showed 37 paths (14 modified, 23 untracked). 18 cover database configuration, schema, migration, operations, scripts and tests, 3 are project records, 14 cover instructions and agent configuration, and 2 are archives (.codex.zip and .github/agents.zip). This includes earlier setup and workflow work. Archive contents and provenance are unverified. No staging or commit approved.

On 2026-12-30 the coordinator verified ledger_test live via a read-only connection as ledger_migrator on 127.0.0.1 port 5432, OID 16780. Exactly two completed, non-rolled-back history rows matched the SHA-256 checksums of 20261229210000_initial_ledger and 20261230160000_protect_ledger_history. Neither local migration is pending. Effective ledger_test_user privileges on public.ledger_entries and public.ledger_transactions were SELECT and INSERT only, with no column UPDATE or REFERENCES. This direct catalog check did not repeat Prisma drift testing.

## Phase C execution plan — approved

On 2026-12-30 the owner explicitly approved the documented Phase C setup, backup, restore rehearsal, deployment, permissions, independent QA and review, and verified temporary cleanup. Retain the private backup outside Git and document the writer pause. Keep Ask for approval enabled. Phase C correction count 2/3 (membership parsing and Prisma configuration). No reset, real recovery, shared shadow use, changes to ledger_test, dependency changes, commits or Stage 2.

1. **Establish the baseline.** Database Engineer verifies the development inventory independently of the connection string, including loopback port 5432, cluster identity, ledger_dev OID distinct from test and shadow, ownership, ledger_migrator and ledger_app. Stop on missing pins. Pause writers, check sessions and prepared transactions, run prisma/operations/ledger-preflight.sql and confirm only the initial migration completed with matching checksum and only 20261230160000_protect_ledger_history pending. Compare schema with the initial migration. Record private deterministic row digests, counts, exact balances, sequence state where applicable, owners, grants and migration history. Require zero inconsistencies. Keep writes paused through review.
2. **Back up and restore.** Check space and compatible tools. Make a user-private custom pg_dump of ledger_dev outside Git and the rehearsal directory. Record SHA-256, archive inventory, database settings and required role attributes and memberships without passwords. Create a fresh loopback-only cluster with a private directory, unused port, unique credentials and no shared connections. Pin system ID, path, process, port and new database OID. Recreate equivalent local roles and database settings in an empty database. Restore the exact archive with pg_restore, error exit and a single transaction, preserving owners and ACLs. Verify the checksum again. QA compares the entire baseline including access through the local runtime role. Any mismatch blocks deployment. Archive decoding alone does not pass.
3. **Rehearse on the restored copy.** Use isolated process settings and verified migration files. Run Prisma migrate deploy for the sole pending migration. The S1 launcher targets test only and the shared grants script requires port 5432. Leave both unchanged. On the alternate port use separately reviewed, fixture-only SQL pinned to that cluster and database to reproduce the ledger_app grant changes. Stop if safe tooling is unavailable. QA checks the criteria below and exercises valid commits, invalid commit rollback, immutability and denied operations only on the copy. Keep synthetic writes separate from baseline comparisons. Review rehearsal evidence before touching development.
4. **Deploy to development.** Reconfirm pins, writer pause, unchanged baseline, archive hash, file checksums and pending list. Use Prisma migrate deploy with only the verified development migrator connection and shared shadow disabled. Stop on error. Verify migration completion before applying prisma/operations/ledger-runtime-grants.sql with independently pinned ledger.expected_database and ledger.expected_oid, error stop enabled. Limit changes to ledger_app on ledger_transactions and ledger_entries. Migration and grants commit separately.
5. **Verify and hand off.** Independent QA uses read-only checks on development. Require both migration checksums complete, no pending migration or schema drift, restrictive entry foreign key, seven enabled triggers including two initially deferred, SELECT and INSERT only on both ledger tables, no elevated or inherited bypass, unchanged account access, unchanged business data and zero inconsistencies. Compare against the reviewed schema without shared shadow. Record actual results per target. After QA passes, independent Security Reviewer reviews evidence, then Lead Engineer consolidates for owner acceptance. Retain the protected archive. After review, verify pins and clean shutdown before removing only explicitly approved temporary resources and secrets. Confirm disposal and port release. Resume writers only after successful checks and owner release.

### Recovery for ledger_dev

- On failure stop dependent operations, preserve redacted diagnostics and verify actual commit state, including Prisma history. Roll back open transactions only. Before any development change, or after a verified rollback, confirm full baseline parity before releasing writers. Preserve failed rehearsal evidence securely.
- If migration committed but grants failed, or state is partial or uncertain, keep writers paused. Preserve the affected database. Do not retry blindly, edit migration history, reset or overwrite. Present the exact difference and request separate approval for a targeted repair or restoration.
- For approved recovery, recheck the archive hash and restore into a fresh replacement with equivalent roles and settings. Repeat baseline verification and QA. If later writes occurred, reconcile them before cutover or stay paused. Obtain explicit cutover approval, isolate old connections, retain the original offline for investigation, verify the new OID, application connectivity and access, and repeat integrity checks before reopening. If verification fails, keep both copies isolated and escalate. A restored baseline still needs a newly authorized rollout.
- Route in-scope defects back to the implementer, then independent retest and review. Track one shared correction count and stop before round four or any unapproved operation.

### Phase C execution evidence

- The coordinator verified PostgreSQL 19 service and loopback listeners on port 5432 against the postmaster PID and local control file. Both development logins independently returned the same system ID 7723573707994057444 and ledger_dev OID 16779. Catalog metadata distinguished test and shadow without connections to either.
- Step 2 uses an operational pause. No application writer or job is implemented. The coordinator suspended project writes except the approved rollout. Two read-only inventory checks found zero other development sessions and zero prepared transactions. This does not lock out external writers. Recheck activity and baseline before deployment. Two separate user-only LocalAppData directories were provisioned for backup and rehearsal.

### Backup and restoration

- Preflight initially stopped before backup because the driver returned the empty PostgreSQL name array as text. The Database Engineer corrected parsing and the rerun passed. The baseline was stable before and after backup with one completed initial migration, zero business rows, no other sessions, prepared transactions or inconsistencies.
- Retained archive at %LOCALAPPDATA%\ledger-dev-backup-8b6ce3ee9f0247a3a5d56b71e9b12432\ledger_dev.dump (26,596 bytes, SHA-256 6604d452adf24937e4c9995cb96c1e0e2a6cb64a6c6ae54fe2ef6a4f6134f9cc). Independent QA baseline passed.
- The initial startup wrapper stalled after server readiness. A separately verified resume pinned the private directory, listener 127.0.0.1 port 55433, PID 24932, system ID 7725128828420373780 and fresh catalog. The original wrapper subsequently stopped at exclusive pin creation (EEXIST). Isolated ledger_dev_restore OID 16393 received the backup in one transaction. SHA-256 reverified. QA restore parity passed including schema, settings, grants, runtime reads and data. Empty business tables limit evidence of populated-data preservation.

### Phase C rollout and review

- Full baseline parity passed. Prisma initially stopped in rehearsal because an empty shadow URL failed configuration validation. Full parity still held. The Database Engineer used an inactive loopback placeholder on port 1. Neither ledger_test nor ledger_shadow was contacted. The startup resume above was an operational continuation. The two tooling corrections passed subsequent checks.
- The coordinator relayed the Database Engineer and QA commands under sandbox approval controls. Isolated deploy, migration checksums, fixture-only grants, status and diff passed. Independent QA verified an exact 9007199254740993-unit synthetic posting, two invalid commits without partial rows, rejection of mutations and duplicate keys, and integrity on the restored copy.
- Development readiness and rollout repeated identity, quiet sessions, file, archive and baseline checks. The migration held exclusive table locks during installation. Prisma deployed only 20261230160000_protect_ledger_history. Both history checksums passed. The separate runtime grant transaction committed. Prisma status and diff exited 0 on development.
- All four independent QA gates passed (baseline, restore, rehearsal and development). Read-only development checks confirmed unchanged business rows (all three tables empty), account access and initial history, schema parity, seven enabled triggers including two initially deferred, restrictive foreign key, ledger_app SELECT and INSERT only on both ledger tables and zero inconsistencies.
- Independent security review found no blockers. C-01 records that the operational pause cannot exclude new external sessions. The owner later authorized release and the coordinator lifted the hold. The verified temporary server shut down cleanly. Disposal checks confirmed removal of the rehearsal directory including synthetic rows and temporary credentials, no listener on 55433 and matching retained archive SHA-256 after cleanup. No recovery switch, upgrade, commit, Stage 1 acceptance or Stage 2 work occurred.

- The Lead Engineer consolidated the evidence and recommended owner acceptance of Phase C.

## Stage 1 closeout assessment — 2026-12-30

- The owner accepted Phase C and authorized release. No persistent write block existed. Transaction locks ended at commit and read-only sessions ended. The coordinator released the operational hold. The verified pre-rollout backup above remains outside the repository. Its SHA-256 matched at the preceding review.
- Independent QA ran `node --test --test-reporter=spec test/migrate-test.offline.mjs` (31/31) and `node --test --test-reporter=spec test/fixture-guard.offline.mjs` (27/27). Both exited 0 with no failures, skips, cancellations or TODOs. Offline checks rose from 57/57 to 58/58 because QA added one regression check for bare PostgreSQL IP addresses without the /32 suffix. This resolves the offline rerun gap. These were static and mocked checks. No new live tests were run.
- Read-only assessment used the preceding full and production npm audits and the unchanged locked versions. Full tree had six affected package entries, including four high production entries. No install or upgrade was attempted. Compatibility remains untested.
  - Vitest 4.0.18 (critical, UI server file access/execution) and @vitest/mocker 4.0.18 (moderate, mock path and registration issues). The project uses vitest run. Keep UI/API servers off and use trusted tests. Vitest 4.1.12 with matching mocker is the proposed same-major candidate. Verify both resolutions, audit and retest before calling it fixed.
  - Prisma 7.10.1 and @prisma/config 7.10.1 carry high transitive findings. Effect 3.20.0 has a regex denial-of-service risk and mysql2 3.24.4 has a conditional MySQL injection risk. PostgreSQL is used and vulnerable input paths were not demonstrated. Exact dependency pins prevent assuming a routine lockfile refresh is sufficient. Prefer a supported compatible 7.x fix if available. Defer npm's suggested Prisma 8.0.1 major change pending isolated compatibility testing and owner approval.
  - The owner subsequently accepted temporary local risk as recorded above. The findings remain unresolved.
- Verified origin via git ls-remote. HEAD/main c6fe715 and the planning branch/pull request 1 head 183057b matched local objects in a non-shallow repository. Checked all 11 reachable commits and 28 distinct file blobs for sensitive filenames, keys, tokens and credential patterns. Compared current database credentials privately against history. Only example placeholders were identified in historical URLs. No actual secret identified. This heuristic review excludes hidden, deleted or unreachable history and cannot prove absence of all secrets.
- No temporary credential file was found in the repository inventory. The persistent .env is ignored and untracked. ZIP contents were inspected without extraction. No credential patterns flagged. No changes to Git tracking or ignore rules. The 41 paths include four Phase C files. Hold scripts/phase-c-inventory.mjs, scripts/phase-c.mjs, prisma/operations/phase-c-fixture-grants.sql and test/phase-c.mjs together for portability review because they rely on specific local identities or a disposed fixture.
- Other limitations include an empty source database, no actual recovery cutover, an operational pause that could not exclude external connections and historical Windows service-control restrictions. Application transfer logic, concurrency and API testing belong to later work. These limits do not prevent acceptance of the local database foundation.

## Stage 2 evidence — 2026-12-31

- The initial import failed under CommonJS. The Developer refreshed the ignored Prisma client using existing packages. Before endpoint work, both Developer and independent QA verified the wrapper on Node 24.22.3, all three delegates and clean disconnect with zero socket attempts.
- The Database Engineer prepared guarded commands relayed by the coordinator. Both development roles confirmed loopback, ledger_dev OID 16779 and system ID 7723573707994057444. Read-only checks confirmed empty business tables, runtime lock privileges, both migration checksums and seven enabled triggers.
- A user-private disposable PostgreSQL 19 cluster on 127.0.0.1 port 55434 used system ID 7725331307737097324 and ledger_stage2_qa OID 16387. Restore excluded business data. Migration, access, role, trigger and empty-state comparisons passed. Shared test and shadow databases were not used.
- Independent QA passed 58/58 offline checks. The coordinator ran the independent test/stage2.mjs suite using Node's test runner on the disposable cluster. All 12 scenarios plus the parent passed (13/13, zero skips). Empty-state and simultaneous bootstrap, exact large UGX, overflow, invalid input, history pagination, replay after reconnect and independent balance comparison passed. Two clients spending 7 each from 10 returned one 201 and one 409, leaving 3. Opposite-direction transfers and competing identical and conflicting keys passed. Injected failures after debit, at deferred commit and during transient retries preserved complete before/after snapshots. A deliberate cached-balance mismatch was detected and rolled back.
- After another successful read-only development preflight, scripts/bootstrap-equity.js created one reserved OPENING_EQUITY account with NULL balance. Full schema comparison, ACLs, roles and both migrations matched the baseline. Independent test/stage2-development.mjs confirmed one equity row, zero customers, transactions and entries. scripts/reconcile.js returned zero mismatches and zero invalid transactions. The actual server started at 127.0.0.1 port 3000, hid equity with HTTP 404 and was stopped.
- Correction 1/3 resolved S2-03. QA moved fixture loading inside the explicitly enabled test. Ordinary discovery now skips the opt-in suite safely and explicit runs without fixture settings fail closed. The configured live rerun passed 13/13 without skips on the existing synthetic data. Security re-review passed. S2-01 covers installation-specific pins. S2-02 covers direct writers outside advisory locking and non-idempotent account creation. The independent reviewer inspected source and execution evidence.
- The verified QA cluster shut down cleanly. The temporary directory, synthetic records and temporary credentials were removed and port 55434 released. The one-time capture in scripts/stage2-fixture.mjs requires the original empty development state. Use a separately verified fixture for future runs. Never clear development to satisfy that guard.
- The Lead Engineer recommended final acceptance for trusted local simulated use. The Project Owner accepted Stage 2 and Project 1 with the documented limitations on 2026-12-31.

## Handoff

The approved checkpoint covers the Stage 2 application, test tooling and project records. Keep the four machine-specific Phase C files outside it. Any remote publication or work on Project 2 requires separate approval.

## Evidence reviewed

- Project Owner's explicit architecture and requirements approval, followed by explicit database-design approval, both dated 2026-12-29.
- PROJECT.md, DECISIONS.md, AGENTS.md, `.github/instructions/instructions.instructions.md`, and the configured agent profiles.
- Repository inventory review for application source, tests, dependency manifests, and migration files.

The initial inventory was read-only. The subsequent migration and QA results above come from earlier engineering reports. The Codex migration did not rerun database or application tests.
