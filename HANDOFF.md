# Handoff

## Current task

Implementing Werewolf Online roles in 4 phases. Full spec: `docs/ROLES.md` (single source of truth).

## Phases
- Foundations: DONE (Seer sees exact roles, win checks in order evil → neutral → good, winners list)
- Neutral roles: DONE / verify before moving on (Jester, Survivor, Hitman, `endGameOnNeutralWin` setting, Survivor winning alongside the winner)
- Guessers: starting (Detective and Stalker: day actions, banked guesses, Stalker joining the wolf kill, kills counting toward Stalker guesses)
- Arsonist: not started (douse, ignite, doused list, multi-death hunter shots, the "1 wolf + 1 Arsonist" special case)

## Rules for this work
- Work on one phase at a time. Don't implement later phases early.
- Before coding, verify the real status of the current phase from the code and git log. Don't trust this file blindly.

## Left in phase 2

Code review (`git log` commits `747dfa2`, `a3a877a`, `99c9789`, `npx vitest run`: 71/71 passing, `npx tsc --noEmit`: clean) shows all core Phase 2 requirements are already implemented:
- **Jester** (`game/roles/jester.ts`): wins only when `cause === "vote"`, recorded via `completeGoal` in `neutralWinners` with private `goal_completed` event.
- **Hitman** (`game/roles/hitman.ts`): assigned a `good` or non-killer `neutral` target in `onGameStart` with private `hitman_target` event (`viewFor.myTargetId`); wins when target dies by `"vote"`; becomes `survivor` (`role_changed` event) if target dies any other way; ignores if Hitman is already dead.
- **Survivor** (`game/roles/survivor.ts`, `game/win-conditions.ts`): wins alongside any winning team (and neutral win) if alive at game end.
- **`endGameOnNeutralWin` setting** (`game/types.ts`, `game/engine.ts`, `lib/schemas.ts`, `app/room/[code]/room-client.tsx`): defaults to `false`, host-only in lobby, persists across `returnToLobby`, wired into `neutralWins` (checked after `evil` and before `good`).
- **UI & lobby validation** (`app/room/[code]/room-client.tsx`, `game/roles/index.ts`): `GameSettingsPanel` checkbox, target and goal-done display, winner labels, and Hitman target availability check in `configProblem`.

No blocking Phase 2 gaps found in the code. Optional/minor items to confirm before moving to Phase 3:
- No public event is emitted when a Jester/Hitman completes their goal while `endGameOnNeutralWin` is `false` (only the private `goal_completed` event). Confirm whether that silent behavior is intentional.
- `docs/ROLES.md` and `HANDOFF.md` are currently untracked in git; commit them if you want them tracked with Phase 2.
