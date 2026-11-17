import type { Category, Role, RoleConfig } from "./types";

/** Pure role logic, shared by the engine (server) and the lobby screen (browser). */

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: "evil", label: "Evil" },
  { id: "neutralKiller", label: "Neutral Killer" },
  { id: "neutral", label: "Neutral" },
  { id: "good", label: "Good" },
];

/**
 * Every role in the game. To add a role: add its name to the Role type in types.ts, add an
 * entry here, then write its behaviour in engine.ts.
 */
export const ROLE_INFO: Record<Role, { label: string; category: Category }> = {
  werewolf: { label: "Werewolf", category: "evil" },
  seer: { label: "Seer", category: "good" },
  hunter: { label: "Hunter", category: "good" },
  villager: { label: "Villager", category: "good" },
};

export const ROLES = Object.keys(ROLE_INFO) as Role[];

/**
 * The order roles act at night, one role at a time. Reorder this list to change the order.
 * A role is skipped automatically when none of its players are alive, and roles that are not
 * listed (villager, hunter) have no night action.
 */
export const NIGHT_ORDER: Role[] = ["werewolf", "seer"];

export const rolesIn = (category: Category): Role[] =>
  ROLES.filter((role) => ROLE_INFO[role].category === category);

export function totalRoles(config: RoleConfig): number {
  return ROLES.reduce((sum, role) => sum + config[role], 0);
}

export function categoryTotal(config: RoleConfig, category: Category): number {
  return rolesIn(category).reduce((sum, role) => sum + config[role], 0);
}

/** Automatic split: 1 werewolf per 4 players (min 1), a seer, a hunter from 5 players. */
export function defaultConfig(playerCount: number): RoleConfig {
  const werewolf = Math.max(1, Math.floor(playerCount / 4));
  const seer = 1;
  const hunter = playerCount >= 5 ? 1 : 0;
  const villager = Math.max(0, playerCount - werewolf - seer - hunter);
  return { werewolf, seer, hunter, villager };
}

/** What is wrong with these settings for this many players, or null if they are fine. */
export function configProblem(playerCount: number, config: RoleConfig): string | null {
  const total = totalRoles(config);
  if (total !== playerCount) {
    return `Roles add up to ${total}, but there are ${playerCount} players`;
  }
  const killers = categoryTotal(config, "evil") + categoryTotal(config, "neutralKiller");
  if (killers < 1) return "Add at least 1 evil or neutral killer role";
  // If everyone were a werewolf there would be nobody left to kill and the night could never end.
  if (config.werewolf >= playerCount) return "At least one player must not be a werewolf";
  return null;
}

export function buildRoles(config: RoleConfig): Role[] {
  const roles: Role[] = [];
  for (const role of ROLES) {
    for (let i = 0; i < config[role]; i++) roles.push(role);
  }
  return roles;
}