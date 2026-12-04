# Project brief (task prompt)

- Date: 2026-12-04 (date this file was written)
- Tool: Claude Code, used by the project owner
- Purpose: the brief that started the build. Recorded as a condensed restatement, not a verbatim copy of the owner's message. Secrets and personal data removed.

## Brief

Break `docs/spec.md` into independent GitHub issues so that several agents can work in parallel:

- Each issue names its owned paths, the contracts it must follow and its acceptance criteria.
- Shared seams are fixed by `docs/contracts/` and `docs/test-vectors.json` before code depends on them.
- Clean repository structure with short file and folder names.
- Minimal comments: only where the code cannot show why.
- Commit small and often, and push every commit.
- Include the usual project files: README, CHANGELOG, .gitignore, MIT LICENSE, contributing and agent guides.
- Keep the team's AI use recorded in `AI_USAGE.md`, and keep the spec and prompts that drove the work in `docs/prompts/`.
