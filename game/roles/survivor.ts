import type { RoleDefinition } from "../types";

/** Neutral. Wins if still alive when the game ends, whoever wins (see win-conditions.ts). */
export const survivor: RoleDefinition = {
  id: "survivor",
  label: "Survivor",
  category: "neutral",
  description: "You win if you are alive when the game ends, whichever side wins.",
  defaultCount: () => 0,
};