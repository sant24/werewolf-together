import { describe, it, expect } from "vitest";
import {
  CATEGORIES,
  NIGHT_ORDER,
  ROLES,
  ROLE_INFO,
  buildRoles,
  configProblem,
  defaultConfig,
  rolesIn,
  totalRoles,
} from "./index";

describe("role registry", () => {
  it("lists every role once, filed under the right name", () => {
    expect(new Set(ROLES).size).toBe(ROLES.length);
    for (const role of ROLES) expect(ROLE_INFO[role].id).toBe(role);
  });

  it("puts every role in one of the four categories", () => {
    const known = CATEGORIES.map((c) => c.id);
    for (const role of ROLES) expect(known).toContain(ROLE_INFO[role].category);
    expect(CATEGORIES.flatMap((c) => rolesIn(c.id)).sort()).toEqual([...ROLES].sort());
  });

  it("has exactly one filler role, and it is the villager", () => {
    const fillers = ROLES.filter((role) => ROLE_INFO[role].fillsRemainder);
    expect(fillers).toEqual(["villager"]);
  });

  it("gives every role a description for the player", () => {
    for (const role of ROLES) expect(ROLE_INFO[role].description.length).toBeGreaterThan(10);
  });

  it("files the neutral roles under Neutral", () => {
    expect(rolesIn("neutral").sort()).toEqual(["hitman", "jester", "survivor"]);
  });

  it("files detective under Good, stalker under Evil, and arsonist under Neutral Killer", () => {
    expect(rolesIn("good")).toContain("detective");
    expect(rolesIn("evil")).toContain("stalker");
    expect(rolesIn("neutralKiller")).toContain("arsonist");
  });

  it("rejects a room where wolf-pack roles (werewolves + stalkers) fill every seat or with >1 Arsonist", () => {
    const base = {
      werewolf: 0,
      stalker: 0,
      arsonist: 0,
      seer: 0,
      hunter: 0,
      detective: 0,
      villager: 0,
      jester: 0,
      hitman: 0,
      survivor: 0,
    };
    expect(configProblem(4, { ...base, werewolf: 2, stalker: 2 })).toMatch(/not be on the wolf team/);
    expect(configProblem(4, { ...base, stalker: 4 })).toMatch(/not be on the wolf team/);
    expect(configProblem(4, { ...base, arsonist: 2, villager: 2 })).toMatch(/At most 1 Arsonist/);
  });

  it("only puts roles with a night ability in the night order", () => {
    for (const role of NIGHT_ORDER) expect(ROLE_INFO[role].night).toBeDefined();
    for (const role of ROLES) {
      if (ROLE_INFO[role].night) expect(NIGHT_ORDER).toContain(role);
    }
  });
});

describe("automatic role split", () => {
  it("is valid for every allowed number of players", () => {
    for (let n = 4; n <= 20; n++) {
      const config = defaultConfig(n);
      expect(totalRoles(config)).toBe(n);
      expect(configProblem(n, config)).toBeNull();
      expect(buildRoles(config)).toHaveLength(n);
    }
  });

  it("matches the usual split, with no neutral roles", () => {
    const none = { arsonist: 0, detective: 0, stalker: 0, jester: 0, hitman: 0, survivor: 0 };
    expect(defaultConfig(4)).toEqual({ werewolf: 1, seer: 1, hunter: 0, villager: 2, ...none });
    expect(defaultConfig(8)).toEqual({ werewolf: 2, seer: 1, hunter: 1, villager: 4, ...none });
  });
});