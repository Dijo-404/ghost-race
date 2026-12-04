# AI usage

Required by the hackathon rules. Lists every file written or assisted by AI, and the spec and prompt files used to drive the AI.

## Tools

- Claude Code (Claude models) for scaffolding, planning and implementation.

## Driving documents

| File | Role |
| --- | --- |
| `docs/spec.md` | Technical design the work is built from |
| `docs/contracts/` | Contracts derived from the spec |
| `AGENTS.md` | Instructions given to agents |

## Files written or assisted by AI

Add a row in the PR that creates or substantially edits a file.

| Path | Assistance |
| --- | --- |
| `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `AGENTS.md`, `AI_USAGE.md`, `FEEDBACK.md` | Drafted by AI |
| `docs/contracts/*`, `docs/test-vectors.json`, `packages/store/schema.sql` | Drafted by AI from `docs/spec.md` |
| `package.json`, `tsconfig.base.json`, `.env.example`, `.gitignore`, `.editorconfig` | Drafted by AI |
