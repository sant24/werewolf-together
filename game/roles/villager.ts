import type { RoleDefinition } from "../types";

/** Good. No ability: takes every place the other roles leave open. */
export const villager: RoleDefinition = {
  id: "villager",
  label: "Villager",
  category: "good",
  fillsRemainder: true,
};