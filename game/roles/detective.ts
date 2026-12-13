import type { RoleDefinition } from "../types";

/** Good. Day action: earns 1 banked guess on Day 2, 4, 6, ... to guess a player's exact role. */
export const detective: RoleDefinition = {
  id: "detective",
  label: "Detective",
  category: "good",
  description:
    "Earns 1 guess on Day 2, 4, 6, ... During the day, guess a player's exact role: right kills them, wrong kills you.",
  defaultCount: () => 0,
  canGuess: true,
};
