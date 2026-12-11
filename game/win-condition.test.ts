import { describe, it, expect } from "vitest";
import { createGame } from "./engine";
import { findWinner } from "./win-conditions";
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