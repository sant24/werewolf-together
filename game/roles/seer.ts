import type { RoleDefinition } from "../types";

/** Good. Every night the seer checks one player and learns their exact role. */
export const seer: RoleDefinition = {
  id: "seer",
  label: "Seer",
  category: "good",
  description: "Each night, learn one player's exact role.",
  defaultCount: () => 1,
  night: {
    isDone: (s, actors) => actors.every((p) => !!s.nightState.seerTargets[p.id]),
    hasActed: (s, player) => !!s.nightState.seerTargets[player.id],
  },
};