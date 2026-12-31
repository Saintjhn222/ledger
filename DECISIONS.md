# Technical Decisions

This log separates Project Owner-approved decisions from implementation status. Approval of a design is not evidence that it is implemented or independently verified.

## Approved decisions

### Project 3 scheduled payments

The owner's Stage 2 approval requires an end date for daily schedules, no next due date after cancellation or completion, a four-attempt ceiling and append-only attempt records for ledger_app. PostgreSQL supplies the scheduling clock.

The owner's Stage 3 request reserves `scheduler:<occurrenceId>` for worker transfers. A worker claims due work with SKIP LOCKED and uses nextAttemptAt as a 30-second lease. Lock the schedule, occurrence and then accounts in ID order. Recheck sender ownership and assigned customer status before replay or debit. Successful transfers and audit records commit together. After rollback, log failure separately after rechecking the occurrence and attempt number. Retry transient failures after 5, 30 and 120 seconds with four attempts maximum.

The owner's Project 3 Stage 5 request authorizes the scheduler migration on ledger_test through ledger_migrator. Verify all four migration hashes and seven enabled ledger triggers, mirror the scheduler column grants exactly and keep attempts append-only. Exclude all nine application tables' data from fixture copies.

### Project 2 authentication storage

The owner's Project 2 Stage 2 request approved separate User, Session and AccountOwner models. A unique token digest identifies a session. The account primary key in AccountOwner permits one owner per account without rewriting existing accounts. Legacy accounts remain unassigned. Preserve Project 1 migrations and ledger triggers. Endpoint enforcement requires separate Stage 3 authorization.

### Project 2 authentication endpoints

The owner's Stage 3 request authorizes argon2, cookie-parser and express-rate-limit. Store only SHA-256 digests of random 32-byte tokens. Revoke sessions via revokedAt. Require the custom header and validate supplied origins on authentication POSTs. Existing ledger routes remain outside this stage.

Under the same approval, ledger_app reads user identity and password hashes and inserts email and passwordHash. It reads session digests, user IDs, expiry and revocation, inserts digests, user IDs and expiry, and updates only revokedAt. It can read and insert ownership pairs for customer linking. Database defaults supply generated IDs and timestamps. See `prisma/operations/auth-runtime-grants.sql` for the verified development grants.

### Project 2 ledger authorization

The owner's Stage 4 request requires a valid session for every ledger endpoint and the request header and origin checks for both ledger POSTs. Create customer accounts and their ownership links in one transaction. Only the owner may read balances and history or initiate and replay transfers. Another user's assigned customer account can receive funds. Equity and unassigned accounts are ineligible.

### Project 2 live verification

The Stage 5 owner request authorizes deploying additive migrations as ledger_migrator on ledger_test and matching the limited ledger_app grants from development. Fixture copies must omit users, sessions and ownership alongside ledger rows. Keep synthetic owned accounts separate from unassigned and equity fixtures.

### Architecture and technology

- **Decision:** Use Node.js and Express.js for a simple local application, PostgreSQL for persistence, and Prisma ORM as the primary database interaction layer. Parameterized raw SQL is allowed where necessary for integrity or concurrency safeguards.
- **Reason:** This follows the approved project stack and keeps normal database work in Prisma while permitting safe PostgreSQL-specific safeguards when needed.
- **Alternatives considered:** The earlier project documentation listed `pg` as the database layer. The Project Owner approved Prisma instead. No other alternatives were recorded.
- **Approval status:** Approved by the Project Owner on 2026-12-29.

### Scope and money representation

- **Decision:** Use simulated UGX only, as exact whole-number amounts stored using PostgreSQL `BIGINT` and Prisma `BigInt`. Allow non-negative opening balances, include account display names, keep the application local, and exclude authentication.
- **Reason:** Whole-number `BIGINT` values avoid floating-point monetary errors; local simulated use matches the educational scope.
- **Alternatives considered:** Not recorded.
- **Approval status:** Approved by the Project Owner on 2026-12-29.

### Ledger and database model

- **Decision:** Use `Account`, `LedgerTransaction`, and `LedgerEntry` entities. Accounts have UUID identifiers, display names, account kinds (`CUSTOMER` or `OPENING_EQUITY`), customer balances, and timestamps. Transactions have UUID identifiers, kinds (`TRANSFER` or `OPENING_BALANCE`), timestamps, and unique idempotency keys for transfers. Entries reference one transaction and account, have a debit/credit side and positive `BIGINT` amount, and are unique per transaction/account.
- **Reason:** This represents balances and auditable double-entry history while preserving transaction identity.
- **Alternatives considered:** Not recorded.
- **Approval status:** Database design approved by the Project Owner on 2026-12-29. The database foundation schema was subsequently migrated and tested.

