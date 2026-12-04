# Agent working rules

- Date: 2026-12-04
- Tool: Claude Code (agents spawned for issues and closeout tasks)
- Purpose: the working rules every agent received with its task. Paraphrased from `AGENTS.md` and the working rules of the closeout runs. No secrets or personal data.

## Claim and ownership

- Claim an issue with `gh issue edit <n> --add-assignee @me`, then check you are the only assignee left. The earlier assignee keeps the issue.
- Edit only the owned paths listed in the issue. Other areas belong to their owners; request a change with a comment.
- Contract changes (`docs/contracts/`, `packages/store/schema.sql`) go in their own small PR first.
- Root files (`package.json`, `tsconfig.base.json`, `.env.example`, `README.md`, `CHANGELOG.md`) change only when the issue says so, in the smallest hunk.

## Work loop

- Branch from `main`, commit small, push every commit, and open a draft PR early.
- Commit messages use `<area>: <imperative summary> (#issue)`.
- Merge by rebase or merge commit, never squash.
- Run `npm run lint && npm run typecheck && npm test`, and `uv run pytest` in `services/ghost`, before asking for review.

## Code rules

- Match the contracts byte for byte. Verify code needs negative tests.
- Minimal comments, no commented-out code, short names.
- Never fake a result: a failed step is reported as failed.
- Anything AI-assisted is listed in `AI_USAGE.md`.

## Memory-safe workflow (closeout runs on a low-memory machine)

- Run one heavy command at a time. Test with a single worker.
- Wrap every npm and uv command in a shared lock so two agents never run them at once.
- No dev servers, browsers, Docker or production builds during closeout.
- Never switch branches, stash, reset or clean a shared working tree. Stage only your own paths, never `git add -A`.
- Leave other agents' uncommitted files alone.
- Secrets never go into files, commits or comments.
