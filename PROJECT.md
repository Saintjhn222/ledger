# Two-User Ledger

## Overview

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

No dependency manifest or installed dependency versions were found in the repository inventory reviewed for this work. Stack approval does not mean dependencies have been installed.

## Approved architecture and database design

**Status: approved design; not yet implemented or independently verified.**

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
- The database design is approved, but its schema, constraints, transaction logic, migrations, and safeguards are not yet implemented.
- The repository inventory reviewed for this work contained no application source, automated tests, dependency manifest, or migration files. This is an observation about the inspected workspace, not proof about work outside it.
- API details beyond the approved account, balance, transfer, and history capabilities remain to be planned.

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

Stage 1 is authorized only as project and isolated PostgreSQL/Prisma foundation work. Prepared foundation work must not be reported as migrated or verified until the target databases have been identified and migration execution has produced evidence.
