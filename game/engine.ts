import type {
  Action,
  GameEvent,
  GameState,
  DeathCause,
  GameSettings,
  HookContext,
  NightState,
  Player,
  PlayerView,
  Rng,
  Role,
  RoleConfig,
} from "./types";
import {
  NIGHT_ORDER,
  ROLES,
  ROLE_INFO,
  buildRoles,
  categoryOf,
  configProblem,
  defaultConfig,
  isWolfPack,
} from "./roles";
import { findWinner, winnersFor } from "./win-conditions";

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineError";
  }
}

export type { Rng } from "./types";

export interface TransitionResult {
  state: GameState;
  events: GameEvent[];
}

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 20;
export const WOLF_STEP_TIMEOUT_MS = 60_000;
export const NIGHT_STEP_TIMEOUT_MS = 30_000;
export const VOTE_TIMEOUT_MS = 60_000;
export const HUNTER_SHOT_TIMEOUT_MS = 45_000;
export const DEFAULT_DAY_DURATION_SECONDS = 300;
export const MIN_DAY_DURATION_SECONDS = 15;
export const MAX_DAY_DURATION_SECONDS = 1800;
const SKIP_VOTE = "skip";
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
    startVoteVotes: [],
    voteStartedAt: null,
    dayStartedAt: null,
    dayPausedAt: null,
    hunterShot: null,
    roleConfig: null,
    settings: { endGameOnNeutralWin: false, dayDurationSeconds: DEFAULT_DAY_DURATION_SECONDS },
    hitmanTargets: {},
    neutralWinners: [],
    doused: [],
    guesses: {},
    evilKills: 0,
    dayGrantRound: 0,
    winner: null,
    winners: [],
  };
}

/** Fills in fields added in newer versions so rooms already stored in Redis keep working. */
export function normalizeState(raw: GameState): GameState {
  const roleConfig = raw.roleConfig
    ? (Object.fromEntries(ROLES.map((role) => [role, raw.roleConfig?.[role] ?? 0])) as RoleConfig)
    : null;
  const finiteNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const rawDuration = raw.settings?.dayDurationSeconds;
  const dayDurationSeconds =
    typeof rawDuration === "number" &&
    Number.isInteger(rawDuration) &&
    rawDuration >= MIN_DAY_DURATION_SECONDS &&
    rawDuration <= MAX_DAY_DURATION_SECONDS
      ? rawDuration
      : DEFAULT_DAY_DURATION_SECONDS;
  return {
    ...raw,
    nightState: {
      step: raw.nightState?.step ?? 0,
      wolfVotes: raw.nightState?.wolfVotes ?? {},
      wolfTied: !!raw.nightState?.wolfTied,
      seerTargets: raw.nightState?.seerTargets ?? {},
      arsonistTargets: raw.nightState?.arsonistTargets ?? {},
      stepStartedAt: finiteNum(raw.nightState?.stepStartedAt),
    },
    votes: raw.votes ?? {},
    startVoteVotes: Array.isArray(raw.startVoteVotes) ? raw.startVoteVotes : [],
    voteStartedAt: finiteNum(raw.voteStartedAt),
    dayStartedAt: finiteNum(raw.dayStartedAt),
    dayPausedAt: finiteNum(raw.dayPausedAt),
    hunterShot: raw.hunterShot
      ? {
          hunterIds: Array.isArray(raw.hunterShot.hunterIds) ? raw.hunterShot.hunterIds : [],
          next: raw.hunterShot.next === "night" ? "night" : "day",
          shotStartedAt: finiteNum(raw.hunterShot.shotStartedAt),
        }
      : null,
    roleConfig,
    settings: {
      endGameOnNeutralWin: raw.settings?.endGameOnNeutralWin ?? false,
      dayDurationSeconds,
    },
    hitmanTargets: raw.hitmanTargets ?? {},
    neutralWinners: raw.neutralWinners ?? [],
    doused: Array.isArray(raw.doused) ? raw.doused : [],
    guesses: raw.guesses ?? {},
    evilKills: typeof raw.evilKills === "number" && Number.isFinite(raw.evilKills) ? raw.evilKills : 0,
    dayGrantRound:
      typeof raw.dayGrantRound === "number" && Number.isFinite(raw.dayGrantRound) ? raw.dayGrantRound : 0,
    winner: raw.winner ?? null,
    winners: raw.winners ?? [],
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
  now: number = Date.now(),
): TransitionResult {
  const next = normalizeState(structuredClone(state));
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
    case "setSettings":
      setSettings(next, action, events);
      break;
    case "start":
      start(next, action, events, rng, now);
      break;
    case "wolfVote":
      wolfVote(next, action, events, rng, now);
      break;
    case "seerAction":
      seerInspect(next, action, events, rng, now);
      break;
    case "douse":
      arsonistDouse(next, action, events, rng, now);
      break;
    case "ignite":
      arsonistIgnite(next, action, events, rng, now);
      break;
    case "hunterAction":
      hunterShoot(next, action, events, rng, now);
      break;
    case "guess":
      guess(next, action, events, rng, now);
      break;
    case "startVote":
      startVote(next, action, events, now);
      break;
    case "vote":
      vote(next, action, events, rng, now);
      break;
    case "returnToLobby":
      returnToLobby(next, action, events);
      break;
  }

  return { state: next, events };
}

