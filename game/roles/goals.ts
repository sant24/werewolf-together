import type { HookContext, Player } from "../types";

/**
 * Marks a neutral player (Jester, Hitman) as having completed their goal. They win, and
 * whether the game also ends is up to the host's endGameOnNeutralWin setting.
 */
export function completeGoal(ctx: HookContext, player: Player): void {
  if (!player.role) return;
  if (!ctx.s.neutralWinners.includes(player.id)) {
    ctx.s.neutralWinners.push(player.id);
    ctx.events.push({ type: "goal_completed", to: player.id, role: player.role });
  }
}
