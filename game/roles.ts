import type { Role, RoleConfig } from "./types";

/** Pure role logic, shared by the engine (server) and the lobby screen (browser). */

/** Automatic split: 1 werewolf per 4 players (min 1), a seer, and a hunter from 5 players. */
export function defaultConfig(playerCount: number): RoleConfig {
  return {
    werewolves: Math.max(1, Math.floor(playerCount / 4)),
    seer: true,
    hunter: playerCount >= 5,
  };
}

/** What is wrong with these settings for this many players, or null if they are fine. */
export function configProblem(playerCount: number, config: RoleConfig): string | null {
  if (!Number.isInteger(config.werewolves) || config.werewolves < 1) {
    return "There must be at least 1 werewolf";
  }
  const special = config.werewolves + (config.seer ? 1 : 0) + (config.hunter ? 1 : 0);
  if (special > playerCount) return "Too many roles for this number of players";
  if (config.werewolves * 2 >= playerCount) {
    return "There must be fewer werewolves than other players";
  }
  return null;
}

/** How many of each role the game will have. Villagers fill every remaining place. */
export function roleCounts(playerCount: number, config: RoleConfig | null) {
  const c = config ?? defaultConfig(playerCount);
  const seer = c.seer ? 1 : 0;
  const hunter = c.hunter ? 1 : 0;
  return {
    werewolves: c.werewolves,
    seer,
    hunter,
    villagers: Math.max(0, playerCount - c.werewolves - seer - hunter),
  };
}

export function buildRoles(playerCount: number, config: RoleConfig | null): Role[] {
  const counts = roleCounts(playerCount, config);
  const roles: Role[] = [];
  for (let i = 0; i < counts.werewolves; i++) roles.push("werewolf");
  for (let i = 0; i < counts.seer; i++) roles.push("seer");
  for (let i = 0; i < counts.hunter; i++) roles.push("hunter");
  for (let i = 0; i < counts.villagers; i++) roles.push("villager");
  return roles;
}