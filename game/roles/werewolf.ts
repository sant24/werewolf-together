import type { RoleDefinition } from "../types";

/** Evil. Every night the werewolves agree on one player to kill. */
export const werewolf: RoleDefinition = {
  id: "werewolf",
  label: "Werewolf",
  category: "evil",
  defaultCount: (playerCount) => Math.max(1, Math.floor(playerCount / 4)),
  night: {
    isDone: (s, actors) => actors.every((p) => !!s.nightState.wolfVotes[p.id]),
    hasActed: (s, player) => !!s.nightState.wolfVotes[player.id],
  },
};
