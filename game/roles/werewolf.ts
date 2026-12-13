import type { RoleDefinition } from "../types";

/** Evil. Every night the werewolves agree on one player to kill. */
export const werewolf: RoleDefinition = {
  id: "werewolf",
  label: "Werewolf",
  category: "evil",
  description: "Each night the werewolves choose one player to kill. Evil wins when it ties or outnumbers everyone else.",
  defaultCount: (playerCount) => Math.max(1, Math.floor(playerCount / 4)),
  joinsWolfKill: true,
  night: {
    isDone: (s, actors) => actors.every((p) => !!s.nightState.wolfVotes[p.id]),
    hasActed: (s, player) => !!s.nightState.wolfVotes[player.id],
  },
};