/** Timeout in ms for a night step: 60s for the wolf step, 30s for Seer and Arsonist. */
export function nightStepTimeoutMs(role: Role): number {
  return role === "werewolf" ? WOLF_STEP_TIMEOUT_MS : NIGHT_STEP_TIMEOUT_MS;
}

/** True when the current night step has exceeded its timeout. */
export function isNightStepTimedOut(state: GameState, now: number = Date.now()): boolean {
  if (state.phase !== "night") return false;
  const startedAt = state.nightState?.stepStartedAt;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return false;
  const role = NIGHT_ORDER[state.nightState.step];
  if (!role) return false;
  return now - startedAt >= nightStepTimeoutMs(role);
}

/** True when the voting phase has exceeded VOTE_TIMEOUT_MS. */
export function isVoteTimedOut(state: GameState, now: number = Date.now()): boolean {
  if (state.phase !== "vote") return false;
  const startedAt = state.voteStartedAt;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return false;
  return now - startedAt >= VOTE_TIMEOUT_MS;
}

/** True when the current hunter shot has exceeded HUNTER_SHOT_TIMEOUT_MS. */
export function isHunterShotTimedOut(state: GameState, now: number = Date.now()): boolean {
  if (state.phase !== "hunterShot") return false;
  const startedAt = state.hunterShot?.shotStartedAt;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return false;
  return now - startedAt >= HUNTER_SHOT_TIMEOUT_MS;
}

/** True when day discussion has exceeded settings.dayDurationSeconds (while not paused). */
export function isDayTimedOut(state: GameState, now: number = Date.now()): boolean {
  if (state.phase !== "day") return false;
  if (typeof state.dayPausedAt === "number" && Number.isFinite(state.dayPausedAt)) return false;
  const startedAt = state.dayStartedAt;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return false;
  const durationSeconds = state.settings?.dayDurationSeconds ?? DEFAULT_DAY_DURATION_SECONDS;
  return now - startedAt >= durationSeconds * 1000;
}

/** True when the current night step, day discussion, voting phase, or hunter shot has exceeded its timeout. */
export function isTimedOut(state: GameState, now: number = Date.now()): boolean {
  return (
    isNightStepTimedOut(state, now) ||
    isDayTimedOut(state, now) ||
    isVoteTimedOut(state, now) ||
    isHunterShotTimedOut(state, now)
  );
}

/**
 * If the current phase timeout has expired, advances the game:
 * - Hunter shot timeout: skips the AFK hunter and either starts a fresh 45s for the next hunter or proceeds.
 * - Day timeout: starts voting automatically.
 * - Wolf step timeout: resolves using votes already cast (unique top target killed; tie/no kill/empty -> no kill).
 * - Seer/Arsonist timeout: treated as skipping without emitting public step events.
 * - Vote timeout: resolves using ballots cast so far.
 */
