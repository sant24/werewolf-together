import type { RoleDefinition } from "../types";

/** Good. No night action, but when the hunter dies (any cause) they shoot one player. */
export const hunter: RoleDefinition = {
  id: "hunter",
  label: "Hunter",
  category: "good",
  defaultCount: (playerCount) => (playerCount >= 5 ? 1 : 0),
  shootsOnDeath: true,
};