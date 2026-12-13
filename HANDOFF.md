# Handoff

## Current task

Implementing Werewolf Online roles in 4 phases. Full spec: `docs/ROLES.md` (single source of truth).
Current phase: **Complete — all 4 phases DONE**.

## Phases
- Foundations: DONE (Seer sees exact roles, win checks in order evil → neutral → good, winners list)
- Neutral roles: DONE (Jester, Survivor, Hitman, `endGameOnNeutralWin` setting, Survivor winning alongside the winner)
- Guessers: DONE (Detective and Stalker: day actions, banked guesses, Stalker joining the wolf kill, kills counting toward Stalker guesses)
- Arsonist: DONE (douse, ignite, doused list, multi-death hunter shots, the "1 wolf + 1 Arsonist" special case)

## Rules for this work
- Work on one phase at a time. Don't implement later phases early.
- Before coding, verify the real status of the current phase from the code and git log. Don't trust this file blindly.

## Decisions made
- A dead Hitman does not win when their target is later voted out (the Hitman must be alive when the target is voted out).
- When `endGameOnNeutralWin` is `false`, a neutral win stays private until the game ends (revealed only at game end).
- Detective earns 1 guess every 2 rounds on Day 2, 4, 6, ... (uncapped banking).
- Only nightly wolf-pack kills count toward Stalker guesses (guess kills, neutral kills, and blocked kills do not).
- Guessing yourself is not allowed.
- Arsonist is capped at 1 per game, douses on odd nights (1, 3, 5, ...) or skips (no banking), and cannot douse self, dead players, or already-doused players (rejected without spending).
- Ignite is day-only (not voting or `hunterShot`), requires >= 1 living doused player, clears `doused`, counts as "any other way" for neutrals, still triggers Hunter shots, and does not count toward Stalker guesses.
- The "1 wolf + 1 Arsonist" standoff special case applies only when those 2 are the sole living players (Werewolf or Stalker + Arsonist).
