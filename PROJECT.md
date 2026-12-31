# Two-User Ledger

**Project 1 complete.** The Project Owner accepted Stage 2 and the completed project on 2026-12-31 with the limitations documented in PROGRESS.md.

## Project 3 scope

The owner accepted Stage 2 and authorized the Stage 3 scheduler API, separate Node worker, manual key protection and offline verification. Authenticated users can create, list, inspect, pause, resume and cancel their one-time and daily UTC schedules. Resume skips missed dates. Cancellation is final. The Stage 3 commit and live QA require separate approval.

## Project 2 scope

The owner accepted authentication storage, Argon2id login, revocable cookie sessions and Stage 4 ledger protection. The Stage 5 request authorizes isolated ledger_test setup, live regression testing, fixture updates, a loopback Postman collection and a security audit.

## Project 1 overview

This is an educational ledger for simulated money. Its purpose is to help the project owner learn software engineering and AI agent collaboration. It is local-only and must not connect to real payment providers.

## Requirements

### Approved functional requirements

- Create accounts with display names and non-negative simulated opening balances.
- Use UGX as the currency, represented as exact whole-number amounts.
- Transfer funds between distinct accounts.
- Reject zero or negative transfers and transfers exceeding the sender's available balance.
- Keep transaction history with transaction ID, sender, receiver, amount, and timestamp.
- Ensure failed transfers leave balances and ledger entries unchanged.
- Ensure successful transfers are atomic and recorded with balanced double-entry entries.
- Use idempotency keys retained for the lifetime of the ledger. Repeating a key with the same sender, receiver, and amount returns the original result; using it for a different payload is rejected.
- Protect against concurrent transfers causing overspending.

### Approved constraints

- Authentication is outside the current scope.
- Use isolated development and test databases.
- Never expose database credentials or modify unrelated projects or databases.
- Do not run destructive operations without explicit approval.
- Do not install unapproved dependencies, or commit or push without approval.
- Keep the architecture simple and explain technical choices in plain English.

## Technology stack

Approved stack:

- Node.js and JavaScript
- Express.js
- Prisma ORM as the primary database interaction layer
- PostgreSQL
- Parameterized raw SQL may be used where necessary for database integrity or concurrency safeguards.

The first planning inventory found no manifest. Stage 1 subsequently added the manifest, lockfile and approved dependencies. See DECISIONS.md for recorded versions.

## Approved architecture and database design

Both stages passed independent QA and security review within the approved local scope. See PROGRESS.md for execution evidence.

The local Express application will provide account creation, balance viewing, transfers, and transaction-history access. Prisma will handle normal database access. A transfer will run all related balance updates and ledger writes in one PostgreSQL transaction.

The approved database design consists of:

- **Account:** UUID identifier, display name, account kind (`CUSTOMER` or `OPENING_EQUITY`), customer balance stored as PostgreSQL `BIGINT` / Prisma `BigInt`, and creation timestamp. Customer balances cannot be negative. UGX amounts must stay within the `BIGINT` range and must not use floating-point calculations.
- **LedgerTransaction:** UUID identifier, kind (`TRANSFER` or `OPENING_BALANCE`), timestamp, and a unique idempotency key for transfers. Keys are retained for the ledger's lifetime.
- **LedgerEntry:** transaction and account references, debit/credit side, and a positive `BIGINT` amount. A transaction/account pair is unique.

Each successful transfer records equal debit and credit entries: debit the sender and credit the receiver. A positive opening balance is recorded by debiting the opening-equity account and crediting the customer account; a zero opening balance needs no ledger transaction.

Database safeguards include foreign keys, uniqueness constraints, non-negative customer balances, positive ledger-entry amounts, and rejection of same-account transfers. A deferred PostgreSQL constraint trigger is part of the approved design to enforce the required two balanced entries and valid account roles at commit; ordinary `CHECK` constraints cannot enforce cross-row totals and counts.

For transfers, the design uses one Prisma interactive transaction. It checks idempotency, locks sender and receiver rows using parameterized `SELECT ... FOR UPDATE` in a consistent account-ID order, checks funds and account validity, updates balances, and inserts the transfer and its two entries. The operation commits as one unit or rolls back completely. A unique idempotency constraint and payload comparison handle racing retries. A reconciliation check should compare cached balances with balances derived from ledger entries.

## Scope and limitations

- Simulated money only; no payment-provider integrations.
- Local application; authentication is not included.
- The database foundation schema, constraints, migration and isolated database setup are implemented and migration-verified.
- Earlier repository inventory observations were superseded by current evidence for the foundation files and database QA suite.
- The local API accepts decimal strings for all monetary values. Authentication and real payment integrations remain outside scope.

## Stage 2 local API

On 2026-12-31 the Project Owner approved the minimal Express service and independent verification. Use Node 24.22.3 (the tested runtime), the existing generated Prisma client and PostgreSQL. Bind only to loopback. Use a dedicated runtime role. Keep the development URL in the ignored .env file. Never use a migration login for application requests.

