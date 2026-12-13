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
    isDone: (s, actors) => {
      if (actors.length === 0) return true;
      if (!actors.every((p) => Object.prototype.hasOwnProperty.call(s.nightState.wolfVotes, p.id))) {
        return false;
      }
      const counts: Record<string, number> = {};
      for (const p of actors) {
        const key = s.nightState.wolfVotes[p.id] ?? "__SKIP__";
        counts[key] = (counts[key] ?? 0) + 1;
      }
      const max = Math.max(...Object.values(counts));
      return Object.values(counts).filter((n) => n === max).length === 1;
    },
    hasActed: (s, player) => Object.prototype.hasOwnProperty.call(s.nightState.wolfVotes, player.id),
  },
};