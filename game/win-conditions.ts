import type { Category, GameState, Player, Team } from "./types";
import { categoryOf } from "./roles";

/** Living players whose role belongs to this category. */
function aliveIn(s: GameState, category: Category): Player[] {
  return s.players.filter((p) => p.alive && p.role !== null && categoryOf(p.role) === category);
}

/** Evil wins when the living evil players are at least as many as everyone else still alive. */
function evilWins(s: GameState): boolean {
  const evil = aliveIn(s, "evil").length;
  const others = s.players.filter((p) => p.alive).length - evil;
  return evil > 0 && evil >= others;
}

/** True only when the only living players are 1 wolf-pack member (Werewolf/Stalker) and 1 Arsonist. */
function isWolfArsonistStandoff(s: GameState): boolean {
  const living = s.players.filter((p) => p.alive);
  return (
    living.length === 2 &&
    aliveIn(s, "evil").length === 1 &&
    aliveIn(s, "neutralKiller").length === 1
  );
}

/** Arsonist wins if alone, only Survivors remain with them, or their count >= all other living players. */
function arsonistWins(s: GameState): boolean {
  const living = s.players.filter((p) => p.alive);
  const arsonists = aliveIn(s, "neutralKiller").length;
  if (arsonists === 0) return false;
  const others = living.filter((p) => p.role === null || categoryOf(p.role) !== "neutralKiller");
  if (others.length === 0) return true;
  if (others.every((p) => p.role === "survivor")) return true;
  return arsonists >= others.length;
}

/** Good wins when no killer is left outside the good team (evil players and neutral killers). */
function goodWins(s: GameState): boolean {
  return aliveIn(s, "evil").length === 0 && aliveIn(s, "neutralKiller").length === 0;
}

/** A Jester or Hitman has finished their goal and the host chose to end the game when that happens. */
function neutralWins(s: GameState): boolean {
  const ends = s.settings?.endGameOnNeutralWin ?? false;
  return ends && (s.neutralWinners?.length ?? 0) > 0;
}

/**
 * Who has won right now, or null if the game goes on. Checks run in fixed order and the first
 * match wins: evil, then arsonist, then neutral, then good. In the "1 wolf + 1 Arsonist"
 * standoff, neither evil nor arsonist wins automatically so the game goes to day/voting.
 */
export function findWinner(s: GameState): Team | null {
  if (isWolfArsonistStandoff(s)) {
    return neutralWins(s) ? "neutral" : null;
  }
  if (evilWins(s)) return "evil";
  if (arsonistWins(s)) return "arsonist";
  if (neutralWins(s)) return "neutral";
  if (goodWins(s)) return "good";
  return null;
}

/**
 * Everyone who wins when the game ends for `team`: that team's players (dead or alive), every
 * neutral player who completed their goal earlier, and every Survivor still alive.
 */
export function winnersFor(s: GameState, team: Team): string[] {
  const ids = new Set<string>();
  if (team === "arsonist") {
    for (const p of s.players) if (p.role && categoryOf(p.role) === "neutralKiller") ids.add(p.id);
  } else if (team !== "neutral") {
    for (const p of s.players) if (p.role && categoryOf(p.role) === team) ids.add(p.id);
  }
  for (const id of s.neutralWinners ?? []) ids.add(id);
  for (const p of s.players) if (p.alive && p.role === "survivor") ids.add(p.id);
  return [...ids];
}