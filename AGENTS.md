# Agent guide

Instructions for AI agents and humans who pick up work in this repo. Many agents work at the same time, so follow the claim and ownership rules exactly.

## Claim an issue

1. List open work nobody has taken:
   ```bash
   gh issue list --label agent-ready --search "no:assignee" --limit 50
   ```
   Filter by area, for example `--label area:web`, or by milestone.
2. Read the whole issue, the contracts it links, and the spec sections it names.
3. Claim it, then check you won:
   ```bash
   gh issue edit <n> --add-assignee @me
   gh issue view <n> --json assignees --jq '.assignees[].login'
   ```
   If someone else is also listed, the earlier assignee keeps it: unassign yourself and pick another issue.
4. An issue labelled `blocked` needs a human decision or an external input. Do not claim it unless you are that person.
5. An issue labelled `human` needs a person for part of it (keys, funded accounts, recording, submission). Claim it to build and test everything that can be done without them, and say in the issue exactly what the person must supply.

## Extension seams

Every package auto-loads new modules, so adding a feature means adding files:

| Package | Drop a file in | It must export |
| --- | --- | --- |
| `services/api` | `src/routes/<name>.ts` | default `Router`, mounted at `/api` |
| `services/settlement` | `src/jobs/<name>.ts` | default `{name, start(ctx)}` job |
| `services/settlement` | `src/internal/<name>.ts` | default `Router`, mounted at `/internal` |
| `services/ghost` | `src/ghost/routes/<name>.py` | module-level `router` |
| `scripts` | `src/<name>.ts` | default async function, run with `npm run run -w @ghost/scripts -- <name>` |
| `apps/web` | `app/<screen>/page.tsx` | Next.js route |

## Stay in your lane

- Each issue lists **Owned paths**. Edit only those paths. Never edit another area's files; if you need a change there, open an issue or comment on the owner's issue.
- Shared seams are fixed by `docs/contracts/` and `docs/test-vectors.json`. Code to the contract and mock the other side. If the contract is wrong or incomplete, open a PR that changes the contract first and say so in the issue.
- Root files (`package.json`, `tsconfig.base.json`, `.env.example`, `README.md`, `CHANGELOG.md`) are shared. Touch them only when the issue says so, and keep the change to the smallest hunk.
- Package manifests (`package.json`, `pyproject.toml`) and lockfiles: add dependencies only to the package your issue belongs to, one line each. On a merge conflict keep both sides, then run `npm install` or `uv lock` and commit.
- Config: a new env var goes in your own service's config file (`config.ts`, `config.py`, `lib/env.ts`) and as one line in the matching section of `.env.example`, with no value. Append; never reorder.
- Contract changes (`docs/contracts/`, `packages/store/schema.sql`) go in their own small PR first, linked from your issue. Where a contract and `docs/spec.md` disagree, the contract wins.
- Never commit secrets.

## Work loop

```bash
git switch main && git pull --ff-only
git switch -c <area>/<short-slug>-<n>        # e.g. protocol/hash-12
# change code, add tests
git add <paths> && git commit -m "protocol: hash commitments (#12)"
git push -u origin HEAD                        # push after every commit
gh pr create --fill --body "Closes #<n>"
```

- Commit small and often, at least every time a unit of work passes its tests. Push every commit. A large single commit or a gap in history can disqualify the project.
- Commit messages: `<area>: <imperative summary> (#issue)`.
- Open the PR as soon as the first slice works and mark it draft until the acceptance criteria pass.
- Merge with **rebase or merge commit, never squash**, so the history stays visible.
- Run `npm run lint && npm run typecheck && npm test` (and `uv run pytest` in `services/ghost`) before asking for review.
- After a merge, add a line under `[Unreleased]` in `CHANGELOG.md` if the change is user-visible.

## Code rules

- Match the contracts byte for byte; the verify path is the product.
- Keep code comments to the minimum: only a why the code cannot show. No commented-out code.
- Short, descriptive file and folder names, one or two words.
- Add or update tests for every behavior you add. Verify-related code needs negative tests.
- Never fake a result: a failed swap shows "execution skipped", a failed quote voids the round.
- `docs/` is for documents others read. Anything AI-assisted is listed in `AI_USAGE.md`; add your files there.

## Definition of done

- Every acceptance box in the issue is ticked and demonstrable.
- Lint, typecheck and tests pass locally and in CI.
- Contracts untouched, or changed in a separate, linked PR.
- `AI_USAGE.md` lists the files you wrote or assisted with.
- The issue is closed by the merged PR.
