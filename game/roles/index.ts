import type { Category, Role, RoleConfig, RoleDefinition } from "../types";
import { arsonist } from "./arsonist";
import { detective } from "./detective";
import { hitman } from "./hitman";
import { hunter } from "./hunter";
import { jester } from "./jester";
import { seer } from "./seer";
import { stalker } from "./stalker";
import { survivor } from "./survivor";
import { villager } from "./villager";
import { werewolf } from "./werewolf";

/**
 * Everything else imports roles from here. To add a role: add its name to the Role type in
 * types.ts, create its file in this folder, then import it and add it to this list.
 * The order below is the order the lobby shows them in.
 */
const DEFINITIONS: RoleDefinition[] = [
  werewolf,
  stalker,
  arsonist,
  seer,
  hunter,
  detective,
  villager,
  jester,
  hitman,
  survivor,
];

export const ROLE_INFO = Object.fromEntries(DEFINITIONS.map((d) => [d.id, d])) as Record<
  Role,
  RoleDefinition
>;

export const ROLES: Role[] = DEFINITIONS.map((d) => d.id);

/** The four groups roles are sorted into in the lobby. */
export const CATEGORIES: { id: Category; label: string }[] = [
  { id: "evil", label: "Evil" },
  { id: "neutralKiller", label: "Neutral Killer" },
  { id: "neutral", label: "Neutral" },
  { id: "good", label: "Good" },
];

/**
 * The order roles act at night, one role at a time. Reorder this list to change the order.
 * A role is skipped automatically when none of its players are alive, and roles without a
 * night ability (villager, hunter) are not listed.
 */
export const NIGHT_ORDER: Role[] = ["werewolf", "seer", "arsonist"];

export const categoryOf = (role: Role): Category => ROLE_INFO[role].category;

export const isWolfPack = (role: Role): boolean => !!ROLE_INFO[role].joinsWolfKill;

export const rolesIn = (category: Category): Role[] =>
  ROLES.filter((role) => categoryOf(role) === category);

// ---------------------------------------------------------------------------
// Role counts chosen by the host
// ---------------------------------------------------------------------------

export function totalRoles(config: RoleConfig): number {
  return ROLES.reduce((sum, role) => sum + config[role], 0);
}

export function categoryTotal(config: RoleConfig, category: Category): number {
  return rolesIn(category).reduce((sum, role) => sum + config[role], 0);
}

/** The automatic split: each role says how many it wants, the filler role takes the rest. */
export function defaultConfig(playerCount: number): RoleConfig {
  const config = {} as RoleConfig;
  let used = 0;
  for (const role of ROLES) {
    const def = ROLE_INFO[role];
    config[role] = def.fillsRemainder ? 0 : (def.defaultCount?.(playerCount) ?? 0);
    used += config[role];
  }
  const filler = ROLES.find((role) => ROLE_INFO[role].fillsRemainder);
  if (filler) config[filler] = Math.max(0, playerCount - used);
  return config;
}

/** What is wrong with these settings for this many players, or null if they are fine. */
export function configProblem(playerCount: number, config: RoleConfig): string | null {
  const total = totalRoles(config);
  if (total !== playerCount) {
    return `Roles add up to ${total}, but there are ${playerCount} players`;
  }
  if (config.arsonist > 1) return "At most 1 Arsonist is allowed";
  const killers = categoryTotal(config, "evil") + categoryTotal(config, "neutralKiller");
  if (killers < 1) return "Add at least 1 evil or neutral killer role";
  // If everyone were in the wolf pack there would be nobody left to kill and the night could never end.
  const wolfPackCount = ROLES.filter(isWolfPack).reduce((sum, r) => sum + config[r], 0);
  if (wolfPackCount >= playerCount) return "At least one player must not be on the wolf team";
  // Each Hitman needs someone else to target: a good player or a non-killer neutral.
  const targets = categoryTotal(config, "good") + categoryTotal(config, "neutral");
  if (config.hitman > 0 && targets < 2) return "The Hitman needs a good or neutral player to target";
  return null;
}

export function buildRoles(config: RoleConfig): Role[] {
  const roles: Role[] = [];
  for (const role of ROLES) {
    for (let i = 0; i < config[role]; i++) roles.push(role);
  }
  return roles;
}