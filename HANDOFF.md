# Handoff

## Current task

Implementing Werewolf Online roles in 4 phases. Full spec: `docs/ROLES.md` (single source of truth).
Current phase: **Phase 3 — Guessers**.

## Phases
- Foundations: DONE (Seer sees exact roles, win checks in order evil → neutral → good, winners list)
- Neutral roles: DONE (Jester, Survivor, Hitman, `endGameOnNeutralWin` setting, Survivor winning alongside the winner)
- Guessers: CURRENT (Detective and Stalker: day actions, banked guesses, Stalker joining the wolf kill, kills counting toward Stalker guesses)
- Arsonist: not started (douse, ignite, doused list, multi-death hunter shots, the "1 wolf + 1 Arsonist" special case)

## Rules for this work
- Work on one phase at a time. Don't implement later phases early.
- Before coding, verify the real status of the current phase from the code and git log. Don't trust this file blindly.

## Decisions made
- A dead Hitman does not win when their target is later voted out (the Hitman must be alive when the target is voted out).
- When `endGameOnNeutralWin` is `false`, a neutral win stays private until the game ends (revealed only at game end).