### Opening balances and transfer entries

- **Decision:** Record a positive opening balance as a debit to the opening-equity system account and a credit to the customer account; zero opening balances need no ledger transaction. Each transfer records equal debit and credit entries, debiting the sender and crediting the receiver.
- **Reason:** Both opening funds and transfers are represented in balanced, auditable entries.
- **Alternatives considered:** Not recorded.
- **Approval status:** Database design approved by the Project Owner on 2026-12-29. Database table and constraint foundation is implemented.

### Integrity, atomicity, concurrency, and idempotency

- **Decision:** Reject same-account transfers, non-positive transfer amounts, and transfers exceeding available funds. Require atomic updates and double-entry records, protect against concurrent overspending, and retain idempotency keys for the lifetime of the ledger. A retry with the same key and payload returns the original result; using the key for a different payload is rejected.
- **Approved design:** Use database foreign keys and uniqueness constraints, enforce non-negative customer balances and positive ledger entries, and use a deferred PostgreSQL constraint trigger to enforce exactly two balanced entries and valid account roles per transaction. Process each transfer in one Prisma interactive transaction; lock the involved account rows with parameterized `SELECT ... FOR UPDATE` in consistent account-ID order, update balances and insert ledger records as one commit-or-rollback unit. Use the idempotency uniqueness constraint and payload comparison to handle concurrent retries. Reconcile cached balances against ledger-derived balances.
- **Reason:** These safeguards preserve balances and audit records on failure, prevent duplicate processing, and serialize changes to the same accounts.
- **Alternatives considered:** Ordinary `CHECK` constraints cannot enforce cross-row sums or counts. Other transaction strategies were not recorded.
- **Approval status:** Database design approved by the Project Owner on 2026-12-29. Database-level constraints and migration were implemented and QA-tested.

## Workflow decision

- **Decision:** Use distributed documentation responsibilities: engineering agents document meaningful work and approved decisions where authorised, while the Documentation Engineer periodically audits, consolidates, corrects and summarizes records.
- **Reason:** Reduce repeated documentation handoffs while preserving accurate shared project documentation and independent engineering workflows.
- **Alternatives considered:** Not recorded.
- **Approval status:** Approved by the Project Owner on 2026-12-29.

### Stage 1 financial integrity and migration targeting

On 2026-12-30 the Project Owner stated, “I approve the F1, F2, F3 and S1 remediation design.” The owner authorized preparation of an implementation and migration plan for review.

- **F1** Schedule deferred validation on transaction and entry inserts. At commit require exactly two balanced entries matching the transaction amount, participants and account roles. Protect account IDs and kinds from changes that could invalidate history.
- **F2** Make ledger entries append-only. Prevent edits, reassignment and deletion so the original transaction stays balanced.
- **F3** Preserve posted transactions and lifetime idempotency keys. Change the entry-to-transaction foreign key to ON DELETE RESTRICT in PostgreSQL and Prisma. Verify effective privileges and deny runtime roles UPDATE, DELETE and TRUNCATE on both ledger tables.
- **S1** Explicitly select the dedicated test migration URL without fallback. Verify the expected local server, isolated database identity and migrator role before deployment. Pass those same settings to Prisma and stop on any mismatch.

The owner subsequently accepted Phase A and approved Phase B execution within the recorded safeguards on 2026-12-30. Independent review verified all four controls in the test environment. The Project Owner explicitly accepted Phase B on 2026-12-30. The owner subsequently approved Phase C execution as documented in PROGRESS.md, including isolated restoration before rollout. The owner explicitly accepted Phase C and authorized releasing the operational writer pause on 2026-12-30. The release preserved ledger protections and permissions. On 2026-12-30 the Project Owner approved Stage 1 completion and temporarily accepted the six findings for trusted, local, simulated-money use only (Vitest UI, @vitest/mocker, Prisma, @prisma/config, effect and mysql2). Avoid Vitest UI, defer Prisma 8 and handle Vitest remediation in a separate future maintenance task.

## Codex workflow decision

On 2026-12-30 the Project Owner approved documentation reconciliation, six native Codex profiles and shared instructions. The original per-transfer confirmation rule is historical. Routine records are updated within approved tasks without separate authorization. This preserves independent reviews and the existing Copilot profiles. The approval excludes application changes, database changes, upgrades, commits and Stage 2.

On 2026-12-30 the Project Owner explicitly authorized automatic parent-led specialist transfers within approved tasks to reduce repeated confirmations. QA and security share three correction rounds per task before escalation. Independent reviews, distributed records, execution safeguards and owner decision gates remain in force.

## Stage 2 approval — 2026-12-31

