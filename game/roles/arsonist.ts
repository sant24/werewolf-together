import type { RoleDefinition } from "../types";

/**
 * Neutral Killer. At most 1 per game. Douses one living player on odd nights (1, 3, 5, ...)
 * or skips dousing; ignites during the day to kill all living doused players at once.
 */
export const arsonist: RoleDefinition = {
  id: "arsonist",
  label: "Arsonist",
  category: "neutralKiller",
  description:
    "On nights 1, 3, 5, ... douse one player (or skip). During the day, ignite to kill all doused players at once.",
  defaultCount: () => 0,
  night: {
    isDone: (s, actors) => {
      if (s.round % 2 === 0) return true; // even nights: no douse, skip cleanly like an absent role
      return actors.every((p) => {
        if (Object.prototype.hasOwnProperty.call(s.nightState.arsonistTargets, p.id)) return true;
        const hasTarget = s.players.some(
          (other) => other.alive && other.id !== p.id && !s.doused.includes(other.id),
        );
        return !hasTarget;
      });
    },
    hasActed: (s, player) =>
      Object.prototype.hasOwnProperty.call(s.nightState.arsonistTargets, player.id),
  },
  onPlayerDied(ctx, victim) {
    if (ctx.s.doused.includes(victim.id)) {
      ctx.s.doused = ctx.s.doused.filter((id) => id !== victim.id);
    }
  },
};
