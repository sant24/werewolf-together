import type { RoleDefinition } from "../types";

/** Evil. Joins the nightly wolf kill and earns 1 banked guess per 2 successful nightly wolf kills. */
export const stalker: RoleDefinition = {
  id: "stalker",
  label: "Stalker",
  category: "evil",
  description:
    "Joins the nightly wolf kill. Earns 1 guess per 2 nightly wolf kills to guess a player's exact role during the day.",
  defaultCount: () => 0,
  joinsWolfKill: true,
  canGuess: true,
};
