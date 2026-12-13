import { describe, it, expect } from "vitest";
import { createGame } from "./engine";
import { findWinner, winnersFor } from "./win-conditions";
import type { GameState, Role } from "./types";

/** A game in progress with these players: [role, alive]. */
function gameWith(players: [Role, boolean][]): GameState {
  return {
    ...createGame("ABCD", "p0", "Host"),
    phase: "day",
    players: players.map(([role, alive], i) => ({ id: `p${i}`, name: `P${i}`, role, alive })),
  };
}

describe("findWinner", () => {
  it("is null while both sides are still in the game", () => {
    expect(findWinner(gameWith([["werewolf", true], ["villager", true], ["villager", true]]))).toBeNull();
  });

  it("gives evil the win when it ties everyone else", () => {
    expect(findWinner(gameWith([["werewolf", true], ["villager", true], ["seer", false]]))).toBe("evil");
  });

  it("gives good the win when no evil player is left", () => {
    expect(findWinner(gameWith([["werewolf", false], ["villager", true], ["seer", true]]))).toBe("good");
  });

  it("does not count dead players", () => {
    const s = gameWith([["werewolf", true], ["werewolf", false], ["villager", true], ["villager", true]]);
    expect(findWinner(s)).toBeNull();
  });

  it("counts Stalkers toward evil and blocks good until all Stalkers are eliminated", () => {
    // 1 werewolf + 1 stalker vs 2 villagers -> evil ties everyone else and wins
    expect(findWinner(gameWith([["werewolf", true], ["stalker", true], ["villager", true], ["villager", true]]))).toBe("evil");
    // 0 werewolves + 1 stalker vs 2 villagers -> game goes on (good has not won yet)
    expect(findWinner(gameWith([["werewolf", false], ["stalker", true], ["villager", true], ["villager", true]]))).toBeNull();
    // 1 stalker vs 1 villager -> stalker alone ties and wins for evil
    expect(findWinner(gameWith([["werewolf", false], ["stalker", true], ["villager", true]]))).toBe("evil");
    // 0 werewolves + 0 living stalkers -> good wins
    expect(findWinner(gameWith([["werewolf", false], ["stalker", false], ["villager", true], ["detective", true]]))).toBe("good");
  });

  it("handles Arsonist win conditions, check order, and the 1-wolf + 1-Arsonist standoff", () => {
    // Win order evil -> arsonist -> neutral -> good: 2 wolves + Arsonist + Villager (2 >= 2) -> evil
    expect(
      findWinner(
        gameWith([
          ["werewolf", true],
          ["werewolf", true],
          ["arsonist", true],
          ["villager", true],
        ]),
      ),
    ).toBe("evil");
    // Arsonist alone -> arsonist
    expect(findWinner(gameWith([["arsonist", true], ["werewolf", false], ["villager", false]]))).toBe("arsonist");
    // Arsonist + only Survivors -> arsonist
    expect(
      findWinner(gameWith([["arsonist", true], ["survivor", true], ["survivor", true], ["villager", false]])),
    ).toBe("arsonist");
    // Arsonist >= all other living (1 vs 1 villager) -> arsonist
    expect(findWinner(gameWith([["arsonist", true], ["villager", true], ["werewolf", false]]))).toBe("arsonist");
    // Arsonist < others (1 vs 2 villagers) -> game goes on (good does not win)
    expect(findWinner(gameWith([["arsonist", true], ["villager", true], ["villager", true]]))).toBeNull();
    // Standoff special case: 1 werewolf + 1 arsonist -> null
    expect(findWinner(gameWith([["werewolf", true], ["arsonist", true], ["villager", false]]))).toBeNull();
    // Standoff special case: 1 stalker + 1 arsonist -> null
    expect(findWinner(gameWith([["stalker", true], ["arsonist", true], ["villager", false]]))).toBeNull();
    // 1 wolf + 1 arsonist + 1 survivor -> NOT standoff (1 < 2 for both sides), game continues
    expect(findWinner(gameWith([["werewolf", true], ["arsonist", true], ["survivor", true]]))).toBeNull();
  });
});

describe("neutral wins", () => {
  it("end the game only when the host chose so", () => {
    const base = gameWith([["werewolf", true], ["villager", true], ["villager", true], ["jester", false]]);
    expect(findWinner({ ...base, neutralWinners: ["p3"] })).toBeNull();
    expect(findWinner({ ...base, neutralWinners: ["p3"], settings: { endGameOnNeutralWin: true, dayDurationSeconds: 300 } })).toBe("neutral");
    expect(findWinner({ ...base, neutralWinners: [], settings: { endGameOnNeutralWin: true, dayDurationSeconds: 300 } })).toBeNull();
  });

  it("are checked after evil but before good", () => {
    const settings = { endGameOnNeutralWin: true, dayDurationSeconds: 300 };
    const evilLeads = gameWith([["werewolf", true], ["villager", true], ["jester", false]]);
    expect(findWinner({ ...evilLeads, neutralWinners: ["p2"], settings })).toBe("evil");

    const noEvil = gameWith([["werewolf", false], ["villager", true], ["jester", false]]);
    expect(findWinner({ ...noEvil, neutralWinners: ["p2"], settings })).toBe("neutral");
  });
});

describe("winnersFor", () => {
  const game = gameWith([["werewolf", true], ["seer", false], ["survivor", true], ["survivor", false], ["jester", false]]);

  it("lists the team, completed neutral goals and living survivors", () => {
    const winners = winnersFor({ ...game, neutralWinners: ["p4"] }, "evil");
    expect(winners.sort()).toEqual(["p0", "p2", "p4"]);
  });

  it("lists only neutral winners and living survivors when a neutral ends the game", () => {
    expect(winnersFor({ ...game, neutralWinners: ["p4"] }, "neutral").sort()).toEqual(["p2", "p4"]);
  });

  it("includes Stalkers (living or dead) in winnersFor when evil wins", () => {
    const withStalker = gameWith([
      ["werewolf", true],
      ["stalker", false],
      ["villager", false],
      ["survivor", true],
    ]);
    expect(winnersFor(withStalker, "evil").sort()).toEqual(["p0", "p1", "p3"]);
  });

  it("lists the Arsonist, completed neutral goals, and living Survivors when Arsonist wins", () => {
    const withArsonist = gameWith([
      ["arsonist", true],
      ["survivor", true],
      ["survivor", false],
      ["jester", false],
      ["werewolf", false],
    ]);
    expect(winnersFor({ ...withArsonist, neutralWinners: ["p3"] }, "arsonist").sort()).toEqual(["p0", "p1", "p3"]);
  });
});