- POST /accounts accepts name and openingBalance. A zero balance needs no posting. A positive balance and its equity debit and customer credit commit with the account. This endpoint has no retry key. Check the result before resubmitting after an ambiguous failure.
- GET /accounts/:id/balance returns the customer balance and currency.
- POST /transfers accepts senderId, receiverId and amount. Provide an Idempotency-Key header of 1–255 visible ASCII characters without spaces. Keep the same key for retries. Matching payloads return the original receipt. Changed payloads conflict.
- GET /accounts/:id/transactions returns opening and transfer history ordered newest first. Pass nextCursor as cursor to continue. The page limit defaults to 20 and ranges from 1 to 100.

Amounts use unsigned base-ten strings up to 9223372036854775807 with no leading zeros except zero itself. Only opening balances can be zero. UUIDs identify accounts. The service excludes system accounts from customer routes.

After client generation, the approved one-time setup command is `node scripts/bootstrap-equity.js`. It verifies development identity and serializes cooperating initializers. Run `node scripts/reconcile.js` for a read-only comparison of customer balances and ledger postings. Start the API with `node src/server.js`. The development identity pins are specific to this installation. Verify new targets independently before adapting them.

## Development workflow

1. Lead Engineer gathers requirements, proposes architecture, and coordinates planning.
2. Project Owner approves architecture and requirements.
3. Database Engineer proposes the schema, constraints, and transaction strategy.
4. Project Owner approves the database design.
5. Engineering agents record meaningful work and approved decisions in the shared documentation where authorised.
6. Documentation Engineer periodically audits, consolidates, corrects and summarizes project documentation.
7. Lead Engineer prepares implementation planning from the approved design.
8. Developer implements only approved requirements and design.
9. QA Engineer tests in an isolated test environment; Developer fixes defects and QA retests.
10. Security Reviewer independently reviews implementation and test evidence.
11. Project Owner reviews the final results and approves completion.

Approvals apply to design, not implementation. Do not describe proposed or approved design as working functionality.

## Stage 1 implementation status

Stage 1 covers the project and isolated PostgreSQL/Prisma foundation only. The following results come from earlier migration and QA records.
The initial migration has been applied to both confirmed local databases. Both databases were up to date at the initial migration checkpoint.
Explicit Prisma name mappings and an isolated `ledger_shadow` database are configured. Explicit `onDelete: Restrict` attributes align the optional sender and receiver relations with the migration and live PostgreSQL constraints. Prisma live drift and migration-history validation report no differences.
Independent database QA executed 10 Stage 1 database tests, all passing. Application work was deferred to Stage 2.
The initial infrastructure records confirm least-privilege roles, cross-database isolation, loopback-only listeners and corrected shadow ownership for tables, enums and the ledger check function. Migration-history comparison found no differences. Independent post-remediation QA reported 10 of 10 tests passing. Independent database security review passed for both rollouts. On 2026-12-30 the Project Owner approved Stage 1 completion and temporarily accepted the six findings for trusted, local, simulated-money use only (Vitest UI, @vitest/mocker, Prisma, @prisma/config, effect and mysql2). Avoid Vitest UI, defer Prisma 8 and handle Vitest remediation in a separate future maintenance task.

### Stage 1 integrity remediation

On 2026-12-30 the owner approved the F1–F3 and S1 design in DECISIONS.md and Phase A file preparation. Posted transactions and entries must be immutable, with complete balanced entries checked at commit. Test migration deployment must verify its isolated target explicitly. On 2026-12-30 the owner accepted Phase A and approved Phase B. The forward migration and permission restrictions passed QA and security review on ledger_test. The owner accepted Phase B on 2026-12-30 and requested Phase C planning only. The owner subsequently approved Phase C execution under the safeguards in PROGRESS.md. Phase C passed independent QA and security review on ledger_dev. The owner accepted Phase C and authorized release of the operational pause. The coordinator released it with protections and permissions unchanged. Both databases have the protected ledger migration. Offline checks rose from 57/57 to 58/58 because QA added one regression check for bare PostgreSQL IP addresses without the /32 suffix. See PROGRESS.md for evidence and remaining risks. The owner later approved the Stage 1 push and separate configuration follow-ups.

### Historical remediation sequence (superseded)

Windows socket permissions initially blocked loopback-only activation. The change was rolled back while shadow ownership remained unresolved.
PostgreSQL service-manager control also requires elevated OS permissions. The server was restored through `pg_ctl`; no unrelated project disruption or database reset occurred.
Administrative access was needed for the shadow ownership transfer. This required no database reset, migration or application changes.
Administrator intervention restored loopback-only listeners on IPv4 and IPv6. At that point the three shadow tables still needed ownership changes.
After the three shadow tables were transferred, the three enum types and `check_ledger_transaction` function still belonged to the administrator. The later transfer to `ledger_migrator` resolved this issue.
