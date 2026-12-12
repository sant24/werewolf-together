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
});

describe("neutral wins", () => {
  it("end the game only when the host chose so", () => {
    const base = gameWith([["werewolf", true], ["villager", true], ["villager", true], ["jester", false]]);
    expect(findWinner({ ...base, neutralWinners: ["p3"] })).toBeNull();
    expect(findWinner({ ...base, neutralWinners: ["p3"], settings: { endGameOnNeutralWin: true } })).toBe("neutral");
    expect(findWinner({ ...base, neutralWinners: [], settings: { endGameOnNeutralWin: true } })).toBeNull();
  });

  it("are checked after evil but before good", () => {
    const settings = { endGameOnNeutralWin: true };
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
});