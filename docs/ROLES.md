WEREWOLF ONLINE: ROLE DEFINITIONS

PHASES
- night: wolf kill, Seer check, Arsonist douse
- night step timeouts: wolf kill = 60s (if wolves don't finish voting in
  time, their votes are discarded and nobody is killed that night);
  Seer check = 30s (no inspection); Arsonist douse = 30s (treated as
  skipping dousing, no douse banked). Timeouts emit no public step events.
- day (discussion): guesses and ignite allowed
- voting: no guesses, no ignite. A tie means nobody is voted out; go to night
- hunter_shot (sub-phase): pauses the current phase and the game
  returns to it after the shot (timer paused too)

CATEGORIES: Good, Evil, Neutral Killer, Neutral

GOOD
- Villager: no ability
- Seer: night action, check one player, sees their EXACT role
- Hunter: when they die (any cause), they shoot one player
- Detective (guesser): day action. Earns 1 guess every 2 rounds (on Day 2,
  4, 6, ...), banking is uncapped. Guess a living player's role (any role):
  correct = target dies, wrong = Detective dies. Can guess teammates, but
  guessing yourself is not allowed. Multiple guesses per day are allowed,
  one by one; a guesser continues only after a correct guess.

EVIL
- Werewolf: joins the nightly wolf kill
- Stalker: a Werewolf with an extra ability. Earns 1 guess per 2 successful
  evil-team kills (only nightly wolf-pack kills count; guess kills, neutral
  kills, and blocked kills don't count). Same guess rules as the Detective,
  can guess teammates (not yourself), banking uncapped.

NEUTRAL KILLER
- Arsonist: at most 1 per game. Douse one living player at night on
  Night 1, then every 2nd night (1, 3, 5, ...); unused douses do not
  bank. Cannot douse yourself or a dead player; dousing an already-doused
  player is rejected and not spent. Ignite during the day only (never
  during voting or the Hunter pause); requires at least one living doused
  player, kills all living doused players at once, and clears the doused
  list afterward. Doused players are not told, the game tracks the list
  privately. A doused player who dies another way is removed from the
  list. Ignite counts as "any other way" for neutrals (an ignited Jester
  does not win; a Hitman whose target is ignited becomes a Survivor), a
  Hunter killed by ignite still shoots, and ignite kills do not count
  toward Stalker guesses. No way to learn who the wolves are.

NEUTRAL
- Jester: wins only by being voted out in a meeting
- Hitman: assigned a target (good or non-killer neutral) at start. Wins
  if the target is voted out in a meeting. If the target dies any other
  way, the Hitman becomes a Survivor. The Hitman must be alive when the
  target is voted out.
- Survivor: wins if alive when the game ends, whoever wins

GUESS / KILL INTERACTIONS
- A correctly guessed Hunter dies and still gets their shot
- Ignite can kill the Hunter too (shots resolve one after another)
- If a guess target is already dead, the guess is rejected and not spent
- The day continues no matter what happens to a guesser

WIN CHECK ORDER: evil -> neutral -> good (first match wins)
- Evil (Werewolves + Stalker): living evil count >= all other living players
- Arsonist: wins if alone, or only Survivors remain with them, or their
  count >= all other living players
- Good: all killing roles outside the good team are eliminated
  (Werewolf-type roles including Stalker, plus Arsonist)
- Special case: applies only when the only living players are exactly 1
  wolf-pack member (Werewolf or Stalker) and the Arsonist. In that state,
  neither the evil win nor the Arsonist win triggers, even though both
  would match on count. Go to day/voting. If the wolf was doused, the
  Arsonist ignites and wins. Otherwise a tie vote and then night, where
  the wolf kills the Arsonist and wins.
- Jester and Hitman win on completing their goal. Whether the game then
  ends is a host setting: endGameOnNeutralWin (suggested default: false).
  If endGameOnNeutralWin is false, the neutral win is revealed only at game end.
- Survivor wins alongside whoever wins if alive at the end
