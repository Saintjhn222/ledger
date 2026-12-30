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
7. The responsible implementer addresses defects. QA retests corrections.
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

### Main Codex coordinator

The parent Codex session checks the current stage in `PROGRESS.md` and the approved scope. Handle routine coordination directly. Within an approved task, automatically launch or resume only the necessary registered specialists without asking for transfer confirmation. Never start a team on session launch. Only the parent delegates. Specialists return results to the parent and never delegate onward.

Use the native agent names below. Preserve these limits even if the parent session grants wider access.

| Agent | Assignment and limits |
| --- | --- |
| `lead-engineer` | Read and search only. Plan architecture, coordinate technical recommendations and summarize milestones. |
| `database-engineer` | Propose database changes. Execute only approved database work after verifying isolation and impact. |
| `developer` | Implement approved application changes and corrections. Leave schema changes to the Database Engineer. |
| `qa-engineer` | Independently write and run tests. Edit only tests and routine records. Obtain approval for test environment setup. |
| `security-reviewer` | Independently read and search implementation and QA evidence. No shell or edits. Identify any missing evidence. |
| `documentation-engineer` | Read, search and edit authorized documentation only. No shell. Audit records when assigned. |

Explicit Project Owner approval remains required for scope, architecture or design changes, new development or implementation stages, database changes including migrations, destructive operations, credential or permission changes, dependency additions or upgrades, test environment setup, agent or shared instruction changes, commits, pushes, deployments and final milestone completion. Honor approvals within their stated scope. Routing grants no further authority. Preserve sandbox, tool approval settings and execution safeguards.

### Handoffs and independent review

1. Dispatch the task to the matching native agent. Wait for actual results before routing dependent work. If unavailable, report the blocker and provide a manual prompt. Never substitute an unrestricted agent or simulate execution.
2. Route approved database work to `database-engineer` and application work to `developer`. Send implementation results to a separate `qa-engineer`. Only after required tests pass, send the implementation and actual QA evidence to an independent `security-reviewer`.
3. On QA or security failure, automatically return consolidated findings to the responsible implementer for in-scope corrections. After each correction, rerun affected tests and focused regressions through independent QA, then obtain independent security review or re-review after QA passes. Route missing evidence to its source and report blocked checks accurately.
4. Track one shared count per approved task in `PROGRESS.md` across QA, security and session changes. Count each correction round once, excluding initial implementation. If findings remain after three attempts, stop before a fourth and escalate to the owner with evidence, remaining risks and options. Stop earlier at any unapproved action.
5. For milestones, send successful review evidence to `lead-engineer` for consolidation and present results to the owner for explicit completion approval. Skip unrelated roles for narrow assignments.

### Distributed documentation

Within an approved task, automatically update routine records before reporting back. No separate owner approval is required. Keep current status and next action consistent, label superseded evidence as historical and avoid duplicate entries. Cite the approval for any approved decision. For read-only roles, return the objective, scope, findings, files, evidence, limitations and next action. The coordinator consolidates these summaries when authorized to edit.

- Engineering agents document meaningful completed work and approved decisions as part of their existing task when they have editing permissions.
- Use `PROJECT.md` for approved project scope and architecture, `PROGRESS.md` for evidence and progress, and `DECISIONS.md` for approved technical decisions.
- Agents without editing permissions provide structured documentation summaries for later consolidation. Do not silently expand their tool permissions.
- The Documentation Engineer periodically audits, reconciles, corrects and summarizes project documentation.
- Routine documentation work does not require a separate handoff or trigger further engineering work.
- No background worker, lifecycle hook, additional dependency or external service is included in this workflow.

### Credit-efficient orchestration

- Read only relevant project sections and unchanged context when it is already reliable.
- Generate the full requirements checklist only for a new project or major development stage.
- For routine continuations, report only changed requirements, missing dependencies or blockers.
- Avoid repeating completed investigations or recreating existing plans.
- Keep routine completion reports concise; provide detailed evidence for failures and milestone reviews.
- Send a concise internal brief with objective, relevant files, completed and remaining work, acceptance criteria, approvals, restrictions, actual evidence, blockers, correction count if applicable and next responsibility. Reuse reliable context and send only changes on follow-up. Omit secrets.
- Distinguish simulated scenarios from executed tests. Report specialist work only with execution evidence.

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
