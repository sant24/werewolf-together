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
 * Who has won right now, or null if the game goes on. The checks run in a fixed order and the
 * first match wins: evil, then neutral, then good. The "1 werewolf vs 1 Arsonist" special case
 * is added here together with the Arsonist.
 */
export function findWinner(s: GameState): Team | null {
  if (evilWins(s)) return "evil";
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
  if (team !== "neutral") {
    for (const p of s.players) if (p.role && categoryOf(p.role) === team) ids.add(p.id);
  }
  for (const id of s.neutralWinners ?? []) ids.add(id);
  for (const p of s.players) if (p.alive && p.role === "survivor") ids.add(p.id);
  return [...ids];
}