The Project Owner approved the proposed four local endpoints, the Prisma compatibility fix using existing packages, opening-equity bootstrap, application transactions, reconciliation, disposable QA, verified cleanup and independent review.

On 2026-12-31 the Project Owner explicitly accepted final completion of Stage 2 and Project 1 with the documented limitations and authorized local checkpoint commits only. This approval excludes remote publication, upgrades, database or permission changes and Project 2.

The JavaScript client loads the generated TypeScript ESM modules through a temporary Node loader restricted to Prisma's generated directory. The factory takes an explicit connection string so tests can inject only the approved disposable client. Use decimal strings at JSON boundaries, BigInt in application code and exact PostgreSQL aggregates for reconciliation.

Use a transaction-scoped advisory lock and reserved UUID for opening equity. The application refuses an ambiguous system account. The lock coordinates cooperating initializers only. No singleton schema constraint was added. Transfer retries compare normalized customer IDs and the exact amount after acquiring ordered locks. A lost race on the unique key rolls back balance changes before retrieving the original transaction.

## Verification status

The Stage 1 evidence covers migration, drift resolution, role isolation, listener remediation, shadow ownership and independent database QA. Independent database security review passed. Offline checks rose from 57/57 to 58/58 because QA added one regression check for bare PostgreSQL IP addresses without the /32 suffix. The owner subsequently approved the Stage 1 push, placeholder template and migration line-ending rules. Stage 2 has a separate authorization above.

## Stage 1 implementation evidence

- Approved Stage 1 dependencies are installed: Node.js runtime verified as `24.22.3`, npm `11.19.1`, Prisma CLI/client/adapter `7.10.1`, `pg` `8.23.1`, Express `5.1.0`, dotenv `17.2.3`, Vitest `4.0.18`, and Supertest `7.1.4`.
- The Prisma 7.10.1 schema validated and the Prisma Client generated to `src/generated/prisma`.
- Project Owner approved the initial migration for `ledger_dev` and `ledger_test`.
- The initial migration was applied successfully to both databases and Prisma migration status reports both up to date.
- Prisma Client 7.10.1 generated successfully.
- Live catalog verification found the three expected tables, all approved foreign-key relationships, expected indexes, check constraints and deferred ledger balance trigger in both databases.
- Historical migration drift was resolved with explicit Prisma name mappings and `onDelete: Restrict`; live migration comparisons now report no differences.
- Local ignored environment variables configure `DATABASE_URL` for `ledger_dev` and `TEST_DATABASE_URL` for `ledger_test`. Credential values are not recorded.
- Project Owner approved explicit Prisma map attributes for the five existing PostgreSQL names. Those mappings are now in `schema.prisma`.
- `SHADOW_DATABASE_URL` is configured locally for the isolated `ledger_shadow` database. Credential values are not recorded.
- Project Owner approved explicit `onDelete: Restrict` for the optional sender and receiver relations. Prisma schema now matches the migration and live PostgreSQL constraints.
- Live drift and migration-history comparisons report no differences.
- The initial mapping alignment used schema changes only. The later approved integrity migration 20261230160000_protect_ledger_history was applied to ledger_test and ledger_dev. Both passed independent QA and security review.
- Independent Stage 1 database QA executed 10 tests, all passing under `ledger_test`. QA used transaction rollback and reported zero retained QA records in development, test or shadow databases.
- The earlier npm audit reported 6 full-tree findings (1 critical, 4 high, 1 moderate) and 4 production-only high findings. Vitest 4.1.12 and Prisma 8.0.1 were candidates for compatibility assessment. No upgrade was approved.
- The initial independent security review returned CONDITIONAL PASS. At that time the administrative superuser owned all three databases. The owner subsequently approved least-privilege and loopback-only remediation.
- Local Git index and redacted history checks found no actual `.env`, private-key, credential or token file. The later closeout scan covered all 11 commits reachable from the advertised origin refs. See PROGRESS.md for limits.
- Least-privilege roles `ledger_app`, `ledger_test_user` and `ledger_migrator` were implemented. `postgres` remains the administrative superuser.
- Migration-history validation now passes with no differences.
- Shadow ledger tables, enum types and `check_ledger_transaction` are owned by `ledger_migrator`.
- Loopback-only listeners are active on IPv4 and IPv6 loopback.
- Independent post-remediation QA rerun passed 10 database tests, including isolation and cleanup checks.
- PostgreSQL service-manager Restart/Start control was blocked by OS permissions. The server was restored with `pg_ctl`; dependency upgrades remain unapproved.
- Historical prerequisite resolved. Administrative access was needed for the three shadow table transfers recorded above. No credential was reconstructed or exposed.
- Stage 1 authorization was limited to the database foundation.
