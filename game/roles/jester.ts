import type { RoleDefinition } from "../types";
import { completeGoal } from "./goals";

/** Neutral. Wins only by being voted out in a meeting (dying any other way does not count). */
export const jester: RoleDefinition = {
  id: "jester",
  label: "Jester",
  category: "neutral",
  description: "You win only if the town votes you out. Dying any other way does not count.",
  defaultCount: () => 0,
  onPlayerDied(ctx, victim, cause) {
    if (victim.role === "jester" && cause === "vote") completeGoal(ctx, victim);
  },
};