---
description: Check, commit and push to both GitHub remotes
---
# /save
1. Run `git status`. If there are no changes, say so and stop.
2. If any non-markdown file changed, run `npx tsc --noEmit` and `npx vitest run`. If either fails, stop and report. Do not commit.
3. Make sure no .env* or key files are staged. Never add them.
4. Run `git add -A` and commit with a short imperative message (72 characters max) describing the change.
5. Run `git push origin <current-branch>`. If it fails, report the error. Do not log in, retry with credentials, or change git config.
6. Run `git push backup <current-branch>`. If it fails (for example an auth error), print a warning and continue. This is not an error. Note that backup is behind.
7. Never force push. Never push a branch other than the current one.
8. Report in one line: the commit hash and which remotes received it.