export function advanceIfTimedOut(
  state: GameState,
  now: number = Date.now(),
  rng: Rng = Math.random,
): TransitionResult | null {
  const next = normalizeState(structuredClone(state));
  const events: GameEvent[] = [];

  if (isHunterShotTimedOut(next, now) && next.hunterShot) {
    const pending = next.hunterShot;
    pending.hunterIds.shift();
    if (pending.hunterIds.length > 0 && next.players.some((p) => p.alive)) {
      pending.shotStartedAt = now;
      return { state: next, events };
    }
    next.hunterShot = null;
    proceed(next, events, pending.next, rng, now);
    return { state: next, events };
  }

  if (isDayTimedOut(next, now)) {
    openVotingPhase(next, events, now);
    return { state: next, events };
  }

  if (isVoteTimedOut(next, now)) {
    resolveVote(next, events, rng, now);
    return { state: next, events };
  }

  if (!isNightStepTimedOut(next, now)) return null;

  const role = NIGHT_ORDER[next.nightState.step];
  if (role === "werewolf") {
    next.nightState.wolfTied = false; // resolveNight uses whatever wolfVotes were already cast
    next.nightState.step += 1;
    advanceNight(next, events, rng, true, now);
  } else if (role === "arsonist") {
    for (const p of nightActors(next, "arsonist")) {
      if (!Object.prototype.hasOwnProperty.call(next.nightState.arsonistTargets, p.id)) {
        next.nightState.arsonistTargets[p.id] = null;
      }
    }
    advanceNight(next, events, rng, false, now);
  } else {
    next.nightState.step += 1;
    advanceNight(next, events, rng, true, now);
  }
  return { state: next, events };
}

/** True if `playerId` is allowed to vote/retract to start voting right now. */
export function canStartVote(state: GameState, playerId: string): boolean {
  if (state.phase !== "day") return false;
  return !!state.players.find((p) => p.id === playerId)?.alive;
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
  if (s.phase !== "lobby" && s.phase !== "ended") fail("You cannot leave while a game is in progress");
  if (!s.players.some((p) => p.id === a.playerId)) fail("You are not in this room");

  s.players = s.players.filter((p) => p.id !== a.playerId);
  if (s.hostId === a.playerId) s.hostId = s.players[0]?.id ?? "";
  events.push({ type: "player_left", to: "all", playerId: a.playerId });
}

/** After a game ends, the host puts everyone back in the lobby (players and role settings are kept). */
function returnToLobby(s: GameState, a: OF<"returnToLobby">, events: GameEvent[]) {
  if (s.phase !== "ended") fail("The game is not over yet");
  if (a.playerId !== s.hostId) fail("Only the host can return to the lobby");

  s.phase = "lobby";
  s.round = 0;
  s.winner = null;
  s.winners = [];
  s.hitmanTargets = {};
  s.neutralWinners = [];
  s.doused = [];
  s.guesses = {};
  s.evilKills = 0;
  s.dayGrantRound = 0;
  s.votes = {};
  s.startVoteVotes = [];
  s.voteStartedAt = null;
  s.dayStartedAt = null;
  s.dayPausedAt = null;
  s.hunterShot = null;
  s.nightState = emptyNight();
  for (const p of s.players) {
    p.role = null;
    p.alive = true;
  }
  events.push({ type: "returned_to_lobby", to: "all" });
}

