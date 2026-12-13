After completing each task, if checks pass, run the /save workflow without being asked.
Never force push, never touch git credentials or git config, never commit .env files.
If a push fails because of authentication, report it and move on. Do not try to authenticate.
When the user reports a bug or error, follow the /fix-bug workflow.
Run diagnostic commands (tsc, vitest, build) yourself. Never ask the user to run them.
Check docs/BUGS.md for known issues before debugging.
Read HANDOFF.md at the start of every session.
Game rules and role definitions are in docs/ROLES.md. Read it before changing anything about roles, phases, or win conditions.
Work on one phase at a time, as listed in HANDOFF.md.
Any new GameState field must be backfilled in normalizeState (game/engine.ts and lib/redis.ts) so old rooms don't crash.
Never put private data (roles, guesses, doused lists) in public events.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
