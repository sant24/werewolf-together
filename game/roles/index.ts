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

/**
 * Who has won right now, or null if the game goes on. The checks run in a fixed order and the
 * first match wins: evil, then neutral, then good. Neutral win conditions and the special
 * "1 werewolf vs 1 Arsonist" case are added here together with those roles.
 */
export function findWinner(s: GameState): Team | null {
  if (evilWins(s)) return "evil";
  // neutral win conditions go here
  if (goodWins(s)) return "good";
  return null;
}
