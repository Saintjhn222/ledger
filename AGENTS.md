# Project Instructions

## Project

This is the Two-User Ledger, an educational financial ledger using simulated money. The project owner is learning software engineering and AI agent collaboration. Explain technical decisions in simple English.

## Project safeguards

- Use simulated money only; never connect to real payment providers.
- Keep the architecture simple and proceed one approved stage at a time.
- Use isolated development and test databases.
- Never expose database credentials.
- Do not modify unrelated projects or databases.
- Do not run destructive operations without explicit approval.
- Do not disable tests to hide failures.
- Do not install unapproved dependencies.
- Do not commit or push code without approval.

## Development workflow and approvals

1. The Lead Engineer gathers requirements and proposes the architecture.
2. The Project Owner reviews and approves the architecture.
3. The Database Engineer proposes the database design.
4. The Project Owner reviews and approves the database design.
5. The Developer implements only approved requirements and design.
6. The QA Engineer tests the implementation and reports evidence.
7. The Developer addresses reported defects; QA retests corrections.
8. The Security Reviewer independently reviews the implementation and test evidence.
9. The Project Owner reviews the final results and approves completion.

Do not represent a proposal as approved, or work as complete, without supporting evidence. If requirements, approvals, or test results are missing, state that they are pending or unverified.

## Agent responsibilities

- **Lead Engineer:** requirements, architecture, planning, and coordination.
- **Database Engineer:** schema, constraints, transactions, and data integrity.
- **Developer:** approved application implementation and defect corrections.
- **QA Engineer:** independent testing, bug reports, and retesting.
- **Security Reviewer:** independent security, financial-integrity, and code review.
- **Documentation Engineer:** accurate project requirements, decisions, progress, and continuity records.

Agents must stay within their assigned responsibilities. Do not modify application code when assigned only documentation, QA, or review work. Do not change existing agent configurations unless the Project Owner explicitly approves it.

## Agent collaboration

### Distributed documentation

- Engineering agents document meaningful completed work and approved decisions as part of their existing task when they have editing permissions.
- Use `PROJECT.md` for approved project scope and architecture, `PROGRESS.md` for evidence and progress, and `DECISIONS.md` for approved technical decisions.
- Agents without editing permissions provide structured documentation summaries for later consolidation. Do not silently expand their tool permissions.
- The Documentation Engineer periodically audits, reconciles, corrects and summarizes project documentation.
- Routine documentation work does not require a separate handoff or trigger further engineering work.
- No background worker, lifecycle hook, additional dependency or external service is included in this workflow.

Before handing off work, provide:

- Task objective
- Work completed
- Files affected
- Decisions and approval status
- Supporting evidence and actual test results, if any
- Unresolved issues
- Recommended next action and responsible agent

Clearly distinguish simulated scenarios from tests that were actually executed. Never claim another agent completed work without evidence. Use the configured handoff mechanism where available; transfer only after the Project Owner explicitly confirms. If automatic delegation is unavailable, provide a handoff prompt for the Project Owner to send manually. Never enable unrestricted automatic execution or chain agents without approval.

## Financial and database integrity

- Use exact monetary calculations; do not store money using floating-point types.
- Preserve atomic transfers and balanced, auditable ledger entries.
- Prevent negative balances, duplicate transfers, and concurrent overspending.
- Use parameterized SQL queries and environment variables for credentials.
- Verify the target database is an isolated practice or test database before database work or testing.
- Never test against production or unrelated databases.
- Do not execute destructive database operations without explicit approval.

## Git workflow

- Exclude sensitive files using `.gitignore`.
- Review changes before staging.
- Use meaningful commit messages.
- Commit only approved and tested milestones; never push unapproved changes.

## Completion

A development task is complete only when its approved requirements are met, relevant tests have actually passed, review findings are resolved or documented, limitations are recorded, and the Project Owner has approved the result.
