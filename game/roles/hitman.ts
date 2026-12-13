import type { RoleDefinition } from "../types";
import { completeGoal } from "./goals";

/**
 * Neutral. At the start of the game each Hitman gets a target: any other player who is on the
 * good team or is a non-killer neutral. The Hitman wins if their target is voted out in a
 * meeting. If the target dies any other way, the Hitman becomes a Survivor.
 */
export const hitman: RoleDefinition = {
  id: "hitman",
  label: "Hitman",
  category: "neutral",
  description: "Get your target voted out. If your target dies any other way, you become a Survivor.",
  defaultCount: () => 0,

  onGameStart(ctx) {
    for (const agent of ctx.s.players.filter((p) => p.role === "hitman")) {
      const pool = ctx.s.players.filter((p) => {
        if (p.id === agent.id || !p.role) return false;
        const category = ctx.categoryOf(p.role);
        return category === "good" || category === "neutral";
      });
      if (pool.length === 0) continue; // the lobby check makes sure this cannot happen
      const target = pool[Math.floor(ctx.rng() * pool.length)];
      ctx.s.hitmanTargets[agent.id] = target.id;
      ctx.events.push({ type: "hitman_target", to: agent.id, targetId: target.id });
    }
  },

  onPlayerDied(ctx, victim, cause) {
    for (const agent of ctx.s.players) {
      if (agent.role !== "hitman" || !agent.alive) continue; // a dead Hitman cannot win or change
      if (ctx.s.hitmanTargets[agent.id] !== victim.id) continue;

      if (cause === "vote") {
        completeGoal(ctx, agent);
      } else {
        agent.role = "survivor";
        delete ctx.s.hitmanTargets[agent.id];
        ctx.events.push({ type: "role_changed", to: agent.id, role: "survivor" });
      }
    }
  },
};