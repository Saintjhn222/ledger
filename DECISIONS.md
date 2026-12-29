# Technical Decisions

This log separates Project Owner-approved decisions from implementation status. Approval of a design is not evidence that it is implemented or independently verified.

## Approved decisions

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
- **Approval status:** Database design approved by the Project Owner on 2026-12-29. Schema not implemented.

### Opening balances and transfer entries

- **Decision:** Record a positive opening balance as a debit to the opening-equity system account and a credit to the customer account; zero opening balances need no ledger transaction. Each transfer records equal debit and credit entries, debiting the sender and crediting the receiver.
- **Reason:** Both opening funds and transfers are represented in balanced, auditable entries.
- **Alternatives considered:** Not recorded.
- **Approval status:** Database design approved by the Project Owner on 2026-12-29. Not implemented or verified.

### Integrity, atomicity, concurrency, and idempotency

- **Decision:** Reject same-account transfers, non-positive transfer amounts, and transfers exceeding available funds. Require atomic updates and double-entry records, protect against concurrent overspending, and retain idempotency keys for the lifetime of the ledger. A retry with the same key and payload returns the original result; using the key for a different payload is rejected.
- **Approved design:** Use database foreign keys and uniqueness constraints, enforce non-negative customer balances and positive ledger entries, and use a deferred PostgreSQL constraint trigger to enforce exactly two balanced entries and valid account roles per transaction. Process each transfer in one Prisma interactive transaction; lock the involved account rows with parameterized `SELECT ... FOR UPDATE` in consistent account-ID order, update balances and insert ledger records as one commit-or-rollback unit. Use the idempotency uniqueness constraint and payload comparison to handle concurrent retries. Reconcile cached balances against ledger-derived balances.
- **Reason:** These safeguards preserve balances and audit records on failure, prevent duplicate processing, and serialize changes to the same accounts.
- **Alternatives considered:** Ordinary `CHECK` constraints cannot enforce cross-row sums or counts. Other transaction strategies were not recorded.
- **Approval status:** Database design approved by the Project Owner on 2026-12-29. Safeguards are not implemented or independently verified.

## Workflow decision

- **Decision:** Use distributed documentation responsibilities: engineering agents document meaningful work and approved decisions where authorised, while the Documentation Engineer periodically audits, consolidates, corrects and summarizes records.
- **Reason:** Reduce repeated documentation handoffs while preserving accurate shared project documentation and independent engineering workflows.
- **Alternatives considered:** Not recorded.
- **Approval status:** Approved by the Project Owner on 2026-12-29.

## Verification status

No application implementation, dependency installation, database migration, or test execution is evidenced by this documentation update. The repository inventory reviewed contained no application source, dependency manifest, migrations, or automated tests. These decisions describe approved design only.

## Stage 1 implementation evidence

- Approved Stage 1 dependencies are installed: Node.js runtime verified as `24.22.3`, npm `11.19.1`, Prisma CLI/client/adapter `7.10.1`, `pg` `8.23.1`, Express `5.1.0`, dotenv `17.2.3`, Vitest `4.0.18`, and Supertest `7.1.4`.
- The Prisma 7.10.1 schema validated and the Prisma Client generated to `src/generated/prisma`.
- The initial migration file was prepared but not applied.
- `DATABASE_URL` and `TEST_DATABASE_URL` are not configured, so database existence and target identity cannot yet be verified safely.
- No migration, database creation, database reset, or database deletion has occurred.
- `npm audit --omit=dev` reports 4 high-severity production dependency findings in Prisma 7.10.1 transitive packages (`effect` and `mysql2`). The suggested force fix upgrades Prisma to 8.0.1, so no breaking upgrade was applied without separate approval.