function setSettings(s: GameState, a: OF<"setSettings">, events: GameEvent[]) {
  if (s.phase !== "lobby") fail("Settings can only be changed in the lobby");
  if (a.playerId !== s.hostId) fail("Only the host can change the settings");
  if (
    typeof a.settings.endGameOnNeutralWin !== "boolean" ||
    !Number.isInteger(a.settings.dayDurationSeconds) ||
    a.settings.dayDurationSeconds < MIN_DAY_DURATION_SECONDS ||
    a.settings.dayDurationSeconds > MAX_DAY_DURATION_SECONDS
  ) {
    fail("Invalid settings");
  }

  const settings: GameSettings = {
    endGameOnNeutralWin: a.settings.endGameOnNeutralWin,
    dayDurationSeconds: a.settings.dayDurationSeconds,
  };
  s.settings = settings;
  events.push({ type: "settings_updated", to: "all", settings });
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

function start(s: GameState, a: OF<"start">, events: GameEvent[], rng: Rng, now: number) {
  if (s.phase !== "lobby") fail("The game has already started");
  if (a.playerId !== s.hostId) fail("Only the host can start the game");
  if (s.players.length < MIN_PLAYERS) fail(`Need at least ${MIN_PLAYERS} players to start`);

  const config = s.roleConfig ?? defaultConfig(s.players.length);
  const problem = configProblem(s.players.length, config);
  if (problem) fail(`Role settings do not fit ${s.players.length} players: ${problem}`);

  s.hitmanTargets = {};
  s.neutralWinners = [];
  s.doused = [];
  s.guesses = {};
  s.evilKills = 0;
  s.dayGrantRound = 0;
  s.winner = null;
  s.winners = [];
  s.startVoteVotes = [];
  s.voteStartedAt = null;
  s.dayStartedAt = null;
  s.dayPausedAt = null;

  const roles = shuffle(buildRoles(config), rng);
  s.players.forEach((p, i) => {
    p.role = roles[i];
  });

  const wolfIds = s.players.filter((p) => p.role && isWolfPack(p.role)).map((p) => p.id);
  events.push({ type: "game_started", to: "all" });
  for (const p of s.players) {
    events.push({
      type: "role_assigned",
      to: p.id,
      role: p.role as Role,
      teammates: p.role && isWolfPack(p.role) ? wolfIds.filter((id) => id !== p.id) : [],
    });
  }

  for (const role of ROLES) ROLE_INFO[role].onGameStart?.(makeContext(s, events, rng));

  beginNight(s, events, rng, now);
}

// ---------------------------------------------------------------------------
// Night
// ---------------------------------------------------------------------------

function beginNight(s: GameState, events: GameEvent[], rng: Rng, now: number) {
  s.phase = "night";
  s.round += 1;
  s.nightState = emptyNight();
  s.votes = {};
  s.startVoteVotes = [];
  s.voteStartedAt = null;
  s.dayStartedAt = null;
  s.dayPausedAt = null;
  events.push({ type: "night_started", to: "all", round: s.round });
  advanceNight(s, events, rng, true, now); // open the first turn (skipping roles nobody plays)
}

function nightActor(s: GameState, playerId: string, role: Role): Player {
  if (s.phase !== "night") fail("It is not night");
  const actor = requireAlive(s, playerId);
  const allowed = role === "werewolf" ? !!actor.role && isWolfPack(actor.role) : actor.role === role;
  if (!allowed) fail(`Only the ${role} can do that`);
  if (NIGHT_ORDER[s.nightState.step] !== role) fail(`It is not the ${role}'s turn`);
  return actor;
}

function wolfVote(s: GameState, a: OF<"wolfVote">, events: GameEvent[], rng: Rng, now: number) {
  nightActor(s, a.playerId, "werewolf");
  if (a.targetId !== null) {
    const target = requireTarget(s, a.targetId);
    if (target.role && isWolfPack(target.role)) fail("Werewolves cannot target each other");
    s.nightState.wolfVotes[a.playerId] = target.id;
  } else {
    s.nightState.wolfVotes[a.playerId] = null; // "no kill"
  }

  const pack = nightActors(s, "werewolf");
  const allVoted = pack.every((p) => Object.prototype.hasOwnProperty.call(s.nightState.wolfVotes, p.id));
  const top = topTargets(tallyVotes(s.nightState.wolfVotes));
  const tied = allVoted && top.length > 1;
  s.nightState.wolfTied = tied;

  // Only living wolf-pack members ever receive live wolf votes or tie notices.
  for (const wolf of pack) {
    events.push({
      type: "wolf_votes_updated",
      to: wolf.id,
      wolfVotes: { ...s.nightState.wolfVotes },
      tied,
    });
    if (tied) events.push({ type: "wolf_vote_tied", to: wolf.id });
  }

  advanceNight(s, events, rng, false, now);
}

function seerInspect(s: GameState, a: OF<"seerAction">, events: GameEvent[], rng: Rng, now: number) {
  nightActor(s, a.playerId, "seer");
  if (s.nightState.seerTargets[a.playerId]) fail("You already inspected someone tonight");
  const target = requireTarget(s, a.targetId);
  if (target.id === a.playerId) fail("You cannot inspect yourself");

  s.nightState.seerTargets[a.playerId] = target.id;
  events.push({
    type: "seer_result",
    to: a.playerId,
    targetId: target.id,
    role: target.role as Role,
  });
  advanceNight(s, events, rng, false, now);
}

function arsonistDouse(s: GameState, a: OF<"douse">, events: GameEvent[], rng: Rng, now: number) {
  nightActor(s, a.playerId, "arsonist");
  if (s.round % 2 === 0) fail("You can only douse on odd nights");
  if (Object.prototype.hasOwnProperty.call(s.nightState.arsonistTargets, a.playerId)) {
    fail("You already acted tonight");
  }
  s.doused ??= [];

  if (a.targetId === null) {
    s.nightState.arsonistTargets[a.playerId] = null;
    advanceNight(s, events, rng, false, now);
    return;
  }

  const target = requireTarget(s, a.targetId);
  if (target.id === a.playerId) fail("You cannot douse yourself");
  if (s.doused.includes(target.id)) fail("That player is already doused");

  s.nightState.arsonistTargets[a.playerId] = target.id;
  s.doused.push(target.id);
  events.push({ type: "doused", to: a.playerId, targetId: target.id });
  advanceNight(s, events, rng, false, now);
}

/** Living players acting during `role`'s night turn (wolf-pack roles share the werewolf turn). */
function nightActors(s: GameState, role: Role): Player[] {
  return role === "werewolf"
    ? s.players.filter((p) => p.alive && !!p.role && isWolfPack(p.role))
    : alive(s, role);
}

/** True when every living player of this role has finished their night action. */
function roleDone(s: GameState, role: Role): boolean {
  const night = ROLE_INFO[role].night;
  return night ? night.isDone(s, nightActors(s, role)) : true; // roles without a night ability never hold up the night
}

/**
 * Moves the night on to the next role in NIGHT_ORDER that still has someone to act (roles
 * nobody plays are skipped). After the last role, the night resolves. The players whose turn
 * begins get a private "night_turn" event so their screen updates straight away.
 */
function advanceNight(s: GameState, events: GameEvent[], rng: Rng, announce = false, now: number = Date.now()) {
  const from = s.nightState.step;
  while (s.nightState.step < NIGHT_ORDER.length && roleDone(s, NIGHT_ORDER[s.nightState.step])) {
    s.nightState.step += 1;
  }

  if (s.nightState.step >= NIGHT_ORDER.length) {
    s.nightState.stepStartedAt = null;
    resolveNight(s, events, rng, now);
    return;
  }
  if (announce || s.nightState.step !== from) {
    s.nightState.stepStartedAt = now;
    for (const player of nightActors(s, NIGHT_ORDER[s.nightState.step])) {
      events.push({ type: "night_turn", to: player.id });
    }
  }
}

function resolveNight(s: GameState, events: GameEvent[], rng: Rng, now: number) {
  const top = topTargets(tallyVotes(s.nightState.wolfVotes));
  const winner = top.length === 1 ? top[0] : null; // ties or empty votes mean no kill
  const victimId = winner && winner !== SKIP_VOTE ? winner : null;

  const killed = victimId ? killPlayer(s, victimId, "night", events, rng) : false;
  if (killed) recordEvilKill(s);
  events.push({ type: "night_result", to: "all", killedId: killed ? victimId : null });

  afterDeaths(s, events, killed && victimId ? [victimId] : [], "day", rng, now);
}

// ---------------------------------------------------------------------------
// Hunter
// ---------------------------------------------------------------------------

/**
 * Called after one or more players die (night kill, vote, guess, or ignite). If any dead
 * player is a hunter, the game pauses in "hunterShot" and resolves their shots one by one.
 */
function afterDeaths(
  s: GameState,
  events: GameEvent[],
  deadIds: string[],
  next: "day" | "night",
  rng: Rng,
  now: number,
) {
  const deadSet = new Set(deadIds);
  const hunterIds = s.players
    .filter((p) => deadSet.has(p.id) && p.role && ROLE_INFO[p.role].shootsOnDeath)
    .map((p) => p.id);

  if (hunterIds.length > 0 && s.players.some((p) => p.alive)) {
    // No win check yet: the hunter shots can still change the outcome.
    if (s.phase === "day" && s.dayStartedAt !== null && s.dayPausedAt === null) {
      s.dayPausedAt = now;
    }
    s.phase = "hunterShot";
    s.hunterShot = { hunterIds, next, shotStartedAt: now };
    for (const hunterId of hunterIds) events.push({ type: "hunter_died", to: "all", hunterId });
    return;
  }
  proceed(s, events, next, rng, now);
}

/** Checks for a winner, otherwise moves on to the day discussion or the next night. */
function proceed(s: GameState, events: GameEvent[], next: "day" | "night", rng: Rng, now: number) {
  if (checkWin(s, events)) return;
  if (next === "day") beginDay(s, events, now);
  else beginNight(s, events, rng, now);
}

/** Strict majority of living players required to start voting. */
function startVoteNeeded(s: GameState): number {
  return Math.floor(s.players.filter((p) => p.alive).length / 2) + 1;
}

function pruneStartVotes(s: GameState): string[] {
  const living = new Set(s.players.filter((p) => p.alive).map((p) => p.id));
  s.startVoteVotes = (s.startVoteVotes ?? []).filter((id) => living.has(id));
  return s.startVoteVotes;
}

function openVotingPhase(s: GameState, events: GameEvent[], now: number) {
  s.phase = "vote";
  s.votes = {};
  s.startVoteVotes = [];
  s.voteStartedAt = now;
  s.dayStartedAt = null;
  s.dayPausedAt = null;
  events.push({ type: "vote_started", to: "all" });
}

/**
 * Enters day discussion. On a new round, starts the day timer, grants Detectives a guess (even
 * rounds), and clears startVoteVotes. When returning to the same day after a daytime death, resumes
 * any hunterShot pause without resetting elapsed time and re-checks if remaining start-vote ballots
 * now reach strict majority.
 */
function beginDay(s: GameState, events: GameEvent[], now: number) {
  s.phase = "day";
  s.voteStartedAt = null;
  s.guesses ??= {};
  const granted = s.dayGrantRound ?? 0;
  if (granted < s.round) {
    s.dayGrantRound = s.round;
    s.dayStartedAt = now;
    s.dayPausedAt = null;
    s.startVoteVotes = [];
    if (s.round % 2 === 0) {
      for (const p of alive(s, "detective")) {
        s.guesses[p.id] = (s.guesses[p.id] ?? 0) + 1;
      }
    }
    return;
  }

  if (s.dayPausedAt !== null) {
    const pausedMs = Math.max(0, now - s.dayPausedAt);
    if (s.dayStartedAt !== null) s.dayStartedAt += pausedMs;
    s.dayPausedAt = null;
  }

  const votes = pruneStartVotes(s);
  if (votes.length >= startVoteNeeded(s)) {
    openVotingPhase(s, events, now);
  }
}

/** Counts a successful nightly wolf-pack kill and awards living Stalkers a guess every 2 kills. */
function recordEvilKill(s: GameState) {
  s.evilKills = (s.evilKills ?? 0) + 1;
  s.guesses ??= {};
  if (s.evilKills % 2 === 0) {
    for (const p of alive(s, "stalker")) {
      s.guesses[p.id] = (s.guesses[p.id] ?? 0) + 1;
    }
  }
}

function hunterShoot(s: GameState, a: OF<"hunterAction">, events: GameEvent[], rng: Rng, now: number) {
  const pending = s.hunterShot;
  if (s.phase !== "hunterShot" || !pending) fail("No hunter is waiting to shoot");
  if (a.playerId !== pending.hunterIds[0]) fail("Only the dead hunter can shoot");
  const target = requireTarget(s, a.targetId);

  killPlayer(s, target.id, "hunter", events, rng);
  events.push({ type: "hunter_shot", to: "all", hunterId: a.playerId, targetId: target.id });

  pending.hunterIds.shift();
  if (target.role && ROLE_INFO[target.role].shootsOnDeath) {
    // The shot killed another hunter, who now gets a shot too.
    pending.hunterIds.push(target.id);
    events.push({ type: "hunter_died", to: "all", hunterId: target.id });
  }
  if (pending.hunterIds.length > 0 && s.players.some((p) => p.alive)) {
    pending.shotStartedAt = now; // the next dead hunter gets a fresh 45s
    return;
  }

  s.hunterShot = null;
  proceed(s, events, pending.next, rng, now);
}

// ---------------------------------------------------------------------------
// Day and vote
// ---------------------------------------------------------------------------

/** Arsonist ignites during the day, killing all living doused players at once and clearing doused. */
function arsonistIgnite(s: GameState, a: OF<"ignite">, events: GameEvent[], rng: Rng, now: number) {
  if (s.phase !== "day") fail("You can only ignite during the day");
  const actor = requireAlive(s, a.playerId);
  if (actor.role !== "arsonist") fail("Only the arsonist can ignite");
  s.doused ??= [];

  const livingDoused = s.doused.filter((id) => s.players.some((p) => p.id === id && p.alive));
  if (livingDoused.length === 0) fail("Nobody living is doused");

  s.doused = [];
  const killedIds: string[] = [];
  for (const id of livingDoused) {
    if (killPlayer(s, id, "ignite", events, rng)) killedIds.push(id);
  }
  events.push({ type: "ignite_result", to: "all", killedIds });
  afterDeaths(s, events, killedIds, "day", rng, now);
}

/** Guesser (Detective or Stalker) guesses a living player's exact role during the day. */
function guess(s: GameState, a: OF<"guess">, events: GameEvent[], rng: Rng, now: number) {
  if (s.phase !== "day") fail("Guesses are only allowed during the day");
  const guesser = requireAlive(s, a.playerId);
  if (!guesser.role || !ROLE_INFO[guesser.role].canGuess) fail("Your role cannot guess");
  s.guesses ??= {};
  if ((s.guesses[guesser.id] ?? 0) < 1) fail("You have no guesses available");
  if (!ROLES.includes(a.role)) fail("Invalid role");

  const target = requireTarget(s, a.targetId); // checked before spending the guess
  if (target.id === guesser.id) fail("You cannot guess yourself");

  s.guesses[guesser.id] -= 1;
  const correct = target.role === a.role;
  const victimId = correct ? target.id : guesser.id;
  killPlayer(s, victimId, "guess", events, rng);
  if (correct) {
    events.push({
      type: "guess_result",
      to: "all",
      guesserId: guesser.id,
      targetId: target.id,
      guessedRole: a.role,
      correct: true,
    });
    afterDeaths(s, events, [target.id], "day", rng, now);
  } else {
    events.push({
      type: "guess_result",
      to: "all",
      guesserId: guesser.id,
      correct: false,
    });
    proceed(s, events, "day", rng, now);
  }
}

/** Living players vote (or retract) to start voting; a strict majority opens the vote. */
function startVote(s: GameState, a: OF<"startVote">, events: GameEvent[], now: number) {
  if (s.phase !== "day") fail("It is not the discussion phase");
  requireAlive(s, a.playerId);
  if (!canStartVote(s, a.playerId)) fail("You cannot start the vote right now");

  const votes = pruneStartVotes(s);
  if (a.retract) {
    s.startVoteVotes = votes.filter((id) => id !== a.playerId);
  } else if (!votes.includes(a.playerId)) {
    votes.push(a.playerId);
  }

  const needed = startVoteNeeded(s);
  if (s.startVoteVotes.length >= needed) {
    openVotingPhase(s, events, now);
  } else {
    events.push({ type: "start_vote_updated", to: "all", count: s.startVoteVotes.length, needed });
  }
}

function vote(s: GameState, a: OF<"vote">, events: GameEvent[], rng: Rng, now: number) {
  if (s.phase !== "vote") fail("It is not time to vote");
  requireAlive(s, a.playerId);
  if (a.targetId !== null) {
    const target = requireTarget(s, a.targetId);
    if (target.id === a.playerId) fail("You cannot vote for yourself");
    s.votes[a.playerId] = target.id; // votes may be changed until everyone has voted
  } else {
    s.votes[a.playerId] = null; // skip ballot for "nobody"
  }

  const living = s.players.filter((p) => p.alive);
  if (!living.every((p) => Object.prototype.hasOwnProperty.call(s.votes, p.id))) return;

  resolveVote(s, events, rng, now);
}

function resolveVote(s: GameState, events: GameEvent[], rng: Rng, now: number) {
  s.voteStartedAt = null;
  const counts = tallyVotes(s.votes);
  const top = topTargets(counts);
  const winner = top.length === 1 ? top[0] : null; // if skip ties or beats top player, nobody is voted out
  const eliminatedId = winner && winner !== SKIP_VOTE ? winner : null;

  if (eliminatedId) killPlayer(s, eliminatedId, "vote", events, rng);
  events.push({ type: "vote_result", to: "all", eliminatedId, tally: counts });

  afterDeaths(s, events, eliminatedId ? [eliminatedId] : [], "night", rng, now);
}

// ---------------------------------------------------------------------------
// Win condition
// ---------------------------------------------------------------------------

/** Ends the game if someone has won (the rules are in win-conditions.ts). */
function checkWin(s: GameState, events: GameEvent[]): boolean {
  const winner = findWinner(s);
  if (!winner) return false;

  s.phase = "ended";
  s.winner = winner;
  s.winners = winnersFor(s, winner);
  s.voteStartedAt = null;
  s.dayStartedAt = null;
  s.dayPausedAt = null;
  s.startVoteVotes = [];

  const roles: Record<string, Role> = {};
  for (const p of s.players) roles[p.id] = p.role as Role;
  events.push({ type: "game_ended", to: "all", winner, winners: s.winners, roles });
  return true;
}

// ---------------------------------------------------------------------------
// What each player is allowed to see
// ---------------------------------------------------------------------------

export function viewFor(state: GameState, viewerId: string): PlayerView {
  const s = normalizeState(state);
  const me = s.players.find((p) => p.id === viewerId) ?? null;

  const canSeeRole = (p: Player) =>
    s.phase === "ended" ||
    !p.alive || // dead players' roles are revealed
    p.id === viewerId ||
    (!!me?.role && isWolfPack(me.role) && !!p.role && isWolfPack(p.role)); // wolf pack knows each other

  const myNightRole = me?.role ? (isWolfPack(me.role) ? "werewolf" : me.role) : null;

  let hasActed = false;
  if (me?.alive) {
    if (s.phase === "night") {
      const night = myNightRole ? ROLE_INFO[myNightRole].night : undefined;
      if (night) hasActed = night.hasActed(s, me);
    } else if (s.phase === "vote") {
      hasActed = Object.prototype.hasOwnProperty.call(s.votes, me.id);
    }
  }

  const myNightTurn =
    s.phase === "night" && !!me?.alive && !!myNightRole && NIGHT_ORDER[s.nightState.step] === myNightRole;
  const isLivingWolf = !!me?.alive && !!me.role && isWolfPack(me.role);
  const livingIds = new Set(s.players.filter((p) => p.alive).map((p) => p.id));
  const validStartVotes = (s.startVoteVotes ?? []).filter((id) => livingIds.has(id));

  return {
    code: s.code,
    hostId: s.hostId,
    phase: s.phase,
    round: s.round,
    winner: s.winner,
    winners: s.winners ?? [],
    me: me ? { id: me.id, role: me.role, alive: me.alive } : null,
    players: s.players.map((p) => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      role: canSeeRole(p) ? p.role : null,
    })),
    hasActed,
    myNightTurn,
    roleConfig: s.roleConfig ?? null,
    settings: s.settings ?? { endGameOnNeutralWin: false, dayDurationSeconds: DEFAULT_DAY_DURATION_SECONDS },
    myTargetId: (me?.role === "hitman" ? s.hitmanTargets?.[me.id] : undefined) ?? null,
    myGoalDone: !!me && (s.neutralWinners ?? []).includes(me.id),
    myGuesses: me?.alive ? (s.guesses?.[me.id] ?? 0) : 0,
    myDoused: me?.role === "arsonist" ? [...s.doused] : [],
    wolfVotes: isLivingWolf && s.phase === "night" ? { ...s.nightState.wolfVotes } : {},
    wolfTied: isLivingWolf && s.phase === "night" && !!s.nightState.wolfTied,
    startVoteCount: validStartVotes.length,
    startVoteNeeded: startVoteNeeded(s),
    iVotedToStart: !!me && validStartVotes.includes(me.id),
    canStartVote: !!me && canStartVote(s, me.id),
    dayStartedAt: s.phase === "day" && s.dayPausedAt === null ? s.dayStartedAt : null,
    voteStartedAt: s.phase === "vote" ? s.voteStartedAt : null,
    nightStepDeadline:
      myNightTurn && s.nightState.stepStartedAt !== null
        ? {
            startedAt: s.nightState.stepStartedAt,
            durationMs: nightStepTimeoutMs(NIGHT_ORDER[s.nightState.step]),
          }
        : null,
    hunterShot: s.hunterShot
      ? { hunterId: s.hunterShot.hunterIds[0], shotStartedAt: s.hunterShot.shotStartedAt }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function emptyNight(): NightState {
  return { step: 0, wolfVotes: {}, wolfTied: false, seerTargets: {}, arsonistTargets: {}, stepStartedAt: null };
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

function makeContext(s: GameState, events: GameEvent[], rng: Rng): HookContext {
  return { s, events, rng, categoryOf };
}

/** Kills a player, then lets every role react to the death (Jester win, Hitman target, ...). */
function killPlayer(s: GameState, id: string, cause: DeathCause, events: GameEvent[], rng: Rng): boolean {
  const victim = s.players.find((x) => x.id === id);
  if (!victim || !victim.alive) return false;
  victim.alive = false;
  s.startVoteVotes = (s.startVoteVotes ?? []).filter((pid) => pid !== victim.id);
  for (const role of ROLES) ROLE_INFO[role].onPlayerDied?.(makeContext(s, events, rng), victim, cause);
  return true;
}

function tallyVotes(votes: Record<string, string | null>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const target of Object.values(votes)) {
    const key = target ?? SKIP_VOTE;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function topTargets(counts: Record<string, number>): string[] {
  const values = Object.values(counts);
  if (values.length === 0) return [];
  const max = Math.max(...values);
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