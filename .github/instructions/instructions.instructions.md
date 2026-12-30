# Project: Two-User Ledger

## Objective

Build an educational financial ledger using simulated
money while helping the project owner understand
software engineering and AI agent orchestration.

## Technology Stack

- Node.js
- JavaScript
- Express.js
- PostgreSQL
- pg
- dotenv
- Vitest
- Supertest
- Git

## Development Team

1. lead-engineer
2. database-engineer
3. developer
4. qa-engineer
5. security-reviewer

## Development Workflow

1. Lead Engineer designs the system.
2. Project owner approves the architecture.
3. Database Engineer designs the database.
4. Project owner approves the database design.
5. Developer implements approved features.
6. QA Engineer tests the implementation.
7. Developer corrects reported bugs.
8. QA Engineer retests the corrections.
9. Security Reviewer independently reviews the work.
10. Project owner provides final approval.

## Agent Collaboration

Every agent must respect its assigned responsibilities.

For new projects or major stages, produce the full requirements checklist once.
For routine continuations, report only changed requirements, missing dependencies or blockers.
Avoid rereading unchanged documentation or repeating completed investigations.
Use `request_agent_handoff` for interactive agent transitions when the tool is available.
Keep handoff tasks concise and self-contained:
objective, relevant files, completed work, remaining work, acceptance criteria, approvals and restrictions.

When handing over work, provide:

- Task objective
- Work completed
- Files affected
- Decisions made
- Test results
- Unresolved issues
- Recommended next action
- Responsible agent

Never claim another agent completed a task without
evidence.

If automatic delegation is unavailable, provide a
handoff prompt for the project owner to send manually.

## Project Rules

- Keep the architecture simple.
- Explain technical decisions in simple English.
- Proceed one approved stage at a time.
- Use simulated money only.
- Use isolated development and test databases.
- Never expose database credentials.
- Never modify unrelated projects or databases.
- Never execute destructive commands without approval.
- Never disable tests to hide problems.
- Never install unapproved dependencies.
- Never commit or push code without approval.

## Git Workflow

- Exclude sensitive files using .gitignore.
- Review changes before staging files.
- Commit approved and tested milestones.
- Use meaningful commit messages.
- Never push unapproved changes.

## Completion Criteria

A development task is complete only when:

- Implementation meets approved requirements.
- Relevant tests have passed.
- Review findings have been resolved.
- Remaining limitations are documented.
- The project owner has approved the work.