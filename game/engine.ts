import type {
  Action,
  GameEvent,
  GameState,
  NightState,
  Player,
  PlayerView,
  Role,
} from "./types";
import { ROLES, buildRoles, configProblem, defaultConfig } from "./roles";

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineError";
  }
}

export type Rng = () => number;

export interface TransitionResult {
  state: GameState;
  events: GameEvent[];
}

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 20;
const MAX_NAME_LENGTH = 20;

function fail(message: string): never {
  throw new EngineError(message);
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export function createGame(code: string, hostId: string, hostName: string): GameState {
  return {
    code,
    hostId,
    phase: "lobby",
    round: 0,
    players: [{ id: hostId, name: cleanName(hostName), role: null, alive: true }],
    nightState: emptyNight(),
    votes: {},
    hunterShot: null,
    roleConfig: null,
    winner: null,
  };
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Pure function: takes the current state and an action, returns the new state plus
 * the events to publish. Never mutates `state`. Throws EngineError on illegal actions.
 */
export function transition(
  state: GameState,
  action: Action,
  rng: Rng = Math.random,
): TransitionResult {
  const next = structuredClone(state);
  const events: GameEvent[] = [];

  switch (action.type) {
    case "join":
      join(next, action, events);
      break;
    case "leave":
      leave(next, action, events);
      break;
    case "setRoles":
      setRoles(next, action, events);
      break;
    case "start":
      start(next, action, events, rng);
      break;
    case "wolfVote":
      wolfVote(next, action, events, rng);
      break;
    case "seerAction":
      seerInspect(next, action, events, rng);
      break;
    case "hunterAction":
      hunterShoot(next, action, events);
      break;
    case "startVote":
      startVote(next, action, events);
      break;
    case "vote":
      vote(next, action, events);
      break;
  }

  return { state: next, events };
}

type OF<T extends Action["type"]> = Extract<Action, { type: T }>;

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

function join(s: GameState, a: OF<"join">, events: GameEvent[]) {
  if (s.phase !== "lobby") fail("Cannot join a game that has already started");
  if (s.players.length >= MAX_PLAYERS) fail("Cannot join a game that is full");
  if (s.players.some((p) => p.id === a.playerId)) fail("You are already in this room");

  const name = cleanName(a.name);
  if (s.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    fail("That name is already taken");
  }

  s.players.push({ id: a.playerId, name, role: null, alive: true });
  events.push({ type: "player_joined", to: "all", playerId: a.playerId, name });
}

function leave(s: GameState, a: OF<"leave">, events: GameEvent[]) {
  if (s.phase !== "lobby") fail("You cannot leave once the game has started");
  if (!s.players.some((p) => p.id === a.playerId)) fail("You are not in this room");

  s.players = s.players.filter((p) => p.id !== a.playerId);
  if (s.hostId === a.playerId) s.hostId = s.players[0]?.id ?? "";
  events.push({ type: "player_left", to: "all", playerId: a.playerId });
}

function setRoles(s: GameState, a: OF<"setRoles">, events: GameEvent[]) {
  if (s.phase !== "lobby") fail("Roles can only be changed in the lobby");
  if (a.playerId !== s.hostId) fail("Only the host can change the roles");

  const config = a.config;
  if (config) {
    for (const role of ROLES) {
      const count = config[role];
      if (!Number.isInteger(count) || count < 0 || count > MAX_PLAYERS) {
        fail(`Invalid number of ${role}s`);
      }
    }
  }
  // Whether the settings fit is checked when the game starts, because players can still join.
  s.roleConfig = config;
  events.push({ type: "roles_updated", to: "all", config });
}

function start(s: GameState, a: OF<"start">, events: GameEvent[], rng: Rng) {
  if (s.phase !== "lobby") fail("The game has already started");
  if (a.playerId !== s.hostId) fail("Only the host can start the game");
  if (s.players.length < MIN_PLAYERS) fail(`Need at least ${MIN_PLAYERS} players to start`);

  const config = s.roleConfig ?? defaultConfig(s.players.length);
  const problem = configProblem(s.players.length, config);
  if (problem) fail(`Role settings do not fit ${s.players.length} players: ${problem}`);

  const roles = shuffle(buildRoles(config), rng);
  s.players.forEach((p, i) => {
    p.role = roles[i];
  });

  const wolfIds = s.players.filter((p) => p.role === "werewolf").map((p) => p.id);
  events.push({ type: "game_started", to: "all" });
  for (const p of s.players) {
    events.push({
      type: "role_assigned",
      to: p.id,
      role: p.role as Role,
      teammates: p.role === "werewolf" ? wolfIds.filter((id) => id !== p.id) : [],
    });
  }

  beginNight(s, events);
}

// ---------------------------------------------------------------------------
// Night
// ---------------------------------------------------------------------------

function beginNight(s: GameState, events: GameEvent[]) {
  s.phase = "night";
  s.round += 1;
  s.nightState = emptyNight();
  s.votes = {};
  events.push({ type: "night_started", to: "all", round: s.round });
}

function nightActor(s: GameState, playerId: string, role: Role): Player {
  if (s.phase !== "night") fail("It is not night");
  const actor = requireAlive(s, playerId);
  if (actor.role !== role) fail(`Only the ${role} can do that`);
  return actor;
}

function wolfVote(s: GameState, a: OF<"wolfVote">, events: GameEvent[], rng: Rng) {
  nightActor(s, a.playerId, "werewolf");
  const target = requireTarget(s, a.targetId);
  if (target.role === "werewolf") fail("Werewolves cannot target each other");

  s.nightState.wolfVotes[a.playerId] = target.id; // wolves may change their vote until the night resolves
  resolveNightIfReady(s, events, rng);
}

function seerInspect(s: GameState, a: OF<"seerAction">, events: GameEvent[], rng: Rng) {
  nightActor(s, a.playerId, "seer");
  if (s.nightState.seerTargets[a.playerId]) fail("You already inspected someone tonight");
  const target = requireTarget(s, a.targetId);
  if (target.id === a.playerId) fail("You cannot inspect yourself");

  s.nightState.seerTargets[a.playerId] = target.id;
  events.push({
    type: "seer_result",
    to: a.playerId,
    targetId: target.id,
    isWerewolf: target.role === "werewolf",
  });
  resolveNightIfReady(s, events, rng);
}

/** The night ends as soon as every living werewolf and the seer (if alive) have acted. */
function resolveNightIfReady(s: GameState, events: GameEvent[], rng: Rng) {
  const wolves = alive(s, "werewolf");
  if (!wolves.every((w) => s.nightState.wolfVotes[w.id])) return;
  if (!alive(s, "seer").every((seer) => s.nightState.seerTargets[seer.id])) return;

  const counts = tally(s.nightState.wolfVotes);
  const top = topTargets(counts);
  const victimId = top[Math.floor(rng() * top.length)]; // wolf split votes: random among tied

  kill(s, victimId);
  events.push({ type: "night_result", to: "all", killedId: victimId });

  afterDeath(s, events, victimId, "day");
}

// ---------------------------------------------------------------------------
// Hunter
// ---------------------------------------------------------------------------

/**
 * Called after someone dies (night kill or vote). If the dead player is the hunter, the game
 * pauses in the "hunterShot" phase. Otherwise the game continues straight away.
 */
function afterDeath(
  s: GameState,
  events: GameEvent[],
  deadId: string | null,
  next: "day" | "night",
) {
  const dead = deadId ? s.players.find((p) => p.id === deadId) : undefined;
  if (dead?.role === "hunter") {
    // No win check yet: the hunter's shot can still change the outcome.
    s.phase = "hunterShot";
    s.hunterShot = { hunterIds: [dead.id], next };
    events.push({ type: "hunter_died", to: "all", hunterId: dead.id });
    return;
  }
  proceed(s, events, next);
}

/** Checks for a winner, otherwise moves on to the day discussion or the next night. */
function proceed(s: GameState, events: GameEvent[], next: "day" | "night") {
  if (checkWin(s, events)) return;
  if (next === "day") s.phase = "day";
  else beginNight(s, events);
}

 function hunterShoot(s: GameState, a: OF<"hunterAction">, events: GameEvent[]) {
     const pending = s.hunterShot;
     if (s.phase !== "hunterShot" || !pending) fail("No hunter is waiting to shoot");
     if (a.playerId !== pending.hunterIds[0]) fail("Only the dead hunter can shoot");
     const target = requireTarget(s, a.targetId);

     kill(s, target.id);
     events.push({ type: "hunter_shot", to: "all", hunterId: a.playerId, targetId: target.id });

     pending.hunterIds.shift();
     if (target.role === "hunter") {
       // The shot killed another hunter, who now gets a shot too.
       pending.hunterIds.push(target.id);
       events.push({ type: "hunter_died", to: "all", hunterId: target.id });
     }
     if (pending.hunterIds.length > 0) return; // the next dead hunter shoots

     s.hunterShot = null;
     proceed(s, events, pending.next);
   }

// ---------------------------------------------------------------------------
// Day and vote
// ---------------------------------------------------------------------------

/** Host moves the game from discussion to voting (any living player if the host is dead). */
function startVote(s: GameState, a: OF<"startVote">, events: GameEvent[]) {
  if (s.phase !== "day") fail("It is not the discussion phase");
  const actor = requireAlive(s, a.playerId);
  const host = s.players.find((p) => p.id === s.hostId);
  if (host?.alive && actor.id !== host.id) fail("Only the host can start the vote");

  s.phase = "vote";
  s.votes = {};
  events.push({ type: "vote_started", to: "all" });
}

function vote(s: GameState, a: OF<"vote">, events: GameEvent[]) {
  if (s.phase !== "vote") fail("It is not time to vote");
  requireAlive(s, a.playerId);
  const target = requireTarget(s, a.targetId);
  if (target.id === a.playerId) fail("You cannot vote for yourself");

  s.votes[a.playerId] = target.id; // votes may be changed until everyone has voted

  const living = s.players.filter((p) => p.alive);
  if (!living.every((p) => s.votes[p.id])) return;

  const counts = tally(s.votes);
  const top = topTargets(counts);
  const eliminatedId = top.length === 1 ? top[0] : null; // a tie eliminates nobody

  if (eliminatedId) kill(s, eliminatedId);
  events.push({ type: "vote_result", to: "all", eliminatedId, tally: counts });

  afterDeath(s, events, eliminatedId, "night");
}

// ---------------------------------------------------------------------------
// Win condition
// ---------------------------------------------------------------------------

function checkWin(s: GameState, events: GameEvent[]): boolean {
  const wolves = alive(s, "werewolf").length;
  const others = s.players.filter((p) => p.alive && p.role !== "werewolf").length;

  const winner = wolves === 0 ? "villagers" : wolves >= others ? "werewolves" : null;
  if (!winner) return false;

  s.phase = "ended";
  s.winner = winner;
  const roles: Record<string, Role> = {};
  for (const p of s.players) roles[p.id] = p.role as Role;
  events.push({ type: "game_ended", to: "all", winner, roles });
  return true;
}

// ---------------------------------------------------------------------------
// What each player is allowed to see
// ---------------------------------------------------------------------------

export function viewFor(s: GameState, viewerId: string): PlayerView {
  const me = s.players.find((p) => p.id === viewerId) ?? null;

  const canSeeRole = (p: Player) =>
    s.phase === "ended" ||
    !p.alive || // dead players' roles are revealed
    p.id === viewerId ||
    (me?.role === "werewolf" && p.role === "werewolf"); // wolves know each other

  let hasActed = false;
  if (me?.alive) {
    if (s.phase === "night") {
      if (me.role === "werewolf") hasActed = !!s.nightState.wolfVotes[me.id];
      if (me.role === "seer") hasActed = !!s.nightState.seerTargets[me.id];
    } else if (s.phase === "vote") {
      hasActed = !!s.votes[me.id];
    }
  }

  return {
    code: s.code,
    hostId: s.hostId,
    phase: s.phase,
    round: s.round,
    winner: s.winner,
    me: me ? { id: me.id, role: me.role, alive: me.alive } : null,
    players: s.players.map((p) => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      role: canSeeRole(p) ? p.role : null,
    })),
    hasActed,
    roleConfig: s.roleConfig ?? null,
    hunterShot: s.hunterShot ? { hunterId: s.hunterShot.hunterIds[0] } : null,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function emptyNight(): NightState {
  return { wolfVotes: {}, seerTargets: {} };
}

function cleanName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0) fail("Name cannot be empty");
  if (name.length > MAX_NAME_LENGTH) fail(`Name cannot be longer than ${MAX_NAME_LENGTH} characters`);
  return name;
}

function requireAlive(s: GameState, id: string): Player {
  const p = s.players.find((x) => x.id === id);
  if (!p) fail("Player not found");
  if (!p.alive) fail("Player is dead");
  return p;
}

function requireTarget(s: GameState, id: string): Player {
  const p = s.players.find((x) => x.id === id);
  if (!p) fail("Target not found");
  if (!p.alive) fail("Target is dead");
  return p;
}

function alive(s: GameState, role: Role): Player[] {
  return s.players.filter((p) => p.alive && p.role === role);
}

function kill(s: GameState, id: string) {
  const p = s.players.find((x) => x.id === id);
  if (p) p.alive = false;
}

function tally(votes: Record<string, string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const target of Object.values(votes)) counts[target] = (counts[target] ?? 0) + 1;
  return counts;
}

function topTargets(counts: Record<string, number>): string[] {
  const max = Math.max(...Object.values(counts));
  return Object.keys(counts).filter((id) => counts[id] === max);
}

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}