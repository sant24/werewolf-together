import { describe, it, expect } from "vitest";
import {
  advanceIfTimedOut,
  canStartVote,
  createGame,
  isDayTimedOut,
  isHunterShotTimedOut,
  isNightStepTimedOut,
  isVoteTimedOut,
  transition,
  viewFor,
  EngineError,
  DEFAULT_DAY_DURATION_SECONDS,
  HUNTER_SHOT_TIMEOUT_MS,
  NIGHT_STEP_TIMEOUT_MS,
  VOTE_TIMEOUT_MS,
  WOLF_STEP_TIMEOUT_MS,
} from "./engine";
import type { Action, GameState, Role, RoleConfig } from "./types";
import { NIGHT_ORDER, configProblem, defaultConfig } from "./roles";

const rng = () => 0; // deterministic

/** Zero of every role; spread it and set the counts you want. */
const NO_ROLES: RoleConfig = {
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

function step(state: GameState, action: Action) {
  return transition(state, action, rng);
}

/** Creates a room with n players (p0 is host) and starts the game. */
function startedGame(n: number): GameState {
  let s = createGame("ABCD", "p0", "Player0");
  for (let i = 1; i < n; i++) {
    s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
  }
  return step(s, { type: "start", playerId: "p0" }).state;
}

/** Like startedGame, but the host sets role settings first. */
function startedWith(n: number, config: RoleConfig | null): GameState {
  let s = createGame("ABCD", "p0", "Player0");
  for (let i = 1; i < n; i++) {
    s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
  }
  s = step(s, { type: "setRoles", playerId: "p0", config }).state;
  return step(s, { type: "start", playerId: "p0" }).state;
}

/** Id of the nth living player with this role. */
const idOf = (s: GameState, role: Role, nth = 0) =>
  s.players.filter((p) => p.role === role && p.alive)[nth].id;

/** Plays night 1: the wolf kills `victim`, the seer inspects the wolf. */
function playNight(s: GameState, victim: string) {
  const wolf = idOf(s, "werewolf");
  const seer = idOf(s, "seer");
  s = step(s, { type: "wolfVote", playerId: wolf, targetId: victim }).state;
  return step(s, { type: "seerAction", playerId: seer, targetId: wolf });
}

/** 4-player night 1: wolf kills the villager. Alive afterwards: wolf, seer, one villager. */
function finishNightOne(s: GameState) {
  const wolf = idOf(s, "werewolf");
  const seer = idOf(s, "seer");
  const victim = idOf(s, "villager", 0);
  return { s: playNight(s, victim).state, wolf, seer, victim };
}

function openVote(s: GameState) {
  for (const p of s.players.filter((x) => x.alive)) {
    if (s.phase === "vote") break;
    s = step(s, { type: "startVote", playerId: p.id }).state;
  }
  return s;
}

/** Every living player votes for `target`, except `target` itself who votes for `fallback`. */
function everyoneVotes(s: GameState, target: string, fallback: string) {
  for (const p of s.players.filter((x) => x.alive)) {
    s = step(s, { type: "vote", playerId: p.id, targetId: p.id === target ? fallback : target }).state;
  }
  return s;
}

describe("lobby", () => {
  it("rejects duplicate names and double joins", () => {
    const s = createGame("ABCD", "p0", "Ann");
    expect(() => step(s, { type: "join", playerId: "p1", name: "ann" })).toThrow(EngineError);
    expect(() => step(s, { type: "join", playerId: "p0", name: "Bob" })).toThrow(EngineError);
  });

  it("only lets the host start, and needs at least 4 players", () => {
    let s = createGame("ABCD", "p0", "A");
    s = step(s, { type: "join", playerId: "p1", name: "B" }).state;
    s = step(s, { type: "join", playerId: "p2", name: "C" }).state;
    expect(() => step(s, { type: "start", playerId: "p0" })).toThrow(/at least 4/);
    s = step(s, { type: "join", playerId: "p3", name: "D" }).state;
    expect(() => step(s, { type: "start", playerId: "p1" })).toThrow(/host/);
    expect(step(s, { type: "start", playerId: "p0" }).state.phase).toBe("night");
  });

  it("does not mutate the input state", () => {
    const s = createGame("ABCD", "p0", "A");
    step(s, { type: "join", playerId: "p1", name: "B" });
    expect(s.players).toHaveLength(1);
  });
});

describe("role assignment", () => {
  it("4 players: 1 werewolf, 1 seer, 2 villagers, no hunter", () => {
    const s = startedGame(4);
    const count = (r: Role) => s.players.filter((p) => p.role === r).length;
    expect(count("werewolf")).toBe(1);
    expect(count("seer")).toBe(1);
    expect(count("villager")).toBe(2);
    expect(count("hunter")).toBe(0);
  });

  it("8 players: 2 werewolves plus a hunter", () => {
    const s = startedGame(8);
    expect(s.players.filter((p) => p.role === "werewolf")).toHaveLength(2);
    expect(s.players.filter((p) => p.role === "hunter")).toHaveLength(1);
  });

  it("sends each player exactly one private role event", () => {
    let s = createGame("ABCD", "p0", "A");
    for (let i = 1; i < 4; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `N${i}` }).state;
    const { events } = step(s, { type: "start", playerId: "p0" });
    const roleEvents = events.filter((e) => e.type === "role_assigned");
    expect(roleEvents).toHaveLength(4);
    expect(new Set(roleEvents.map((e) => e.to)).size).toBe(4);
  });
});

describe("role settings", () => {
  const count = (s: GameState, r: Role) => s.players.filter((p) => p.role === r).length;
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  /** A lobby with n players where the host has set `config`, ready for a start attempt. */
  function lobbyWith(n: number, config: RoleConfig | null): GameState {
    let s = createGame("ABCD", "p0", "Player0");
    for (let i = 1; i < n; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
    return step(s, { type: "setRoles", playerId: "p0", config }).state;
  }

  it("lets only the host change them, and only in the lobby", () => {
    let s = createGame("ABCD", "p0", "A");
    s = step(s, { type: "join", playerId: "p1", name: "B" }).state;
    const config = full({ werewolf: 1, villager: 3 });
    expect(() => step(s, { type: "setRoles", playerId: "p1", config })).toThrow(/host/);
    expect(() => step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: -1 }) })).toThrow(/Invalid number/);

    const res = step(s, { type: "setRoles", playerId: "p0", config });
    expect(res.state.roleConfig).toEqual(config);
    expect(res.events.find((e) => e.type === "roles_updated")).toBeDefined();
    expect(viewFor(res.state, "p1").roleConfig).toEqual(config);

    const started = startedGame(4);
    expect(() => step(started, { type: "setRoles", playerId: "p0", config })).toThrow(/lobby/);
  });

  it("uses the host's custom split when the game starts", () => {
    const s = startedWith(8, full({ werewolf: 3, villager: 5 }));
    expect(count(s, "werewolf")).toBe(3);
    expect(count(s, "seer")).toBe(0);
    expect(count(s, "hunter")).toBe(0);
    expect(count(s, "villager")).toBe(5);
  });

  it("can switch back to automatic", () => {
    const s = startedWith(8, null);
    expect(count(s, "werewolf")).toBe(2);
    expect(count(s, "seer")).toBe(1);
    expect(count(s, "hunter")).toBe(1);
    expect(count(s, "villager")).toBe(4);
  });

  it("refuses to start when the roles do not add up to the number of players", () => {
    const s = lobbyWith(4, full({ werewolf: 1, villager: 2 }));
    expect(() => step(s, { type: "start", playerId: "p0" })).toThrow(/add up to 3/);
  });

  it("refuses to start without an evil or neutral killer role", () => {
    const s = lobbyWith(4, full({ seer: 1, villager: 3 }));
    expect(() => step(s, { type: "start", playerId: "p0" })).toThrow(/at least 1 evil/);
  });

  it("refuses to start when everyone would be a werewolf", () => {
    const s = lobbyWith(4, full({ werewolf: 4 }));
    expect(() => step(s, { type: "start", playerId: "p0" })).toThrow(/not be on the wolf team/);
  });

  it("a game without a seer ends the night as soon as the werewolf has voted", () => {
    const s = startedWith(5, full({ werewolf: 1, villager: 4 }));
    const res = step(s, { type: "wolfVote", playerId: idOf(s, "werewolf"), targetId: idOf(s, "villager") });
    expect(res.state.phase).toBe("day");
  });

  it("checks settings with configProblem and defaultConfig", () => {
    expect(defaultConfig(8)).toEqual({ ...NO_ROLES, werewolf: 2, seer: 1, hunter: 1, villager: 4 });
    expect(configProblem(8, defaultConfig(8))).toBeNull();
    expect(configProblem(8, full({ werewolf: 1, villager: 6 }))).toMatch(/add up to 7/);
    expect(configProblem(4, full({ villager: 4 }))).toMatch(/at least 1 evil/);
  });
});

describe("several copies of a role", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  it("the night waits for every living seer", () => {
    let s = startedWith(6, full({ werewolf: 1, seer: 2, villager: 3 }));
    const wolf = idOf(s, "werewolf");
    s = step(s, { type: "wolfVote", playerId: wolf, targetId: idOf(s, "villager") }).state;
    s = step(s, { type: "seerAction", playerId: idOf(s, "seer", 0), targetId: wolf }).state;
    expect(s.phase).toBe("night"); // the second seer has not acted yet
    expect(viewFor(s, idOf(s, "seer", 0)).hasActed).toBe(true);
    expect(viewFor(s, idOf(s, "seer", 1)).hasActed).toBe(false);

    s = step(s, { type: "seerAction", playerId: idOf(s, "seer", 1), targetId: wolf }).state;
    expect(s.phase).toBe("day");
  });

  it("a hunter shot that kills another hunter gives that hunter a shot too", () => {
    const s = startedWith(6, full({ werewolf: 1, hunter: 2, villager: 3 }));
    const wolf = idOf(s, "werewolf");
    const [hunterA, hunterB] = [idOf(s, "hunter", 0), idOf(s, "hunter", 1)];

    // Night: the wolf kills hunter A (there is no seer, so the night ends right away).
    let res = step(s, { type: "wolfVote", playerId: wolf, targetId: hunterA });
    expect(res.state.phase).toBe("hunterShot");

    // A shoots hunter B: the game stays paused so B can shoot.
    res = step(res.state, { type: "hunterAction", playerId: hunterA, targetId: hunterB });
    expect(res.state.phase).toBe("hunterShot");
    expect(res.state.hunterShot).toMatchObject({ hunterIds: [hunterB], next: "day" });
    expect(() => step(res.state, { type: "hunterAction", playerId: hunterA, targetId: wolf })).toThrow(/dead hunter/);

    // B shoots a villager: now the day begins.
    res = step(res.state, { type: "hunterAction", playerId: hunterB, targetId: idOf(res.state, "villager") });
    expect(res.state.phase).toBe("day");
    expect(res.state.hunterShot).toBeNull();
    expect(res.state.players.filter((p) => p.alive)).toHaveLength(3);
  });
});

describe("night", () => {
  it("resolves when the wolf and seer have acted, and kills the target", () => {
    let s = startedGame(4);
    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");
    const victim = idOf(s, "villager");

    s = step(s, { type: "wolfVote", playerId: wolf, targetId: victim }).state;
    expect(s.phase).toBe("night"); // seer has not acted yet

    const res = step(s, { type: "seerAction", playerId: seer, targetId: wolf });
    expect(res.state.phase).toBe("day");
    expect(res.state.players.find((p) => p.id === victim)!.alive).toBe(false);

    const seerEvent = res.events.find((e) => e.type === "seer_result");
    expect(seerEvent).toMatchObject({ to: seer, targetId: wolf, role: "werewolf" });
  });

  it("does not wait for the hunter to act", () => {
    const s = startedGame(5);
    const res = playNight(s, idOf(s, "villager"));
    expect(res.state.phase).toBe("day");
  });

  it("rejects illegal night actions", () => {
    let s = startedGame(4);
    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");
    const villager = idOf(s, "villager");
    expect(() => step(s, { type: "wolfVote", playerId: villager, targetId: wolf })).toThrow(/werewolf can/);
    expect(() => step(s, { type: "wolfVote", playerId: wolf, targetId: wolf })).toThrow(/each other/);
    expect(() => step(s, { type: "vote", playerId: wolf, targetId: villager })).toThrow(/time to vote/);

    s = step(s, { type: "wolfVote", playerId: wolf, targetId: villager }).state; // now it is the seer's turn
    expect(() => step(s, { type: "seerAction", playerId: seer, targetId: seer })).toThrow(/yourself/);
  });
});

describe("night order", () => {
  // These tests assume NIGHT_ORDER is ["werewolf", "seer", "arsonist"]. If you reorder it, update them.
  it("lets only the role whose turn it is act", () => {
    let s = startedGame(4);
    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");
    const villager = idOf(s, "villager");

    expect(NIGHT_ORDER).toEqual(["werewolf", "seer", "arsonist"]);
    expect(() => step(s, { type: "seerAction", playerId: seer, targetId: wolf })).toThrow(/turn/);
    expect(viewFor(s, wolf).myNightTurn).toBe(true);
    expect(viewFor(s, seer).myNightTurn).toBe(false);

    s = step(s, { type: "wolfVote", playerId: wolf, targetId: villager }).state;
    expect(viewFor(s, wolf).myNightTurn).toBe(false);
    expect(viewFor(s, seer).myNightTurn).toBe(true);
    expect(() => step(s, { type: "wolfVote", playerId: wolf, targetId: villager })).toThrow(/turn/);
  });

  it("tells the players whose turn begins, privately", () => {
    let lobby = createGame("ABCD", "p0", "A");
    for (let i = 1; i < 4; i++) lobby = step(lobby, { type: "join", playerId: `p${i}`, name: `N${i}` }).state;
    const started = step(lobby, { type: "start", playerId: "p0" });
    const wolf = idOf(started.state, "werewolf");
    const seer = idOf(started.state, "seer");
    expect(started.events.filter((e) => e.type === "night_turn")).toEqual([{ type: "night_turn", to: wolf }]);

    const res = step(started.state, { type: "wolfVote", playerId: wolf, targetId: idOf(started.state, "villager") });
    expect(res.events.filter((e) => e.type === "night_turn")).toEqual([{ type: "night_turn", to: seer }]);
  });

  it("skips a dead role on later nights", () => {
    let s = startedGame(5);
    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");
    s = step(s, { type: "wolfVote", playerId: wolf, targetId: seer }).state;
    s = step(s, { type: "seerAction", playerId: seer, targetId: wolf }).state; // the seer dies at dawn
    expect(s.phase).toBe("day");

    s = openVote(s);
    const [v1, v2] = [idOf(s, "villager", 0), idOf(s, "villager", 1)];
    const hunter = idOf(s, "hunter");
    s = step(s, { type: "vote", playerId: wolf, targetId: v1 }).state;
    s = step(s, { type: "vote", playerId: v1, targetId: v2 }).state;
    s = step(s, { type: "vote", playerId: v2, targetId: hunter }).state;
    s = step(s, { type: "vote", playerId: hunter, targetId: wolf }).state; // one vote each: a tie
    expect(s.phase).toBe("night");
    expect(s.round).toBe(2);

    s = step(s, { type: "wolfVote", playerId: wolf, targetId: v1 }).state;
    expect(s.phase).toBe("day"); // no seer left, so the night ended right after the werewolf
  });
});

describe("returning to the lobby", () => {
  const config: RoleConfig = { ...NO_ROLES, werewolf: 1, seer: 1, villager: 2 };

  /** Plays a 4-player game to the end: the villagers vote out the werewolf. */
  function finishedGame(): GameState {
    const { s: afterNight, wolf, seer } = finishNightOne(startedWith(4, config));
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");
    s = step(s, { type: "vote", playerId: wolf, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: wolf }).state;
    return step(s, { type: "vote", playerId: villager, targetId: wolf }).state;
  }

  it("lets the host reset a finished game, keeping the players and role settings", () => {
    const ended = finishedGame();
    expect(ended.phase).toBe("ended");

    const res = step(ended, { type: "returnToLobby", playerId: "p0" });
    expect(res.state.phase).toBe("lobby");
    expect(res.state.round).toBe(0);
    expect(res.state.winner).toBeNull();
    expect(res.state.players).toHaveLength(4);
    expect(res.state.players.every((p) => p.alive && p.role === null)).toBe(true);
    expect(res.state.roleConfig).toEqual(config);
    expect(res.state.winners).toEqual([]);
    expect(res.events.find((e) => e.type === "returned_to_lobby")).toBeDefined();

    // ...and a new game can start straight away.
    expect(step(res.state, { type: "start", playerId: "p0" }).state.phase).toBe("night");
  });

  it("only works for the host, and only after the game is over", () => {
    expect(() => step(finishedGame(), { type: "returnToLobby", playerId: "p1" })).toThrow(/host/);
    expect(() => step(startedGame(4), { type: "returnToLobby", playerId: "p0" })).toThrow(/not over/);
  });

  it("lets players leave after the game, passing the host role on if needed", () => {
    const ended = finishedGame();
    expect(step(ended, { type: "leave", playerId: "p1" }).state.players).toHaveLength(3);
    expect(step(ended, { type: "leave", playerId: "p0" }).state.hostId).toBe("p1");
    expect(() => step(startedGame(4), { type: "leave", playerId: "p1" })).toThrow(/in progress/);
  });
});

describe("hunter", () => {
  it("killed at night: game pauses, then the hunter's shot decides what happens next", () => {
    const s = startedGame(5);
    const hunter = idOf(s, "hunter");
    const res = playNight(s, hunter);

    expect(res.state.phase).toBe("hunterShot");
    expect(res.state.hunterShot).toMatchObject({ hunterIds: [hunter], next: "day" });
    expect(res.events.find((e) => e.type === "hunter_died")).toMatchObject({ hunterId: hunter });

    const villager = idOf(res.state, "villager");
    const shot = step(res.state, { type: "hunterAction", playerId: hunter, targetId: villager });
    expect(shot.state.phase).toBe("day");
    expect(shot.state.hunterShot).toBeNull();
    expect(shot.state.players.filter((p) => p.alive)).toHaveLength(3);
    expect(shot.events.find((e) => e.type === "hunter_shot")).toMatchObject({ targetId: villager });
  });

  it("can shoot the last werewolf and win for the villagers", () => {
    const s = startedGame(5);
    const hunter = idOf(s, "hunter");
    const wolf = idOf(s, "werewolf");
    const res = playNight(s, hunter);

    const shot = step(res.state, { type: "hunterAction", playerId: hunter, targetId: wolf });
    expect(shot.state.phase).toBe("ended");
    expect(shot.state.winner).toBe("good");
  });

  it("voted out: the hunter shoots, then the next night begins", () => {
    let s = startedGame(6);
    const wolf = idOf(s, "werewolf");
    const hunter = idOf(s, "hunter");

    s = playNight(s, idOf(s, "villager", 0)).state;
    s = openVote(s);
    s = everyoneVotes(s, hunter, wolf);

    expect(s.phase).toBe("hunterShot");
    expect(s.hunterShot).toMatchObject({ hunterIds: [hunter], next: "night" });

    const res = step(s, { type: "hunterAction", playerId: hunter, targetId: idOf(s, "villager") });
    expect(res.state.phase).toBe("night");
    expect(res.state.round).toBe(2);
    expect(res.state.players.filter((p) => p.alive)).toHaveLength(3);
  });

  it("the shot can hand the werewolves the win", () => {
    let s = startedGame(5);
    const wolf = idOf(s, "werewolf");
    const hunter = idOf(s, "hunter");

    s = playNight(s, idOf(s, "villager", 0)).state; // alive: wolf, seer, hunter, villager
    s = openVote(s);
    s = everyoneVotes(s, hunter, wolf);

    const res = step(s, { type: "hunterAction", playerId: hunter, targetId: idOf(s, "seer") });
    expect(res.state.winner).toBe("evil"); // wolf vs one villager
  });

  it("rejects shots from the wrong player, the wrong phase, or at dead targets", () => {
    const fresh = startedGame(5);
    const hunter = idOf(fresh, "hunter");
    expect(() =>
      step(fresh, { type: "hunterAction", playerId: hunter, targetId: idOf(fresh, "villager") }),
    ).toThrow(/No hunter/);

    const paused = playNight(fresh, hunter).state;
    const seer = idOf(paused, "seer");
    const villager = idOf(paused, "villager");
    expect(() => step(paused, { type: "hunterAction", playerId: seer, targetId: villager })).toThrow(/dead hunter/);
    expect(() => step(paused, { type: "hunterAction", playerId: hunter, targetId: hunter })).toThrow(/dead/);
    expect(() => step(paused, { type: "startVote", playerId: "p0" })).toThrow(/discussion/);
  });
});

describe("seer results", () => {
  it("shows the exact role of whoever was inspected", () => {
    for (const role of ["werewolf", "hunter", "villager"] as const) {
      let s = startedGame(5);
      const wolf = idOf(s, "werewolf");
      const seer = idOf(s, "seer");
      s = step(s, { type: "wolfVote", playerId: wolf, targetId: idOf(s, "villager") }).state;

      const target = idOf(s, role);
      const res = step(s, { type: "seerAction", playerId: seer, targetId: target });
      expect(res.events.find((e) => e.type === "seer_result")).toMatchObject({ to: seer, targetId: target, role });
    }
  });
});

describe("winners", () => {
  it("good wins, and every good player (dead or alive) is listed as a winner", () => {
    const start = startedGame(4);
    const goodIds = start.players.filter((p) => p.role !== "werewolf").map((p) => p.id);
    const { s: afterNight, wolf, seer } = finishNightOne(start);
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");
    s = step(s, { type: "vote", playerId: wolf, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: wolf }).state;
    const res = step(s, { type: "vote", playerId: villager, targetId: wolf });

    expect(res.state.winner).toBe("good");
    expect([...res.state.winners].sort()).toEqual([...goodIds].sort());
    expect(viewFor(res.state, villager).winners).toEqual(res.state.winners);
    expect(res.events.find((e) => e.type === "game_ended")).toMatchObject({ winner: "good" });
  });

  it("evil wins and only the evil players are listed", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");
    s = step(s, { type: "vote", playerId: wolf, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: villager }).state;
    const res = step(s, { type: "vote", playerId: villager, targetId: seer });

    expect(res.state.winner).toBe("evil");
    expect(res.state.winners).toEqual([wolf]);
  });

  it("nobody has won while the game is still running", () => {
    const s = startedGame(4);
    expect(s.winner).toBeNull();
    expect(viewFor(s, "p0").winners).toEqual([]);
  });
});

describe("neutral roles", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  /** Starts a 5-player game: 1 werewolf, 3 villagers and one `neutral` role. The settings are applied first. */
  function startedNeutral(neutral: "hitman" | "jester" | "survivor", endGameOnNeutralWin = false): GameState {
    let s = createGame("ABCD", "p0", "Player0");
    for (let i = 1; i < 5; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
    s = step(s, {
      type: "setSettings",
      playerId: "p0",
      settings: { endGameOnNeutralWin, dayDurationSeconds: DEFAULT_DAY_DURATION_SECONDS },
    }).state;
    s = step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, villager: 3, [neutral]: 1 }) }).state;
    return step(s, { type: "start", playerId: "p0" }).state;
  }

  /** The werewolf kills `victim` (no seer, so the night ends and the day begins). */
  const nightKill = (s: GameState, victim: string) =>
    step(s, { type: "wolfVote", playerId: idOf(s, "werewolf"), targetId: victim }).state;

  /** Everyone alive votes for `target`; `target` votes for the werewolf. */
  const voteOut = (s: GameState, target: string) => everyoneVotes(openVote(s), target, idOf(s, "werewolf"));

  describe("settings", () => {
    it("lets only the host change them, only in the lobby, and keeps them between games", () => {
      let s = createGame("ABCD", "p0", "A");
      s = step(s, { type: "join", playerId: "p1", name: "B" }).state;
      expect(viewFor(s, "p1").settings).toEqual({
        endGameOnNeutralWin: false,
        dayDurationSeconds: DEFAULT_DAY_DURATION_SECONDS,
      });
      expect(() =>
        step(s, {
          type: "setSettings",
          playerId: "p1",
          settings: { endGameOnNeutralWin: true, dayDurationSeconds: 300 },
        }),
      ).toThrow(/host/);

      const res = step(s, {
        type: "setSettings",
        playerId: "p0",
        settings: { endGameOnNeutralWin: true, dayDurationSeconds: 120 },
      });
      expect(viewFor(res.state, "p1").settings).toEqual({
        endGameOnNeutralWin: true,
        dayDurationSeconds: 120,
      });
      expect(res.events.find((e) => e.type === "settings_updated")).toBeDefined();
      expect(() =>
        step(startedGame(4), {
          type: "setSettings",
          playerId: "p0",
          settings: { endGameOnNeutralWin: true, dayDurationSeconds: 120 },
        }),
      ).toThrow(/lobby/);
      expect(() =>
        step(s, {
          type: "setSettings",
          playerId: "p0",
          settings: { endGameOnNeutralWin: false, dayDurationSeconds: 5 },
        }),
      ).toThrow(/Invalid settings/);

      let ended = createGame("ABCD", "p0", "P0");
      for (let i = 1; i < 5; i++) ended = step(ended, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
      ended = step(ended, {
        type: "setSettings",
        playerId: "p0",
        settings: { endGameOnNeutralWin: true, dayDurationSeconds: 90 },
      }).state;
      ended = step(ended, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, villager: 3, jester: 1 }) }).state;
      ended = step(ended, { type: "start", playerId: "p0" }).state;
      ended = nightKill(ended, idOf(ended, "villager"));
      ended = voteOut(ended, idOf(ended, "jester"));
      expect(ended.phase).toBe("ended");

      const back = step(ended, { type: "returnToLobby", playerId: "p0" }).state;
      expect(back.phase).toBe("lobby");
      expect(back.settings).toEqual({ endGameOnNeutralWin: true, dayDurationSeconds: 90 });
      expect(viewFor(back, "p1").settings).toEqual({ endGameOnNeutralWin: true, dayDurationSeconds: 90 });
      expect(back.neutralWinners).toEqual([]);
      expect(back.hitmanTargets).toEqual({});
    });
  });

  describe("hitman", () => {
    it("gets a target who is good or a non-killer neutral, and only they can see it", () => {
      const s = startedNeutral("hitman");
      const hitman = idOf(s, "hitman");
      const target = viewFor(s, hitman).myTargetId!;
      const targetPlayer = s.players.find((p) => p.id === target)!;
      expect(target).not.toBe(hitman);
      expect(targetPlayer.role).toBe("villager");
      expect(s.hitmanTargets[hitman]).toBe(target);
      expect(viewFor(s, idOf(s, "werewolf")).myTargetId).toBeNull();
    });

    it("tells the hitman their target privately when the game starts", () => {
      let s = createGame("ABCD", "p0", "A");
      for (let i = 1; i < 5; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `N${i}` }).state;
      s = step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, villager: 3, hitman: 1 }) }).state;
      const started = step(s, { type: "start", playerId: "p0" });
      const hitman = idOf(started.state, "hitman");
      expect(started.events.filter((e) => e.type === "hitman_target")).toEqual([
        { type: "hitman_target", to: hitman, targetId: started.state.hitmanTargets[hitman] },
      ]);
    });

    it("wins when the target is voted out, and the game goes on by default", () => {
      let s = startedNeutral("hitman");
      const hitman = idOf(s, "hitman");
      const target = s.hitmanTargets[hitman];
      s = nightKill(s, s.players.find((p) => p.role === "villager" && p.id !== target)!.id);
      const res = voteOut(s, target);

      expect(res.neutralWinners).toEqual([hitman]);
      expect(viewFor(res, hitman).myGoalDone).toBe(true);
      expect(res.phase).toBe("night"); // the game continues
    });

    it("ends the game when the host chose endGameOnNeutralWin", () => {
      let s = startedNeutral("hitman", true);
      const hitman = idOf(s, "hitman");
      const target = s.hitmanTargets[hitman];
      s = nightKill(s, s.players.find((p) => p.role === "villager" && p.id !== target)!.id);
      const res = everyoneVotes(openVote(s), target, idOf(s, "werewolf"));

      expect(res.phase).toBe("ended");
      expect(res.winner).toBe("neutral");
      expect(res.winners).toEqual([hitman]);
    });

    it("becomes a Survivor when the target dies any other way", () => {
      let s = startedNeutral("hitman");
      const hitman = idOf(s, "hitman");
      const target = s.hitmanTargets[hitman];
      const res = step(s, { type: "wolfVote", playerId: idOf(s, "werewolf"), targetId: target });

      expect(res.state.players.find((p) => p.id === hitman)!.role).toBe("survivor");
      expect(res.state.hitmanTargets[hitman]).toBeUndefined();
      expect(viewFor(res.state, hitman).me?.role).toBe("survivor");
      expect(viewFor(res.state, hitman).myTargetId).toBeNull();
      expect(res.events.find((e) => e.type === "role_changed")).toEqual({ type: "role_changed", to: hitman, role: "survivor" });
      expect(res.state.neutralWinners).toEqual([]);
    });

    it("does nothing if the hitman is already dead", () => {
      let s = startedNeutral("hitman");
      const hitman = idOf(s, "hitman");
      const target = s.hitmanTargets[hitman];
      s = nightKill(s, hitman);
      const res = everyoneVotes(openVote(s), target, idOf(s, "werewolf"));
      expect(res.neutralWinners).toEqual([]);
      expect(res.players.find((p) => p.id === hitman)!.role).toBe("hitman");
    });
  });

  describe("jester", () => {
    it("wins when voted out, and the game goes on by default", () => {
      let s = startedNeutral("jester");
      const jester = idOf(s, "jester");
      s = nightKill(s, idOf(s, "villager"));
      const res = voteOut(s, jester);

      expect(res.neutralWinners).toEqual([jester]);
      expect(res.phase).toBe("night");
    });

    it("ends the game when the host chose endGameOnNeutralWin", () => {
      let s = startedNeutral("jester", true);
      const jester = idOf(s, "jester");
      s = nightKill(s, idOf(s, "villager"));
      const res = voteOut(s, jester);

      expect(res.phase).toBe("ended");
      expect(res.winner).toBe("neutral");
      expect(res.winners).toEqual([jester]);
    });

    it("does not win by dying at night", () => {
      const s = startedNeutral("jester");
      const res = nightKill(s, idOf(s, "jester"));
      expect(res.neutralWinners).toEqual([]);
    });
  });

  describe("survivor", () => {
    const withSurvivor = () =>
      startedWith(4, full({ werewolf: 1, seer: 1, villager: 1, survivor: 1 }));

    /** Night 1: the wolf kills `victim`. Then everyone alive votes out the werewolf, so good wins. */
    function goodWinsAfterKilling(s: GameState, victim: string) {
      const wolf = idOf(s, "werewolf");
      const seer = idOf(s, "seer");
      s = step(s, { type: "wolfVote", playerId: wolf, targetId: victim }).state;
      s = step(s, { type: "seerAction", playerId: seer, targetId: wolf }).state;
      return everyoneVotes(openVote(s), wolf, seer); // the werewolf votes for the seer instead
    }

    it("wins alongside the winners when still alive", () => {
      const s = withSurvivor();
      const survivor = idOf(s, "survivor");
      const res = goodWinsAfterKilling(s, idOf(s, "villager"));

      expect(res.winner).toBe("good");
      expect(res.winners).toContain(survivor);
      expect(res.winners).toContain(idOf(s, "seer"));
      expect(res.winners).not.toContain(idOf(s, "werewolf"));
    });

    it("does not win if dead when the game ends", () => {
      const s = withSurvivor();
      const survivor = idOf(s, "survivor");
      const res = goodWinsAfterKilling(s, survivor);

      expect(res.winner).toBe("good");
      expect(res.winners).not.toContain(survivor);
    });
  });

  it("lists a neutral who already completed their goal among the winners when the game ends later", () => {
    let s = startedNeutral("jester");
    const jester = idOf(s, "jester");
    const wolf = idOf(s, "werewolf");
    s = nightKill(s, idOf(s, "villager"));
    s = voteOut(s, jester); // the Jester wins; the game goes on (night 2)
    expect(s.phase).toBe("night");

    s = nightKill(s, idOf(s, "villager")); // alive: werewolf + one villager -> evil ties and wins
    expect(s.phase).toBe("ended");
    expect(s.winner).toBe("evil");
    expect(s.winners).toContain(jester);
    expect(s.winners).toContain(wolf);
  });

  it("needs a possible target before the Hitman can start", () => {
    expect(configProblem(4, full({ werewolf: 3, hitman: 1 }))).toMatch(/Hitman needs/);
    expect(configProblem(4, full({ werewolf: 1, villager: 2, hitman: 1 }))).toBeNull();
    expect(configProblem(4, full({ werewolf: 2, hitman: 2 }))).toBeNull(); // each Hitman can target the other
  });

  it("turns the Hitman into a Survivor when their target is killed by a hunter shot", () => {
    let s = startedWith(5, full({ werewolf: 1, hunter: 2, villager: 1, hitman: 1 }));
    const hitman = idOf(s, "hitman");
    const target = s.hitmanTargets[hitman];
    const shooter = s.players.find((p) => p.role === "hunter" && p.id !== target)!.id;

    s = nightKill(s, shooter);
    expect(s.phase).toBe("hunterShot");
    const res = step(s, { type: "hunterAction", playerId: shooter, targetId: target });

    expect(res.state.players.find((p) => p.id === hitman)!.role).toBe("survivor");
    expect(res.state.hitmanTargets[hitman]).toBeUndefined();
    expect(viewFor(res.state, hitman).myTargetId).toBeNull();
    expect(res.events.find((e) => e.type === "role_changed")).toEqual({
      type: "role_changed",
      to: hitman,
      role: "survivor",
    });
    expect(res.state.neutralWinners).toEqual([]);
  });

  it("does not give the Jester a win when killed by a hunter shot", () => {
    let s = startedWith(5, full({ werewolf: 1, hunter: 1, villager: 2, jester: 1 }));
    const hunter = idOf(s, "hunter");
    const jester = idOf(s, "jester");

    s = nightKill(s, hunter);
    expect(s.phase).toBe("hunterShot");
    const res = step(s, { type: "hunterAction", playerId: hunter, targetId: jester }).state;

    expect(res.players.find((p) => p.id === jester)!.alive).toBe(false);
    expect(res.neutralWinners).toEqual([]);
    expect(res.phase).toBe("day");
  });

  it("lets a Hitman who became a Survivor win alongside the winning team", () => {
    let s = startedNeutral("hitman", false);
    const hitman = idOf(s, "hitman");
    const wolf = idOf(s, "werewolf");
    s = nightKill(s, s.hitmanTargets[hitman]);
    expect(s.players.find((p) => p.id === hitman)!.role).toBe("survivor");

    const res = everyoneVotes(openVote(s), wolf, hitman);
    expect(res.phase).toBe("ended");
    expect(res.winner).toBe("good");
    expect(res.winners).toContain(hitman);
    expect(res.winners).not.toContain(wolf);
  });

  it("can assign a Hitman a non-killer neutral target", () => {
    const s = startedWith(4, full({ werewolf: 2, jester: 1, hitman: 1 }));
    const hitman = idOf(s, "hitman");
    const jester = idOf(s, "jester");
    expect(s.hitmanTargets[hitman]).toBe(jester);
    expect(viewFor(s, hitman).myTargetId).toBe(jester);
  });

  it("resolves a voted-out Hunter's shot before ending on a Hitman win", () => {
    let s = createGame("ABCD", "p0", "Player0");
    for (let i = 1; i < 5; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
    s = step(s, {
      type: "setSettings",
      playerId: "p0",
      settings: { endGameOnNeutralWin: true, dayDurationSeconds: DEFAULT_DAY_DURATION_SECONDS },
    }).state;
    s = step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, hunter: 1, villager: 2, hitman: 1 }) }).state;
    s = step(s, { type: "start", playerId: "p0" }).state;

    const hunter = idOf(s, "hunter");
    const hitman = idOf(s, "hitman");
    const wolf = idOf(s, "werewolf");
    expect(s.hitmanTargets[hitman]).toBe(hunter);

    s = nightKill(s, idOf(s, "villager", 0));
    const afterVote = voteOut(s, hunter);

    expect(afterVote.neutralWinners).toEqual([hitman]);
    expect(afterVote.phase).toBe("hunterShot");
    expect(afterVote.winner).toBeNull();
    expect(afterVote.hunterShot).toMatchObject({ hunterIds: [hunter], next: "night" });

    const neutralEnds = step(afterVote, { type: "hunterAction", playerId: hunter, targetId: wolf }).state;
    expect(neutralEnds.phase).toBe("ended");
    expect(neutralEnds.winner).toBe("neutral");
    expect(neutralEnds.winners).toEqual([hitman]);

    const evilEnds = step(afterVote, {
      type: "hunterAction",
      playerId: hunter,
      targetId: idOf(afterVote, "villager"),
    }).state;
    expect(evilEnds.phase).toBe("ended");
    expect(evilEnds.winner).toBe("evil");
    expect(evilEnds.winners).toContain(wolf);
    expect(evilEnds.winners).toContain(hitman);
  });
});


describe("guessers", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  /** Force a tie vote so the day ends without anyone dying and the next night begins. */
  function tieVoteToNight(s: GameState): GameState {
    const v = openVote(s);
    const living = v.players.filter((p) => p.alive);
    // Rotate targets: each living player votes for the next living player -> 1 vote each (tie).
    for (let i = 0; i < living.length; i++) {
      v.votes[living[i].id] = living[(i + 1) % living.length].id;
    }
    // Use the real vote transition for the final voter so tally/tie logic runs cleanly.
    const last = living[living.length - 1];
    delete v.votes[last.id];
    return step(v, { type: "vote", playerId: last.id, targetId: living[0].id }).state;
  }

  /** Advance from Night `round` to Day `round` via a wolf-pack night kill (no seer). */
  function wolfNightKill(s: GameState, targetId: string): GameState {
    const pack = s.players.filter((p) => p.alive && (p.role === "werewolf" || p.role === "stalker"));
    for (const p of pack) {
      s = step(s, { type: "wolfVote", playerId: p.id, targetId }).state;
    }
    return s;
  }

  it("lets a Stalker join the wolf kill and see Werewolf teammates", () => {
    let lobby = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 6; i++) lobby = step(lobby, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    lobby = step(lobby, {
      type: "setRoles",
      playerId: "p0",
      config: full({ werewolf: 1, stalker: 1, villager: 4 }),
    }).state;
    const started = step(lobby, { type: "start", playerId: "p0" });
    const s = started.state;
    const wolf = idOf(s, "werewolf");
    const stalker = idOf(s, "stalker");
    const v0 = idOf(s, "villager", 0);

    // Teammates revealed at start and in viewFor
    const wolfAssigned = started.events.find((e) => e.type === "role_assigned" && e.to === wolf);
    const stalkerAssigned = started.events.find((e) => e.type === "role_assigned" && e.to === stalker);
    expect(wolfAssigned).toMatchObject({ role: "werewolf", teammates: [stalker] });
    expect(stalkerAssigned).toMatchObject({ role: "stalker", teammates: [wolf] });
    expect(viewFor(s, wolf).players.find((p) => p.id === stalker)?.role).toBe("stalker");
    expect(viewFor(s, stalker).players.find((p) => p.id === wolf)?.role).toBe("werewolf");

    // Both act on night step 0 and cannot target each other
    expect(viewFor(s, wolf).myNightTurn).toBe(true);
    expect(viewFor(s, stalker).myNightTurn).toBe(true);
    expect(() => step(s, { type: "wolfVote", playerId: stalker, targetId: wolf })).toThrow(/each other/);

    const afterWolf = step(s, { type: "wolfVote", playerId: wolf, targetId: v0 }).state;
    expect(afterWolf.phase).toBe("night"); // still waiting on Stalker
    expect(viewFor(afterWolf, wolf).hasActed).toBe(true);
    expect(viewFor(afterWolf, stalker).hasActed).toBe(false);

    const afterStalker = step(afterWolf, { type: "wolfVote", playerId: stalker, targetId: v0 }).state;
    expect(afterStalker.phase).toBe("day");
    expect(afterStalker.players.find((p) => p.id === v0)!.alive).toBe(false);
    expect(afterStalker.evilKills).toBe(1);
  });

  it("lets a solo Stalker perform the nightly wolf kill without any Werewolf", () => {
    let s = startedWith(4, full({ stalker: 1, villager: 3 }));
    const stalker = idOf(s, "stalker");
    const victim = idOf(s, "villager", 0);
    expect(viewFor(s, stalker).myNightTurn).toBe(true);
    s = step(s, { type: "wolfVote", playerId: stalker, targetId: victim }).state;
    expect(s.phase).toBe("day");
    expect(s.players.find((p) => p.id === victim)!.alive).toBe(false);
    expect(s.evilKills).toBe(1);
  });

  it("accumulates Detective guesses across days (Day 2, 4, ...) and allows multiple guesses in one day", () => {
    let s = startedWith(8, full({ werewolf: 1, detective: 1, seer: 1, villager: 5 }));
    const det = idOf(s, "detective");
    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");

    // Night 1 -> Day 1: 0 guesses
    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = step(s, { type: "seerAction", playerId: seer, targetId: wolf }).state;
    expect(s.round).toBe(1);
    expect(s.phase).toBe("day");
    expect(viewFor(s, det).myGuesses).toBe(0);
    expect(() => step(s, { type: "guess", playerId: det, targetId: seer, role: "seer" })).toThrow(/no guesses/);

    // Night 2 -> Day 2: +1 guess (total 1)
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = step(s, { type: "seerAction", playerId: seer, targetId: det }).state;
    expect(s.round).toBe(2);
    expect(viewFor(s, det).myGuesses).toBe(1);

    // Night 3 -> Day 3: still 1 banked guess
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = step(s, { type: "seerAction", playerId: seer, targetId: det }).state;
    expect(s.round).toBe(3);
    expect(viewFor(s, det).myGuesses).toBe(1);

    // Night 4 -> Day 4: +1 guess (total 2 banked)
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = step(s, { type: "seerAction", playerId: seer, targetId: det }).state;
    expect(s.round).toBe(4);
    expect(viewFor(s, det).myGuesses).toBe(2);

    // Self-guess is rejected and not spent
    expect(() => step(s, { type: "guess", playerId: det, targetId: det, role: "detective" })).toThrow(/yourself/);
    expect(viewFor(s, det).myGuesses).toBe(2);

    // Guess 1 (teammate Seer) correct -> Seer dies, Detective keeps remaining guess on same Day 4
    s = step(s, { type: "guess", playerId: det, targetId: seer, role: "seer" }).state;
    expect(s.players.find((p) => p.id === seer)!.alive).toBe(false);
    expect(s.phase).toBe("day");
    expect(viewFor(s, det).myGuesses).toBe(1);

    // Cannot guess during voting
    const voting = openVote(s);
    expect(() => step(voting, { type: "guess", playerId: det, targetId: wolf, role: "werewolf" })).toThrow(/day/);

    // Guess 2 (Werewolf) correct -> Good wins
    const won = step(s, { type: "guess", playerId: det, targetId: wolf, role: "werewolf" }).state;
    expect(won.phase).toBe("ended");
    expect(won.winner).toBe("good");
  });

  it("accrues Stalker guesses only after every 2 successful nightly wolf-pack kills", () => {
    let s = startedWith(8, full({ stalker: 1, villager: 5, seer: 1, hunter: 1 }));
    const stalker = idOf(s, "stalker");
    const seer = idOf(s, "seer");

    // Night 1 kill (evilKills = 1) -> 0 guesses
    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = step(s, { type: "seerAction", playerId: seer, targetId: stalker }).state;
    expect(s.evilKills).toBe(1);
    expect(viewFor(s, stalker).myGuesses).toBe(0);

    // Vote out a villager (vote kill does NOT count toward evilKills)
    s = everyoneVotes(openVote(s), idOf(s, "villager", 0), stalker);
    expect(s.evilKills).toBe(1);

    // Night 2 kill (evilKills = 2) -> 1 guess
    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = step(s, { type: "seerAction", playerId: seer, targetId: idOf(s, "villager", 0) }).state;
    expect(s.evilKills).toBe(2);
    expect(viewFor(s, stalker).myGuesses).toBe(1);

    // Stalker's correct guess kill does NOT count toward evilKills
    s = step(s, { type: "guess", playerId: stalker, targetId: seer, role: "seer" }).state;
    expect(s.players.find((p) => p.id === seer)!.alive).toBe(false);
    expect(s.evilKills).toBe(2);
    expect(viewFor(s, stalker).myGuesses).toBe(0);

    // Night 3 kill (evilKills = 3) -> still 0 guesses
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(s.evilKills).toBe(3);
    expect(viewFor(s, stalker).myGuesses).toBe(0);
  });

  it("lets a correctly guessed Hunter still shoot, then returns to the same day without double-granting", () => {
    let s = startedWith(7, full({ werewolf: 1, detective: 1, hunter: 1, villager: 4 }));
    const det = idOf(s, "detective");
    const hunter = idOf(s, "hunter");
    const wolf = idOf(s, "werewolf");

    // Night 1 -> Day 1 -> tie -> Night 2 -> Day 2 (Detective gets 1 guess)
    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(s.round).toBe(2);
    expect(viewFor(s, det).myGuesses).toBe(1);

    // Detective correctly guesses the Hunter -> Hunter dies and enters hunterShot (next: "day")
    const paused = step(s, { type: "guess", playerId: det, targetId: hunter, role: "hunter" }).state;
    expect(paused.players.find((p) => p.id === hunter)!.alive).toBe(false);
    expect(paused.phase).toBe("hunterShot");
    expect(paused.hunterShot).toMatchObject({ hunterIds: [hunter], next: "day" });
    expect(paused.winner).toBeNull();
    expect(viewFor(paused, det).myGuesses).toBe(0);

    // Hunter shoots a villager -> game returns to Day 2 without granting another guess
    const afterShot = step(paused, {
      type: "hunterAction",
      playerId: hunter,
      targetId: idOf(paused, "villager", 0),
    }).state;
    expect(afterShot.phase).toBe("day");
    expect(afterShot.round).toBe(2);
    expect(viewFor(afterShot, det).myGuesses).toBe(0);
    expect(afterShot.players.find((p) => p.id === det)!.alive).toBe(true);
    expect(afterShot.players.find((p) => p.id === wolf)!.alive).toBe(true);
  });

  it("rejects a guess on an already dead target without spending the guess", () => {
    let s = startedWith(6, full({ werewolf: 1, detective: 1, villager: 4 }));
    const det = idOf(s, "detective");
    const deadVillager = idOf(s, "villager", 0);

    s = wolfNightKill(s, deadVillager);
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(viewFor(s, det).myGuesses).toBe(1);

    expect(() =>
      step(s, { type: "guess", playerId: det, targetId: deadVillager, role: "villager" }),
    ).toThrow(/Target is dead/);
    expect(viewFor(s, det).myGuesses).toBe(1);
    expect(s.guesses[det]).toBe(1);
  });

  it("kills the guesser on a wrong guess and keeps the day going", () => {
    let s = startedWith(6, full({ werewolf: 1, detective: 1, villager: 4 }));
    const det = idOf(s, "detective");
    const villager = idOf(s, "villager", 0);

    s = wolfNightKill(s, idOf(s, "villager", 1));
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 1));
    expect(viewFor(s, det).myGuesses).toBe(1);

    const res = step(s, { type: "guess", playerId: det, targetId: villager, role: "werewolf" });
    expect(res.state.phase).toBe("day");
    expect(res.state.players.find((p) => p.id === det)!.alive).toBe(false);
    expect(res.state.players.find((p) => p.id === villager)!.alive).toBe(true);
    expect(res.state.guesses[det]).toBe(0);
    const guessEvent = res.events.find((e) => e.type === "guess_result");
    expect(guessEvent).toEqual({
      type: "guess_result",
      to: "all",
      guesserId: det,
      correct: false,
    });
    expect("targetId" in guessEvent!).toBe(false);
    expect("guessedRole" in guessEvent!).toBe(false);
  });

  it("does not give the Jester a win when killed by a guess", () => {
    let s = startedWith(6, full({ werewolf: 1, detective: 1, jester: 1, villager: 3 }));
    const det = idOf(s, "detective");
    const jester = idOf(s, "jester");

    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));

    const res = step(s, { type: "guess", playerId: det, targetId: jester, role: "jester" }).state;
    expect(res.players.find((p) => p.id === jester)!.alive).toBe(false);
    expect(res.neutralWinners).toEqual([]);
    expect(res.phase).toBe("day");
  });

  it("converts a Hitman to Survivor if their target dies by a guess, and resets guesser state on returnToLobby", () => {
    const pickLastRng = () => 0.99; // ensures Hitman picks a villager rather than the Detective
    let s = createGame("ABCD", "p0", "Player0");
    for (let i = 1; i < 6; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
    s = step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, detective: 1, hitman: 1, villager: 3 }) }).state;
    s = transition(s, { type: "start", playerId: "p0" }, pickLastRng).state;

    const det = idOf(s, "detective");
    const hitman = idOf(s, "hitman");
    const wolf = idOf(s, "werewolf");
    const target = s.hitmanTargets[hitman];
    expect(target).not.toBe(det);
    const targetRole = s.players.find((p) => p.id === target)!.role!;

    // Ensure Night 1 and Night 2 kill non-detective, non-target villagers so both stay alive into Day 2
    const spare = () => s.players.find((p) => p.alive && p.role === "villager" && p.id !== target)!.id;
    s = wolfNightKill(s, spare());
    s = tieVoteToNight(s);
    s = wolfNightKill(s, spare());

    // Detective guesses Hitman's target -> Hitman becomes Survivor
    const guessed = step(s, { type: "guess", playerId: det, targetId: target, role: targetRole });
    expect(guessed.state.players.find((p) => p.id === hitman)!.role).toBe("survivor");
    expect(guessed.state.hitmanTargets[hitman]).toBeUndefined();
    expect(guessed.events.find((e) => e.type === "role_changed")).toEqual({
      type: "role_changed",
      to: hitman,
      role: "survivor",
    });

    // Finish the game by voting out the werewolf, then returnToLobby resets Phase 3 fields
    const ended = everyoneVotes(openVote(guessed.state), wolf, det);
    expect(ended.phase).toBe("ended");
    const lobby = step(ended, { type: "returnToLobby", playerId: "p0" }).state;
    expect(lobby.guesses).toEqual({});
    expect(lobby.evilKills).toBe(0);
    expect(lobby.dayGrantRound).toBe(0);
  });

  it("lets a Stalker guess a Werewolf teammate and rejects Stalker self-guesses", () => {
    let s = startedWith(8, full({ werewolf: 1, stalker: 1, villager: 6 }));
    const wolf = idOf(s, "werewolf");
    const stalker = idOf(s, "stalker");

    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(viewFor(s, stalker).myGuesses).toBe(1);

    // Self-guess rejected and not spent
    expect(() => step(s, { type: "guess", playerId: stalker, targetId: stalker, role: "stalker" })).toThrow(/yourself/);
    expect(viewFor(s, stalker).myGuesses).toBe(1);

    // Correct teammate guess kills Werewolf
    const right = step(s, { type: "guess", playerId: stalker, targetId: wolf, role: "werewolf" }).state;
    expect(right.players.find((p) => p.id === wolf)!.alive).toBe(false);
    expect(right.players.find((p) => p.id === stalker)!.alive).toBe(true);
    expect(viewFor(right, stalker).myGuesses).toBe(0);
    expect(right.phase).toBe("day");

    // Wrong teammate guess kills Stalker and hides target/role in public event
    const wrong = step(s, { type: "guess", playerId: stalker, targetId: wolf, role: "villager" });
    expect(wrong.state.players.find((p) => p.id === stalker)!.alive).toBe(false);
    expect(wrong.state.players.find((p) => p.id === wolf)!.alive).toBe(true);
    const ev = wrong.events.find((e) => e.type === "guess_result");
    expect(ev).toEqual({ type: "guess_result", to: "all", guesserId: stalker, correct: false });
  });

  it("lets a Stalker bank 2+ guesses across 4 nightly kills and guess multiple times in one day", () => {
    let s = startedWith(10, full({ stalker: 1, detective: 1, jester: 1, villager: 7 }));
    const stalker = idOf(s, "stalker");
    const det = idOf(s, "detective");
    const jester = idOf(s, "jester");

    for (let night = 1; night <= 4; night++) {
      if (night > 1) s = tieVoteToNight(s);
      s = wolfNightKill(s, idOf(s, "villager", 0));
    }
    expect(s.evilKills).toBe(4);
    expect(viewFor(s, stalker).myGuesses).toBe(2);

    s = step(s, { type: "guess", playerId: stalker, targetId: det, role: "detective" }).state;
    expect(s.players.find((p) => p.id === det)!.alive).toBe(false);
    expect(viewFor(s, stalker).myGuesses).toBe(1);
    expect(s.phase).toBe("day");

    s = step(s, { type: "guess", playerId: stalker, targetId: jester, role: "jester" }).state;
    expect(s.players.find((p) => p.id === jester)!.alive).toBe(false);
    expect(viewFor(s, stalker).myGuesses).toBe(0);
    expect(s.phase).toBe("day");
  });

  it("does not count Hunter shots or Detective guess kills toward evilKills", () => {
    let s = startedWith(8, full({ stalker: 1, detective: 1, hunter: 1, villager: 5 }));
    const hunter = idOf(s, "hunter");
    const det = idOf(s, "detective");

    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(s.evilKills).toBe(1);
    s = tieVoteToNight(s);

    // Night 2 wolf kills Hunter -> evilKills becomes 2, Hunter shoots a villager -> still 2
    s = wolfNightKill(s, hunter);
    expect(s.evilKills).toBe(2);
    s = step(s, { type: "hunterAction", playerId: hunter, targetId: idOf(s, "villager", 0) }).state;
    expect(s.evilKills).toBe(2);
    expect(s.phase).toBe("day");

    // Detective guess kills a villager -> evilKills still 2
    s = step(s, { type: "guess", playerId: det, targetId: idOf(s, "villager", 0), role: "villager" }).state;
    expect(s.evilKills).toBe(2);
  });

  it("does not award guesses to a dead Detective or a dead Stalker", () => {
    // Dead Detective
    let s1 = startedWith(6, full({ werewolf: 1, detective: 1, villager: 4 }));
    const det = idOf(s1, "detective");
    s1 = wolfNightKill(s1, det);
    s1 = tieVoteToNight(s1);
    s1 = wolfNightKill(s1, idOf(s1, "villager", 0));
    expect(s1.round).toBe(2);
    expect(s1.guesses[det] ?? 0).toBe(0);
    expect(viewFor(s1, det).myGuesses).toBe(0);
    expect(() => step(s1, { type: "guess", playerId: det, targetId: idOf(s1, "werewolf"), role: "werewolf" })).toThrow(
      /dead/,
    );

    // Dead Stalker
    let s2 = startedWith(6, full({ werewolf: 1, stalker: 1, villager: 4 }));
    const stalker = idOf(s2, "stalker");
    const wolf = idOf(s2, "werewolf");
    s2 = wolfNightKill(s2, idOf(s2, "villager", 0));
    expect(s2.evilKills).toBe(1);
    s2 = everyoneVotes(openVote(s2), stalker, wolf);
    s2 = wolfNightKill(s2, idOf(s2, "villager", 0));
    expect(s2.evilKills).toBe(2);
    expect(s2.guesses[stalker] ?? 0).toBe(0);
    expect(viewFor(s2, stalker).myGuesses).toBe(0);
    expect(() => step(s2, { type: "guess", playerId: stalker, targetId: wolf, role: "werewolf" })).toThrow(/dead/);
  });

  it("rejects guessing hitman and accepts survivor after a Hitman converts", () => {
    const pickLastRng = () => 0.99; // Hitman picks a villager rather than Detective
    let s = createGame("ABCD", "p0", "Player0");
    for (let i = 1; i < 7; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
    s = step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, detective: 1, hitman: 1, villager: 4 }) }).state;
    s = transition(s, { type: "start", playerId: "p0" }, pickLastRng).state;

    const det = idOf(s, "detective");
    const hitman = idOf(s, "hitman");
    const target = s.hitmanTargets[hitman];
    expect(target).not.toBe(det);

    s = wolfNightKill(s, target);
    expect(s.players.find((p) => p.id === hitman)!.role).toBe("survivor");
    s = tieVoteToNight(s);
    s = wolfNightKill(s, s.players.find((p) => p.alive && p.role === "villager")!.id);
    expect(viewFor(s, det).myGuesses).toBe(1);

    const wrong = step(s, { type: "guess", playerId: det, targetId: hitman, role: "hitman" });
    expect(wrong.state.players.find((p) => p.id === det)!.alive).toBe(false);
    expect(wrong.state.players.find((p) => p.id === hitman)!.alive).toBe(true);
    expect(wrong.events.find((e) => e.type === "guess_result")).toEqual({
      type: "guess_result",
      to: "all",
      guesserId: det,
      correct: false,
    });

    const right = step(s, { type: "guess", playerId: det, targetId: hitman, role: "survivor" }).state;
    expect(right.players.find((p) => p.id === hitman)!.alive).toBe(false);
    expect(right.players.find((p) => p.id === det)!.alive).toBe(true);
  });

  it("handles a guessed Hunter shooting the guesser, or shooting someone else while the guesser continues", () => {
    let s = startedWith(10, full({ werewolf: 1, detective: 1, hunter: 1, jester: 1, villager: 6 }));
    const det = idOf(s, "detective");
    const hunter = idOf(s, "hunter");
    const jester = idOf(s, "jester");

    for (let night = 1; night <= 4; night++) {
      if (night > 1) s = tieVoteToNight(s);
      s = wolfNightKill(s, idOf(s, "villager", 0));
    }
    expect(s.round).toBe(4);
    expect(viewFor(s, det).myGuesses).toBe(2);

    const paused = step(s, { type: "guess", playerId: det, targetId: hunter, role: "hunter" }).state;
    expect(paused.phase).toBe("hunterShot");
    expect(viewFor(paused, det).myGuesses).toBe(1);

    // Branch A: Hunter shoots the guesser -> guesser dies and cannot use the remaining guess
    const shotGuesser = step(paused, { type: "hunterAction", playerId: hunter, targetId: det }).state;
    expect(shotGuesser.phase).toBe("day");
    expect(shotGuesser.players.find((p) => p.id === det)!.alive).toBe(false);
    expect(viewFor(shotGuesser, det).myGuesses).toBe(0);
    expect(() => step(shotGuesser, { type: "guess", playerId: det, targetId: jester, role: "jester" })).toThrow(/dead/);

    // Branch B: Hunter shoots a villager -> Detective keeps 1 banked guess and can guess again same day
    const shotOther = step(paused, {
      type: "hunterAction",
      playerId: hunter,
      targetId: idOf(paused, "villager", 0),
    }).state;
    expect(shotOther.phase).toBe("day");
    expect(shotOther.round).toBe(4);
    expect(viewFor(shotOther, det).myGuesses).toBe(1);

    const secondGuess = step(shotOther, { type: "guess", playerId: det, targetId: jester, role: "jester" }).state;
    expect(secondGuess.players.find((p) => p.id === jester)!.alive).toBe(false);
    expect(viewFor(secondGuess, det).myGuesses).toBe(0);
    expect(secondGuess.phase).toBe("day");
  });

  it("rejects guesses in night and hunterShot phases and for non-guesser roles", () => {
    let s = startedWith(9, full({ werewolf: 1, detective: 1, hunter: 1, villager: 6 }));
    const det = idOf(s, "detective");
    const hunter = idOf(s, "hunter");
    const wolf = idOf(s, "werewolf");

    s = wolfNightKill(s, idOf(s, "villager", 0));
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(viewFor(s, det).myGuesses).toBe(1);

    // Non-guesser role rejected
    expect(() =>
      step(s, { type: "guess", playerId: idOf(s, "villager", 0), targetId: wolf, role: "werewolf" }),
    ).toThrow(/cannot guess/);

    // Night phase rejected without spending
    const night3 = tieVoteToNight(s);
    expect(night3.phase).toBe("night");
    expect(() => step(night3, { type: "guess", playerId: det, targetId: wolf, role: "werewolf" })).toThrow(
      /during the day/,
    );
    expect(viewFor(night3, det).myGuesses).toBe(1);

    // Advance to Day 4 (2 guesses) and trigger hunterShot
    s = wolfNightKill(night3, idOf(night3, "villager", 0));
    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(viewFor(s, det).myGuesses).toBe(2);

    const paused = step(s, { type: "guess", playerId: det, targetId: hunter, role: "hunter" }).state;
    expect(paused.phase).toBe("hunterShot");
    expect(() => step(paused, { type: "guess", playerId: det, targetId: wolf, role: "werewolf" })).toThrow(
      /during the day/,
    );
    expect(viewFor(paused, det).myGuesses).toBe(1);
  });

  it("awards +1 guess to every living Stalker on the 2nd nightly kill", () => {
    let s = startedWith(8, full({ stalker: 2, villager: 6 }));
    const s1 = idOf(s, "stalker", 0);
    const s2 = idOf(s, "stalker", 1);

    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(s.evilKills).toBe(1);
    expect(viewFor(s, s1).myGuesses).toBe(0);
    expect(viewFor(s, s2).myGuesses).toBe(0);

    s = tieVoteToNight(s);
    s = wolfNightKill(s, idOf(s, "villager", 0));
    expect(s.evilKills).toBe(2);
    expect(viewFor(s, s1).myGuesses).toBe(1);
    expect(viewFor(s, s2).myGuesses).toBe(1);
  });
});

describe("arsonist", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  function tieVoteToNight(s: GameState): GameState {
    const v = openVote(s);
    const living = v.players.filter((p) => p.alive);
    for (let i = 0; i < living.length; i++) {
      v.votes[living[i].id] = living[(i + 1) % living.length].id;
    }
    const last = living[living.length - 1];
    delete v.votes[last.id];
    return step(v, { type: "vote", playerId: last.id, targetId: living[0].id }).state;
  }

  function wolfVotes(s: GameState, targetId: string): GameState {
    const pack = s.players.filter((p) => p.alive && (p.role === "werewolf" || p.role === "stalker"));
    for (const p of pack) s = step(s, { type: "wolfVote", playerId: p.id, targetId }).state;
    return s;
  }

  it("enforces at most 1 Arsonist in lobby config", () => {
    expect(configProblem(5, full({ arsonist: 2, villager: 3 }))).toMatch(/At most 1 Arsonist/);
    expect(configProblem(5, full({ arsonist: 1, villager: 4 }))).toBeNull();
  });

  it("douses on odd nights (1, 3, 5...), skips even nights, allows skipping, and never banks douses", () => {
    let s = startedWith(6, full({ werewolf: 1, arsonist: 1, villager: 4 }));
    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const [v0, v1, v2, v3] = [
      idOf(s, "villager", 0),
      idOf(s, "villager", 1),
      idOf(s, "villager", 2),
      idOf(s, "villager", 3),
    ];

    // Night 1 (odd): wolf votes v0, then Arsonist gets turn and douses v1
    s = wolfVotes(s, v0);
    expect(s.phase).toBe("night");
    expect(viewFor(s, arso).myNightTurn).toBe(true);
    const douse1 = step(s, { type: "douse", playerId: arso, targetId: v1 });
    s = douse1.state;
    expect(s.phase).toBe("day");
    expect(s.doused).toEqual([v1]);
    expect(viewFor(s, arso).myDoused).toEqual([v1]);
    // Private doused event only to Arsonist; non-Arsonists see myDoused: [] and no wolf info leaked
    expect(douse1.events.find((e) => e.type === "doused")).toEqual({ type: "doused", to: arso, targetId: v1 });
    expect(viewFor(s, wolf).myDoused).toEqual([]);
    expect(viewFor(s, v1).myDoused).toEqual([]);
    expect(viewFor(s, arso).players.find((p) => p.id === wolf)?.role).toBeNull();

    // Night 2 (even): wolf kills v2 -> night ends immediately, Arsonist turn is skipped (no douse)
    s = tieVoteToNight(s);
    expect(s.round).toBe(2);
    expect(() => step(s, { type: "douse", playerId: arso, targetId: v3 })).toThrow(/turn|odd/);
    const night2 = step(s, { type: "wolfVote", playerId: wolf, targetId: v2 });
    s = night2.state;
    expect(s.phase).toBe("day");
    expect(night2.events.some((e) => e.type === "night_turn" && e.to === arso)).toBe(false);
    expect(() => step(s, { type: "douse", playerId: arso, targetId: v3 })).toThrow(/not night/);

    // Night 3 (odd): wolf kills v3, Arsonist skips dousing (still no banking into Night 4)
    s = tieVoteToNight(s);
    expect(s.round).toBe(3);
    s = wolfVotes(s, v3);
    expect(s.phase).toBe("night");
    expect(viewFor(s, arso).myNightTurn).toBe(true);
    s = step(s, { type: "douse", playerId: arso, targetId: null }).state;
    expect(s.phase).toBe("day");
    expect(s.doused).toEqual([v1]); // skipped Night 3, did not bank
  });

  it("keeps the Arsonist night step indistinguishable to non-Arsonists and hides wolf votes/identities", () => {
    let s = startedWith(5, full({ werewolf: 1, seer: 1, arsonist: 1, villager: 2 }));
    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");
    const arso = idOf(s, "arsonist");
    const v0 = idOf(s, "villager", 0);
    const v1 = idOf(s, "villager", 1);

    const wRes = step(s, { type: "wolfVote", playerId: wolf, targetId: v0 });
    expect(wRes.events.filter((e) => e.to === "all")).toEqual([]);
    expect(wRes.events.filter((e) => e.type === "night_turn")).toEqual([{ type: "night_turn", to: seer }]);
    expect(wRes.events.filter((e) => e.type === "wolf_votes_updated")).toEqual([
      { type: "wolf_votes_updated", to: wolf, wolfVotes: { [wolf]: v0 }, tied: false },
    ]);
    const sRes = step(wRes.state, { type: "seerAction", playerId: seer, targetId: v1 });
    // Only the Arsonist gets the private night_turn; no public event announces the Arsonist step
    expect(sRes.events.filter((e) => e.to === "all")).toEqual([]);
    expect(sRes.events.filter((e) => e.type === "night_turn")).toEqual([{ type: "night_turn", to: arso }]);

    // Arsonist view contains no wolf votes or wolf identity
    const arsoView = viewFor(sRes.state, arso);
    expect(arsoView.players.find((p) => p.id === wolf)?.role).toBeNull();
    expect("nightState" in arsoView).toBe(false);

    // Wolf and villager views expose no doused list
    expect(viewFor(sRes.state, wolf).myDoused).toEqual([]);
    expect(viewFor(sRes.state, v1).myDoused).toEqual([]);
  });

  it("rejects dousing self, dead players, or already-doused players without spending the douse", () => {
    let s = startedWith(6, full({ werewolf: 1, arsonist: 1, villager: 4 }));
    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const [v0, v1, v2] = [idOf(s, "villager", 0), idOf(s, "villager", 1), idOf(s, "villager", 2)];

    s = wolfVotes(s, v0);
    expect(() => step(s, { type: "douse", playerId: arso, targetId: arso })).toThrow(/yourself/);
    expect(viewFor(s, arso).hasActed).toBe(false);

    s = step(s, { type: "douse", playerId: arso, targetId: v1 }).state;
    s = tieVoteToNight(s); // Night 2 (even)
    s = wolfVotes(s, v2); // kills v2
    s = tieVoteToNight(s); // Night 3 (odd)
    const v3 = idOf(s, "villager", 1); // alive villager other than v1
    s = wolfVotes(s, v3); // wolf targets v3 (will die when Night 3 resolves)

    // Self, dead (v0), and already-doused (v1) all rejected without spending Night 3 douse
    expect(() => step(s, { type: "douse", playerId: arso, targetId: arso })).toThrow(/yourself/);
    expect(() => step(s, { type: "douse", playerId: arso, targetId: v0 })).toThrow(/Target is dead/);
    expect(() => step(s, { type: "douse", playerId: arso, targetId: v1 })).toThrow(/already doused/);
    expect(s.phase).toBe("night");
    expect(viewFor(s, arso).hasActed).toBe(false);

    // Can still douse wolf (living and undoused, and not the wolf's kill target)
    s = step(s, { type: "douse", playerId: arso, targetId: wolf }).state;
    expect(s.phase).toBe("day");
    expect(s.doused).toContain(wolf);
  });

  it("removes a doused player from the doused list if they die another way, and skips odd night if all living targets are doused", () => {
    let s = startedWith(5, full({ werewolf: 1, arsonist: 1, villager: 3 }));
    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const [v0, v1, v2] = [idOf(s, "villager", 0), idOf(s, "villager", 1), idOf(s, "villager", 2)];

    // Night 1: wolf kills v0, Arsonist douses v1
    s = wolfVotes(s, v0);
    s = step(s, { type: "douse", playerId: arso, targetId: v1 }).state;
    expect(s.doused).toEqual([v1]);

    // Day 1 vote eliminates v1 -> removed from doused list
    s = everyoneVotes(openVote(s), v1, wolf);
    expect(s.doused).toEqual([]);
    expect(viewFor(s, arso).myDoused).toEqual([]);

    // Night 2 (even): wolf kills v2 -> 2 alive: wolf + arsonist (standoff!) -> Day 2
    expect(s.round).toBe(2);
    s = wolfVotes(s, v2);
    expect(s.phase).toBe("day");
    // Cannot ignite with empty doused list
    expect(() => step(s, { type: "ignite", playerId: arso })).toThrow(/Nobody living/);

    // Also test Night 1 same-night wolf kill removing doused target (if doused earlier):
    let s2 = startedWith(4, full({ werewolf: 1, arsonist: 1, villager: 2 }));
    const w2 = idOf(s2, "werewolf");
    const a2 = idOf(s2, "arsonist");
    const [u0, u1] = [idOf(s2, "villager", 0), idOf(s2, "villager", 1)];
    // Night 1: wolf kills u0, arso douses w2
    s2 = wolfVotes(s2, u0);
    s2 = step(s2, { type: "douse", playerId: a2, targetId: w2 }).state;
    // Day 1 tie -> Night 2: wolf kills u1 -> 2 alive (w2 + a2), w2 is already doused!
    s2 = tieVoteToNight(s2);
    s2 = wolfVotes(s2, u1);
    expect(s2.phase).toBe("day");
    expect(s2.doused).toEqual([w2]);
    // Day 2 tie -> Night 3 (odd): only living non-self target is w2, who is already doused -> night ends cleanly!
    s2 = tieVoteToNight(s2);
    expect(s2.round).toBe(3);
    s2 = step(s2, { type: "wolfVote", playerId: w2, targetId: a2 }).state;
    expect(s2.phase).toBe("ended");
    expect(s2.winner).toBe("evil");
  });

  it("handles the full 1 wolf + 1 Arsonist standoff (doused wolf -> ignite -> Arsonist wins; undoused -> tie -> wolf kills & wins) and standoff voting", () => {
    // Path A: wolf is doused before reaching 1v1 standoff -> Day 2 Arsonist ignites and wins
    let s1 = startedWith(4, full({ werewolf: 1, arsonist: 1, villager: 2 }));
    const w1 = idOf(s1, "werewolf");
    const a1 = idOf(s1, "arsonist");
    const [v0, v1] = [idOf(s1, "villager", 0), idOf(s1, "villager", 1)];
    s1 = wolfVotes(s1, v0);
    s1 = step(s1, { type: "douse", playerId: a1, targetId: w1 }).state;
    s1 = tieVoteToNight(s1);
    s1 = wolfVotes(s1, v1); // 2 alive: w1 + a1 -> standoff!
    expect(s1.phase).toBe("day");
    expect(s1.winner).toBeNull();

    const ignited = step(s1, { type: "ignite", playerId: a1 });
    expect(ignited.state.phase).toBe("ended");
    expect(ignited.state.winner).toBe("arsonist");
    expect(ignited.state.winners).toEqual([a1]);
    expect(ignited.state.doused).toEqual([]);
    expect(ignited.events.find((e) => e.type === "ignite_result")).toEqual({
      type: "ignite_result",
      to: "all",
      killedIds: [w1],
    });

    // Path B: wolf is NOT doused -> standoff voting (0-0, 1-0 stay in vote; 1-1 tie goes to night -> wolf kills & wins)
    let s2 = startedWith(4, full({ werewolf: 1, arsonist: 1, villager: 2 }));
    const w2 = idOf(s2, "werewolf");
    const a2 = idOf(s2, "arsonist");
    const [u0, u1] = [idOf(s2, "villager", 0), idOf(s2, "villager", 1)];
    s2 = wolfVotes(s2, u0);
    s2 = step(s2, { type: "douse", playerId: a2, targetId: u1 }).state;
    s2 = tieVoteToNight(s2);
    s2 = wolfVotes(s2, u1); // u1 killed Night 2 -> 2 alive: w2 + a2 -> Day 2 standoff!
    expect(s2.phase).toBe("day");
    expect(s2.winner).toBeNull();

    // 0-0 vote: openVote starts in "vote"
    const v00 = openVote(s2);
    expect(v00.phase).toBe("vote");

    // 1-0 vote: still waiting on the other player, stays in "vote"
    const v10 = step(v00, { type: "vote", playerId: w2, targetId: a2 }).state;
    expect(v10.phase).toBe("vote");

    // 1-1 tie vote: nobody voted out, goes to Night 3 (odd) -> wolf votes Arsonist, Arsonist acts/skips -> wolf kill resolves first and Evil wins
    const afterTie = step(v10, { type: "vote", playerId: a2, targetId: w2 }).state;
    expect(afterTie.phase).toBe("night");
    const afterWolf = step(afterTie, { type: "wolfVote", playerId: w2, targetId: a2 }).state;
    const ended = step(afterWolf, { type: "douse", playerId: a2, targetId: null }).state;
    expect(ended.phase).toBe("ended");
    expect(ended.winner).toBe("evil");
    expect(ended.winners).toEqual([w2]);
  });

  it("applies the standoff special case when the wolf is a Stalker", () => {
    let s = startedWith(4, full({ stalker: 1, arsonist: 1, villager: 2 }));
    const stalker = idOf(s, "stalker");
    const arso = idOf(s, "arsonist");
    const [v0, v1] = [idOf(s, "villager", 0), idOf(s, "villager", 1)];

    // Night 1: Stalker kills v0, Arsonist douses v1; Day 1 tie; Night 2: Stalker kills v1 -> Day 2 standoff
    s = wolfVotes(s, v0);
    s = step(s, { type: "douse", playerId: arso, targetId: v1 }).state;
    s = tieVoteToNight(s);
    s = wolfVotes(s, v1); // 2 alive: stalker + arso -> Day 2 standoff!
    expect(s.phase).toBe("day");
    expect(s.winner).toBeNull();

    // Undoused Stalker ties -> Night 3 (odd) -> Stalker kills Arsonist -> Evil wins
    const night3 = tieVoteToNight(s);
    expect(night3.phase).toBe("night");
    const afterStalker = step(night3, { type: "wolfVote", playerId: stalker, targetId: arso }).state;
    const ended = step(afterStalker, { type: "douse", playerId: arso, targetId: null }).state;
    expect(ended.phase).toBe("ended");
    expect(ended.winner).toBe("evil");
    expect(ended.winners).toEqual([stalker]);
  });

  it("resolves wolf kill before Arsonist douse in an odd-night standoff", () => {
    let sOdd = startedWith(4, full({ werewolf: 1, arsonist: 1, villager: 2 }));
    const w = idOf(sOdd, "werewolf");
    const a = idOf(sOdd, "arsonist");
    const [u0, u1] = [idOf(sOdd, "villager", 0), idOf(sOdd, "villager", 1)];
    sOdd = wolfVotes(sOdd, u0);
    sOdd = step(sOdd, { type: "douse", playerId: a, targetId: u1 }).state;
    sOdd = tieVoteToNight(sOdd); // Night 2 (even): 3 alive -> wolf kills u1 -> Day 2 (standoff)
    sOdd = wolfVotes(sOdd, u1);
    expect(sOdd.phase).toBe("day");
    sOdd = tieVoteToNight(sOdd); // Night 3 (odd): w + a alive, w NOT doused
    expect(sOdd.round).toBe(3);

    // Wolf votes Arsonist; Arsonist still gets their odd-night step to douse wolf, then wolf kill resolves first -> Evil wins
    sOdd = step(sOdd, { type: "wolfVote", playerId: w, targetId: a }).state;
    expect(sOdd.phase).toBe("night");
    expect(viewFor(sOdd, a).myNightTurn).toBe(true);
    const resolved = step(sOdd, { type: "douse", playerId: a, targetId: w }).state;
    expect(resolved.phase).toBe("ended");
    expect(resolved.winner).toBe("evil");
    expect(resolved.players.find((p) => p.id === a)!.alive).toBe(false);
    expect(resolved.players.find((p) => p.id === w)!.alive).toBe(true);
  });

  it("resolves multi-death ignite with 2+ Hunters one after another before checking win, and rejects ignite outside day", () => {
    let s = startedWith(7, full({ werewolf: 1, arsonist: 1, hunter: 2, villager: 3 }));
    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const [h0, h1] = [idOf(s, "hunter", 0), idOf(s, "hunter", 1)];
    const [v0, v1, v2] = [idOf(s, "villager", 0), idOf(s, "villager", 1), idOf(s, "villager", 2)];

    // Night 1 (odd): wolf kills v0, Arsonist douses h0
    s = wolfVotes(s, v0);
    s = step(s, { type: "douse", playerId: arso, targetId: h0 }).state;
    // Night 2 (even): wolf kills v1 -> Day 2
    s = tieVoteToNight(s);
    s = wolfVotes(s, v1);
    // Night 3 (odd): wolf kills v2, Arsonist douses h1 -> Day 3: alive = wolf, arso, h0 (doused), h1 (doused)
    s = tieVoteToNight(s);
    s = wolfVotes(s, v2);
    s = step(s, { type: "douse", playerId: arso, targetId: h1 }).state;

    // Cannot ignite during voting
    expect(() => step(openVote(s), { type: "ignite", playerId: arso })).toThrow(/during the day/);

    // Ignite kills BOTH h0 and h1 at once -> pauses in hunterShot, neither side wins yet
    const afterIgnite = step(s, { type: "ignite", playerId: arso });
    expect(afterIgnite.state.doused).toEqual([]);
    expect(afterIgnite.state.phase).toBe("hunterShot");
    expect(afterIgnite.state.winner).toBeNull();
    expect(afterIgnite.state.hunterShot).toMatchObject({ hunterIds: [h0, h1], next: "day" });
    expect(afterIgnite.events.find((e) => e.type === "ignite_result")).toEqual({
      type: "ignite_result",
      to: "all",
      killedIds: [h0, h1],
    });
    // Cannot ignite during hunterShot
    expect(() => step(afterIgnite.state, { type: "ignite", playerId: arso })).toThrow(/during the day/);

    // Branch A: h0 shoots wolf, then h1 STILL gets their shot -> h1 shoots Arsonist -> Good wins!
    const afterFirstShot = step(afterIgnite.state, { type: "hunterAction", playerId: h0, targetId: wolf }).state;
    expect(afterFirstShot.phase).toBe("hunterShot");
    expect(afterFirstShot.winner).toBeNull();
    expect(afterFirstShot.hunterShot).toMatchObject({ hunterIds: [h1], next: "day" });

    const goodWins = step(afterFirstShot, { type: "hunterAction", playerId: h1, targetId: arso }).state;
    expect(goodWins.phase).toBe("ended");
    expect(goodWins.winner).toBe("good");
  });

  it("lets Arsonist win by igniting everyone else, and handles neutral/Stalker ignite interactions", () => {
    // 1) Ignite everyone else -> Arsonist wins
    let s1 = startedWith(4, full({ werewolf: 1, arsonist: 1, villager: 2 }));
    const w = idOf(s1, "werewolf");
    const a = idOf(s1, "arsonist");
    const [v0, v1] = [idOf(s1, "villager", 0), idOf(s1, "villager", 1)];
    s1 = wolfVotes(s1, v0);
    s1 = step(s1, { type: "douse", playerId: a, targetId: w }).state;
    s1 = tieVoteToNight(s1);
    s1 = wolfVotes(s1, v1); // 2 alive: w (doused) + a
    const won = step(s1, { type: "ignite", playerId: a }).state;
    expect(won.phase).toBe("ended");
    expect(won.winner).toBe("arsonist");
    expect(won.doused).toEqual([]);

    // 2) Ignited Jester does not win; Hitman target ignited -> Hitman becomes Survivor; Stalker evilKills unchanged
    const pickLastRng = () => 0.99; // ensures Hitman targets a villager/Jester rather than someone else if possible
    let s2 = createGame("ABCD", "p0", "Player0");
    for (let i = 1; i < 8; i++) s2 = step(s2, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
    s2 = step(s2, {
      type: "setRoles",
      playerId: "p0",
      config: full({ stalker: 1, arsonist: 1, jester: 1, hitman: 1, villager: 4 }),
    }).state;
    s2 = transition(s2, { type: "start", playerId: "p0" }, pickLastRng).state;

    const stalker = idOf(s2, "stalker");
    const arso = idOf(s2, "arsonist");
    const jester = idOf(s2, "jester");
    const hitman = idOf(s2, "hitman");
    const target = s2.hitmanTargets[hitman];
    expect(target).toBeDefined();
    const spare = () =>
      s2.players.find((p) => p.alive && p.role === "villager" && p.id !== target)!.id;

    // Night 1 (odd): Stalker kills spare villager (evilKills=1), Arsonist douses Jester
    s2 = wolfVotes(s2, spare());
    s2 = step(s2, { type: "douse", playerId: arso, targetId: jester }).state;
    // Night 2 (even): Stalker kills spare villager (evilKills=2)
    s2 = tieVoteToNight(s2);
    s2 = wolfVotes(s2, spare());
    // Night 3 (odd): Stalker kills spare villager (evilKills=3), Arsonist douses Hitman's target (or skips if target === jester)
    s2 = tieVoteToNight(s2);
    s2 = wolfVotes(s2, spare());
    s2 = step(s2, { type: "douse", playerId: arso, targetId: target === jester ? null : target }).state;

    // Ignite Jester + Hitman's target (if target is jester, livingDoused has 1 player; either way both die/trigger)
    const afterIgnite = step(s2, { type: "ignite", playerId: arso }).state;
    expect(afterIgnite.players.find((p) => p.id === jester)!.alive).toBe(false);
    expect(afterIgnite.neutralWinners).toEqual([]); // Jester did NOT win on ignite
    expect(afterIgnite.players.find((p) => p.id === hitman)!.role).toBe("survivor"); // Hitman converted to Survivor
    expect(afterIgnite.evilKills).toBe(3); // ignite kills did NOT increment evilKills
  });

  it("times out an AFK Arsonist without stalling the night, mirroring an AFK Seer with no public clues", () => {
    let s = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 5; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    s = step(s, {
      type: "setRoles",
      playerId: "p0",
      config: full({ werewolf: 1, seer: 1, arsonist: 1, villager: 2 }),
    }).state;
    const t0 = 1_000;
    s = transition(s, { type: "start", playerId: "p0" }, rng, t0).state;

    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const v0 = idOf(s, "villager", 0);

    // Wolf votes -> opens Seer turn at t0
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: v0 }, rng, t0).state;
    expect(s.nightState.stepStartedAt).toBe(t0);
    expect(advanceIfTimedOut(s, t0 + NIGHT_STEP_TIMEOUT_MS - 1, rng)).toBeNull();

    // AFK Seer times out at t0 + NIGHT_STEP_TIMEOUT_MS -> opens Arsonist turn privately with no public events
    const seerTimeout = advanceIfTimedOut(s, t0 + NIGHT_STEP_TIMEOUT_MS, rng)!;
    expect(seerTimeout).not.toBeNull();
    expect(seerTimeout.events.filter((e) => e.to === "all")).toEqual([]);
    expect(seerTimeout.events.filter((e) => e.type === "night_turn")).toEqual([{ type: "night_turn", to: arso }]);
    expect(seerTimeout.state.nightState.stepStartedAt).toBe(t0 + NIGHT_STEP_TIMEOUT_MS);

    // Before another NIGHT_STEP_TIMEOUT_MS, Arsonist has not timed out yet
    expect(advanceIfTimedOut(seerTimeout.state, t0 + 2 * NIGHT_STEP_TIMEOUT_MS - 1, rng)).toBeNull();

    // AFK Arsonist times out at t0 + 2 * NIGHT_STEP_TIMEOUT_MS -> resolves night cleanly with no douse banked
    const arsoTimeout = advanceIfTimedOut(seerTimeout.state, t0 + 2 * NIGHT_STEP_TIMEOUT_MS, rng)!;
    expect(arsoTimeout).not.toBeNull();
    expect(arsoTimeout.state.phase).toBe("day");
    expect(arsoTimeout.state.doused).toEqual([]);
    expect(arsoTimeout.state.nightState.stepStartedAt).toBeNull();
    expect(arsoTimeout.events.filter((e) => e.to === "all")).toEqual([
      { type: "night_result", to: "all", killedId: v0 },
    ]);
  });

  it("times out an AFK Arsonist in an odd-night standoff so the wolf kill resolves and Evil wins", () => {
    let s = startedWith(4, full({ werewolf: 1, arsonist: 1, villager: 2 }));
    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const [v0, v1] = [idOf(s, "villager", 0), idOf(s, "villager", 1)];

    s = wolfVotes(s, v0);
    s = step(s, { type: "douse", playerId: arso, targetId: v1 }).state;
    s = tieVoteToNight(s);
    s = wolfVotes(s, v1); // Day 2: 2 alive (wolf + undoused arso) -> standoff
    s = tieVoteToNight(s); // Night 3 (odd)
    expect(s.round).toBe(3);

    const tWolf = 5_000;
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: arso }, rng, tWolf).state;
    expect(s.phase).toBe("night");

    const timedOut = advanceIfTimedOut(s, tWolf + NIGHT_STEP_TIMEOUT_MS, rng)!;
    expect(timedOut).not.toBeNull();
    expect(timedOut.state.phase).toBe("ended");
    expect(timedOut.state.winner).toBe("evil");
    expect(timedOut.state.winners).toEqual([wolf]);
  });

  it("resolves partial wolf votes with a unique plurality at 60s timeout", () => {
    let s = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 6; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    s = step(s, {
      type: "setRoles",
      playerId: "p0",
      config: full({ werewolf: 1, stalker: 1, seer: 1, villager: 3 }),
    }).state;
    const t0 = 1_000;
    s = transition(s, { type: "start", playerId: "p0" }, rng, t0).state;

    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");
    const v0 = idOf(s, "villager", 0);

    // Werewolf votes v0, Stalker is AFK
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: v0 }, rng, t0).state;
    expect(isNightStepTimedOut(s, t0 + NIGHT_STEP_TIMEOUT_MS)).toBe(false);
    expect(advanceIfTimedOut(s, t0 + WOLF_STEP_TIMEOUT_MS - 1, rng)).toBeNull();

    // At 60s, wolf step times out: partial vote for v0 stays, Seer turn opens with no public events
    expect(isNightStepTimedOut(s, t0 + WOLF_STEP_TIMEOUT_MS)).toBe(true);
    const afterWolfTimeout = advanceIfTimedOut(s, t0 + WOLF_STEP_TIMEOUT_MS, rng)!;
    expect(afterWolfTimeout).not.toBeNull();
    expect(afterWolfTimeout.events.filter((e) => e.to === "all")).toEqual([]);
    expect(afterWolfTimeout.events.filter((e) => e.type === "night_turn")).toEqual([{ type: "night_turn", to: seer }]);

    // Seer acts -> night resolves with v0 killed (unique plurality) and evilKills === 1
    const afterSeer = transition(
      afterWolfTimeout.state,
      { type: "seerAction", playerId: seer, targetId: wolf },
      rng,
      t0 + WOLF_STEP_TIMEOUT_MS + 1_000,
    );
    expect(afterSeer.state.phase).toBe("day");
    expect(afterSeer.state.players.find((p) => p.id === v0)!.alive).toBe(false);
    expect(afterSeer.state.evilKills).toBe(1);
    expect(afterSeer.events.find((e) => e.type === "night_result")).toEqual({
      type: "night_result",
      to: "all",
      killedId: v0,
    });
  });

  it("times out a solo AFK wolf at 60s with nobody killed", () => {
    let s = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 4; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    s = step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, villager: 3 }) }).state;
    const t0 = 2_000;
    s = transition(s, { type: "start", playerId: "p0" }, rng, t0).state;

    expect(advanceIfTimedOut(s, t0 + WOLF_STEP_TIMEOUT_MS - 1, rng)).toBeNull();
    const res = advanceIfTimedOut(s, t0 + WOLF_STEP_TIMEOUT_MS, rng)!;
    expect(res.state.phase).toBe("day");
    expect(res.state.players.every((p) => p.alive)).toBe(true);
    expect(res.events).toEqual([{ type: "night_result", to: "all", killedId: null }]);
  });
});

describe("wolf skip, ties, and live-vote privacy", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  it("allows wolves to vote no kill (null) with no death and no Stalker kill credit", () => {
    let s = startedWith(6, full({ werewolf: 1, stalker: 1, villager: 4 }));
    const wolf = idOf(s, "werewolf");
    const stalker = idOf(s, "stalker");

    s = step(s, { type: "wolfVote", playerId: wolf, targetId: null }).state;
    const res = step(s, { type: "wolfVote", playerId: stalker, targetId: null });
    expect(res.state.phase).toBe("day");
    expect(res.state.players.every((p) => p.alive)).toBe(true);
    expect(res.state.evilKills).toBe(0);
    expect(res.events.find((e) => e.type === "night_result")).toEqual({
      type: "night_result",
      to: "all",
      killedId: null,
    });
  });

  it("notifies living wolves privately on a tie (including target vs no-kill), lets them re-vote without resetting the 60s timer, and only gives live wolf votes to living wolf-pack members", () => {
    let s = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 8; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    s = step(s, {
      type: "setRoles",
      playerId: "p0",
      config: full({ werewolf: 1, stalker: 1, arsonist: 1, seer: 1, hunter: 1, detective: 1, villager: 2 }),
    }).state;
    const t0 = 10_000;
    s = transition(s, { type: "start", playerId: "p0" }, rng, t0).state;

    const wolf = idOf(s, "werewolf");
    const stalker = idOf(s, "stalker");
    const arso = idOf(s, "arsonist");
    const seer = idOf(s, "seer");
    const hunter = idOf(s, "hunter");
    const det = idOf(s, "detective");
    const v0 = idOf(s, "villager", 0);
    const v1 = idOf(s, "villager", 1);

    // Wolf votes v0 at t0 + 5_000 -> live vote visible ONLY to living wolf-pack members
    const first = transition(s, { type: "wolfVote", playerId: wolf, targetId: v0 }, rng, t0 + 5_000);
    const updated = first.events.filter((e) => e.type === "wolf_votes_updated");
    expect(updated).toHaveLength(2);
    expect(updated).toEqual(
      expect.arrayContaining([
        { type: "wolf_votes_updated", to: wolf, wolfVotes: { [wolf]: v0 }, tied: false },
        { type: "wolf_votes_updated", to: stalker, wolfVotes: { [wolf]: v0 }, tied: false },
      ]),
    );
    for (const nonWolf of [arso, seer, hunter, det, v0, v1]) {
      expect(first.events.some((e) => e.to === nonWolf)).toBe(false);
      expect(viewFor(first.state, nonWolf).wolfVotes).toEqual({});
      expect(viewFor(first.state, nonWolf).wolfTied).toBe(false);
    }
    expect(viewFor(first.state, stalker).wolfVotes).toEqual({ [wolf]: v0 });

    // Stalker votes null ("no kill") at t0 + 20_000 -> tied between v0 and null!
    const tiedRes = transition(first.state, { type: "wolfVote", playerId: stalker, targetId: null }, rng, t0 + 20_000);
    expect(tiedRes.state.phase).toBe("night");
    expect(tiedRes.state.nightState.step).toBe(0);
    expect(tiedRes.state.nightState.stepStartedAt).toBe(t0); // timer did NOT reset on tie!
    expect(tiedRes.state.nightState.wolfTied).toBe(true);
    expect(viewFor(tiedRes.state, wolf).wolfTied).toBe(true);
    expect(viewFor(tiedRes.state, stalker).wolfTied).toBe(true);
    expect(viewFor(tiedRes.state, arso).wolfTied).toBe(false);
    expect(viewFor(tiedRes.state, arso).wolfVotes).toEqual({});
    const tiedEvs = tiedRes.events.filter((e) => e.type === "wolf_vote_tied");
    expect(tiedEvs).toHaveLength(2);
    expect(tiedEvs).toEqual(
      expect.arrayContaining([
        { type: "wolf_vote_tied", to: wolf },
        { type: "wolf_vote_tied", to: stalker },
      ]),
    );
    expect(tiedRes.events.filter((e) => e.to === "all")).toEqual([]);

    // Re-vote at t0 + 30_000: Stalker switches to v1 -> still tied (v0 vs v1), timer STILL at t0
    const retied = transition(tiedRes.state, { type: "wolfVote", playerId: stalker, targetId: v1 }, rng, t0 + 30_000);
    expect(retied.state.phase).toBe("night");
    expect(retied.state.nightState.stepStartedAt).toBe(t0);

    // Branch A: if they don't break the tie before t0 + WOLF_STEP_TIMEOUT_MS, timeout resolves with NO kill
    const timedOut = advanceIfTimedOut(retied.state, t0 + WOLF_STEP_TIMEOUT_MS, rng)!;
    expect(timedOut).not.toBeNull();
    expect(timedOut.state.nightState.step).toBe(1); // moved to Seer
    const afterSeer = step(timedOut.state, { type: "seerAction", playerId: seer, targetId: wolf }).state;
    const afterArso = step(afterSeer, { type: "douse", playerId: arso, targetId: v0 }).state;
    expect(afterArso.phase).toBe("day");
    expect(afterArso.players.every((p) => p.alive)).toBe(true);
    expect(afterArso.evilKills).toBe(0);

    // Branch B: Stalker breaks the tie by switching to v0 at t0 + 40_000 -> advances to Seer
    const broken = transition(retied.state, { type: "wolfVote", playerId: stalker, targetId: v0 }, rng, t0 + 40_000);
    expect(broken.state.nightState.wolfTied).toBe(false);
    expect(broken.state.nightState.step).toBe(1);

    // Dead wolf-pack member receives no live wolf votes or events on Night 2
    let day = step(broken.state, { type: "seerAction", playerId: seer, targetId: wolf }).state;
    day = step(day, { type: "douse", playerId: arso, targetId: v1 }).state;
    const night2 = everyoneVotes(openVote(day), stalker, wolf); // Stalker voted out -> dead
    const n2Wolf = step(night2, { type: "wolfVote", playerId: wolf, targetId: v1 });
    expect(n2Wolf.events.some((e) => e.to === stalker)).toBe(false);
    expect(viewFor(n2Wolf.state, stalker).wolfVotes).toEqual({});
    expect(viewFor(n2Wolf.state, stalker).wolfTied).toBe(false);
  });
});

describe("day vote", () => {
  it("a tie eliminates nobody and starts the next night", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");

    s = step(s, { type: "vote", playerId: wolf, targetId: seer }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: villager, targetId: wolf }).state;

    expect(s.players.filter((p) => p.alive)).toHaveLength(3);
    expect(s.phase).toBe("night");
    expect(s.round).toBe(2);
  });

  it("villagers win when the last werewolf is voted out", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");

    s = step(s, { type: "vote", playerId: wolf, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: wolf }).state;
    const res = step(s, { type: "vote", playerId: villager, targetId: wolf });

    expect(res.state.phase).toBe("ended");
    expect(res.state.winner).toBe("good");
    expect(res.events.find((e) => e.type === "game_ended")).toBeDefined();
  });

  it("werewolves win when they equal the remaining villagers", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");

    s = step(s, { type: "vote", playerId: wolf, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: villager }).state;
    const res = step(s, { type: "vote", playerId: villager, targetId: seer });

    expect(res.state.winner).toBe("evil");
  });

  it("handles skip vote ties, skip beating a player, and a player beating skip", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    const villager = idOf(afterNight, "villager");

    // 1) Skip ties top player (1 wolf vs 1 skip vs 1 villager -> 1-1-1 tie) -> nobody out -> night
    let s1 = openVote(afterNight);
    s1 = step(s1, { type: "vote", playerId: wolf, targetId: villager }).state;
    s1 = step(s1, { type: "vote", playerId: seer, targetId: wolf }).state;
    s1 = step(s1, { type: "vote", playerId: villager, targetId: null }).state;
    expect(s1.phase).toBe("night");
    expect(s1.players.filter((p) => p.alive)).toHaveLength(3);

    // 2) Skip beats top player (2 skip vs 1 wolf) -> nobody out -> night
    let s2 = openVote(afterNight);
    s2 = step(s2, { type: "vote", playerId: wolf, targetId: null }).state;
    s2 = step(s2, { type: "vote", playerId: seer, targetId: null }).state;
    s2 = step(s2, { type: "vote", playerId: villager, targetId: wolf }).state;
    expect(s2.phase).toBe("night");
    expect(s2.players.filter((p) => p.alive)).toHaveLength(3);

    // 3) Player beats skip (2 wolf vs 1 skip) -> wolf eliminated -> good wins
    let s3 = openVote(afterNight);
    s3 = step(s3, { type: "vote", playerId: wolf, targetId: null }).state;
    s3 = step(s3, { type: "vote", playerId: seer, targetId: wolf }).state;
    s3 = step(s3, { type: "vote", playerId: villager, targetId: wolf }).state;
    expect(s3.phase).toBe("ended");
    expect(s3.winner).toBe("good");
  });

  it("resolves voting on the 60s timeout using ballots cast so far", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    const villager = idOf(afterNight, "villager");
    const tVote = 20_000;

    let s = step(afterNight, { type: "startVote", playerId: seer }).state;
    s = transition(s, { type: "startVote", playerId: villager }, rng, tVote).state;
    expect(s.phase).toBe("vote");
    expect(s.voteStartedAt).toBe(tVote);
    expect(isVoteTimedOut(s, tVote + VOTE_TIMEOUT_MS - 1)).toBe(false);

    // Branch A: 0 ballots cast at timeout -> nobody eliminated -> night
    const emptyTimeout = advanceIfTimedOut(s, tVote + VOTE_TIMEOUT_MS, rng)!;
    expect(emptyTimeout.state.phase).toBe("night");
    expect(emptyTimeout.state.voteStartedAt).toBeNull();
    expect(emptyTimeout.events.find((e) => e.type === "vote_result")).toMatchObject({ eliminatedId: null });

    // Branch B: 1 vote for wolf, others AFK -> wolf eliminated -> good wins
    const oneVote = transition(s, { type: "vote", playerId: seer, targetId: wolf }, rng, tVote + 1_000).state;
    const pluralTimeout = advanceIfTimedOut(oneVote, tVote + VOTE_TIMEOUT_MS, rng)!;
    expect(pluralTimeout.state.phase).toBe("ended");
    expect(pluralTimeout.state.winner).toBe("good");

    // Branch C: 1 vote for wolf + 1 skip, 3rd AFK -> tie -> nobody eliminated -> night
    const tiedSkip = transition(oneVote, { type: "vote", playerId: wolf, targetId: null }, rng, tVote + 2_000).state;
    const tiedTimeout = advanceIfTimedOut(tiedSkip, tVote + VOTE_TIMEOUT_MS, rng)!;
    expect(tiedTimeout.state.phase).toBe("night");
    expect(tiedTimeout.events.find((e) => e.type === "vote_result")).toMatchObject({ eliminatedId: null });
  });
});

describe("startVote majority and canStartVote", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  it("requires a strict majority, allows retracting, gives the host no special power, resets each day, and rejects dead players / hunterShot", () => {
    // 5 players -> wolf kills 1 Night 1 -> 4 living on Day 1 (strict majority = 3)
    let s = playNight(startedGame(5), idOf(startedGame(5), "villager", 0)).state;
    const host = s.hostId;
    const living = s.players.filter((p) => p.alive).map((p) => p.id);
    expect(living).toHaveLength(4);
    expect(viewFor(s, host).startVoteNeeded).toBe(3);
    expect(canStartVote(s, host)).toBe(true);

    // Host vote alone does not start voting
    s = step(s, { type: "startVote", playerId: host }).state;
    expect(s.phase).toBe("day");
    expect(viewFor(s, host).startVoteCount).toBe(1);
    expect(viewFor(s, host).iVotedToStart).toBe(true);

    // Second vote -> 2/3, still day
    s = step(s, { type: "startVote", playerId: living[1] }).state;
    expect(s.phase).toBe("day");
    expect(viewFor(s, host).startVoteCount).toBe(2);

    // Retracting drops back to 1/3
    s = step(s, { type: "startVote", playerId: living[1], retract: true }).state;
    expect(viewFor(s, host).startVoteCount).toBe(1);
    expect(viewFor(s, living[1]).iVotedToStart).toBe(false);

    // Two more votes -> 3/3 -> opens voting
    s = step(s, { type: "startVote", playerId: living[1] }).state;
    s = step(s, { type: "startVote", playerId: living[2] }).state;
    expect(s.phase).toBe("vote");

    // Tie vote -> Night 2 -> Day 2 resets startVoteVotes to 0
    s = step(s, { type: "vote", playerId: living[0], targetId: living[1] }).state;
    s = step(s, { type: "vote", playerId: living[1], targetId: living[2] }).state;
    s = step(s, { type: "vote", playerId: living[2], targetId: living[0] }).state;
    s = step(s, { type: "vote", playerId: living[3], targetId: living[0] }).state; // living[0] has 2? wait: tie 1-1-1-1:
    // Note: living[0] got 2 votes (from 2 and 3)! Let's test reset after an explicit tie with 3 living or skip vote:
    // Actually Night 2 only runs if nobody dies! Let's assert reset using a clean 4-player game with skip votes:
    let s4 = finishNightOne(startedGame(4)).s; // 3 living: wolf, seer, villager
    const v3 = s4.players.filter((p) => p.alive).map((p) => p.id);
    s4 = step(s4, { type: "startVote", playerId: v3[0] }).state; // 1/2
    s4 = step(s4, { type: "startVote", playerId: v3[1] }).state; // 2/2 -> vote
    s4 = step(s4, { type: "vote", playerId: v3[0], targetId: null }).state;
    s4 = step(s4, { type: "vote", playerId: v3[1], targetId: null }).state;
    s4 = step(s4, { type: "vote", playerId: v3[2], targetId: null }).state; // Night 2
    s4 = step(s4, { type: "wolfVote", playerId: idOf(s4, "werewolf"), targetId: null }).state;
    s4 = step(s4, { type: "seerAction", playerId: idOf(s4, "seer"), targetId: idOf(s4, "werewolf") }).state;
    expect(s4.phase).toBe("day");
    expect(viewFor(s4, v3[0]).startVoteCount).toBe(0);

    // Dead player cannot vote to start
    const deadId = s4.players.find((p) => !p.alive)!.id;
    expect(canStartVote(s4, deadId)).toBe(false);

    // Rejected during hunterShot
    const fresh5 = startedGame(5);
    const paused = playNight(fresh5, idOf(fresh5, "hunter")).state;
    expect(paused.phase).toBe("hunterShot");
    expect(canStartVote(paused, paused.players.find((p) => p.alive)!.id)).toBe(false);
    expect(() => step(paused, { type: "startVote", playerId: paused.players.find((p) => p.alive)!.id })).toThrow(
      /discussion/,
    );
  });

  it("recounts startVoteVotes after a daytime death and immediately opens voting if strict majority is now met", () => {
    // 8 players -> Night 1 wolf kills villager (7 living), Night 2 wolf kills villager (6 living -> Day 2, Detective has 1 guess)
    let s = startedWith(8, full({ werewolf: 1, detective: 1, hunter: 1, villager: 5 }));
    const wolf = idOf(s, "werewolf");
    const det = idOf(s, "detective");
    const hunter = idOf(s, "hunter");

    s = step(s, { type: "wolfVote", playerId: wolf, targetId: idOf(s, "villager", 0) }).state;
    // Day 1: 7 living (need 4). Skip vote to Night 2:
    s = openVote(s);
    for (const p of s.players.filter((x) => x.alive)) {
      s = step(s, { type: "vote", playerId: p.id, targetId: null }).state;
    }
    s = step(s, { type: "wolfVote", playerId: wolf, targetId: idOf(s, "villager", 0) }).state;
    // Day 2: 6 living (strict majority = 4). Three living players (not including Hunter) vote to start: 3/4
    expect(s.phase).toBe("day");
    const voters = s.players.filter((p) => p.alive && p.id !== hunter).slice(0, 3);
    for (const v of voters) s = step(s, { type: "startVote", playerId: v.id }).state;
    expect(s.phase).toBe("day");
    expect(viewFor(s, det).startVoteCount).toBe(3);
    expect(viewFor(s, det).startVoteNeeded).toBe(4);

    // Detective guesses Hunter -> Hunter dies and shoots another non-voter villager -> 4 living left (need 3), 3 startVotes remain -> opens voting automatically!
    const paused = step(s, { type: "guess", playerId: det, targetId: hunter, role: "hunter" }).state;
    expect(paused.phase).toBe("hunterShot");
    const nonVoter = paused.players.find(
      (p) => p.alive && !voters.some((v) => v.id === p.id),
    )!.id;
    const afterShot = step(paused, { type: "hunterAction", playerId: hunter, targetId: nonVoter });
    expect(afterShot.state.phase).toBe("vote");
    expect(afterShot.events.some((e) => e.type === "vote_started")).toBe(true);
  });

  it("recounts when 4 living players have 2 start-vote votes and a non-voter dies leaving 3 living", () => {
    // 5 players: wolf, arsonist, 3 villagers -> Night 1: wolf kills v0, Arsonist douses v1 -> 4 living on Day 1 (need 3)
    let s = startedWith(5, full({ werewolf: 1, arsonist: 1, villager: 3 }));
    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const v0 = idOf(s, "villager", 0);
    const v1 = idOf(s, "villager", 1);
    const v2 = idOf(s, "villager", 2);

    s = step(s, { type: "wolfVote", playerId: wolf, targetId: v0 }).state;
    s = step(s, { type: "douse", playerId: arso, targetId: v1 }).state;
    expect(s.phase).toBe("day");
    expect(s.players.filter((p) => p.alive)).toHaveLength(4);
    expect(viewFor(s, arso).startVoteNeeded).toBe(3);

    // 2 living players cast start-vote votes -> 2/3, still day (with 3 living, a 2nd vote already opens voting since need = 2)
    s = step(s, { type: "startVote", playerId: wolf }).state;
    s = step(s, { type: "startVote", playerId: v2 }).state;
    expect(s.phase).toBe("day");
    expect(viewFor(s, arso).startVoteCount).toBe(2);

    // Non-voter v1 is ignited and dies -> 3 living players remain (strict majority drops to 2) -> voting starts immediately!
    const res = step(s, { type: "ignite", playerId: arso });
    expect(res.state.players.filter((p) => p.alive)).toHaveLength(3);
    expect(res.state.phase).toBe("vote");
    expect(res.events.some((e) => e.type === "vote_started")).toBe(true);
  });
});

describe("viewFor", () => {
  it("hides other players' roles from a villager", () => {
    const s = startedGame(4);
    const villager = idOf(s, "villager");
    const view = viewFor(s, villager);
    expect(view.me?.role).toBe("villager");
    for (const p of view.players) {
      if (p.id !== villager) expect(p.role).toBeNull();
    }
  });

  it("lets werewolves see each other but nobody else", () => {
    const s = startedGame(8);
    const wolves = s.players.filter((p) => p.role === "werewolf").map((p) => p.id);
    const view = viewFor(s, wolves[0]);
    const visible = view.players.filter((p) => p.role !== null).map((p) => p.id);
    expect(visible.sort()).toEqual([...wolves].sort());
  });

  it("tells everyone whose shot it is during the hunterShot phase", () => {
    const s = startedGame(5);
    const hunter = idOf(s, "hunter");
    const paused = playNight(s, hunter).state;
    const view = viewFor(paused, idOf(paused, "villager"));
    expect(view.phase).toBe("hunterShot");
    expect(view.hunterShot).toMatchObject({ hunterId: hunter });
    expect(typeof view.hunterShot?.shotStartedAt).toBe("number");
  });

  it("reveals everyone's role when the game has ended", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");
    s = step(s, { type: "vote", playerId: wolf, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: wolf }).state;
    s = step(s, { type: "vote", playerId: villager, targetId: wolf }).state;

    const view = viewFor(s, villager);
    expect(view.players.every((p) => p.role !== null)).toBe(true);
  });

  it("only exposes nightStepDeadline to living players whose night turn it is, and exposes public phase timestamps", () => {
    const t0 = 10_000;
    const full = { ...NO_ROLES, werewolf: 1, seer: 1, arsonist: 1, villager: 2 };
    let s = createGame("ABCD", "p0", "Player0");
    for (let i = 1; i < 5; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `Player${i}` }).state;
    s = step(s, { type: "setRoles", playerId: "p0", config: full }).state;
    s = transition(s, { type: "start", playerId: "p0" }, rng, t0).state;

    const wolf = idOf(s, "werewolf");
    const seer = idOf(s, "seer");
    const arso = idOf(s, "arsonist");
    const villager = idOf(s, "villager");

    // Wolf step: only wolf sees deadline (60s)
    expect(viewFor(s, wolf).nightStepDeadline).toEqual({ startedAt: t0, durationMs: WOLF_STEP_TIMEOUT_MS });
    expect(viewFor(s, seer).nightStepDeadline).toBeNull();
    expect(viewFor(s, arso).nightStepDeadline).toBeNull();
    expect(viewFor(s, villager).nightStepDeadline).toBeNull();

    // Seer step: only Seer sees deadline (30s)
    const tSeer = t0 + 5_000;
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: villager }, rng, tSeer).state;
    expect(viewFor(s, wolf).nightStepDeadline).toBeNull();
    expect(viewFor(s, seer).nightStepDeadline).toEqual({ startedAt: tSeer, durationMs: NIGHT_STEP_TIMEOUT_MS });
    expect(viewFor(s, arso).nightStepDeadline).toBeNull();
    expect(viewFor(s, villager).nightStepDeadline).toBeNull();

    // Arsonist step: only Arsonist sees deadline (30s)
    const tArso = t0 + 10_000;
    s = transition(s, { type: "seerAction", playerId: seer, targetId: wolf }, rng, tArso).state;
    expect(viewFor(s, wolf).nightStepDeadline).toBeNull();
    expect(viewFor(s, seer).nightStepDeadline).toBeNull();
    expect(viewFor(s, arso).nightStepDeadline).toEqual({ startedAt: tArso, durationMs: NIGHT_STEP_TIMEOUT_MS });
    expect(viewFor(s, villager).nightStepDeadline).toBeNull();

    // Day: dayStartedAt exposed, nightStepDeadline null
    const tDay = t0 + 15_000;
    s = transition(s, { type: "douse", playerId: arso, targetId: seer }, rng, tDay).state;
    expect(s.phase).toBe("day");
    expect(viewFor(s, seer).dayStartedAt).toBe(tDay);
    expect(viewFor(s, seer).voteStartedAt).toBeNull();
    expect(viewFor(s, seer).nightStepDeadline).toBeNull();

    // Vote: voteStartedAt exposed, dayStartedAt null
    const tVote = t0 + 20_000;
    const living = s.players.filter((p) => p.alive);
    for (let i = 0; i < 3; i++) {
      s = transition(s, { type: "startVote", playerId: living[i].id }, rng, tVote).state;
    }
    expect(s.phase).toBe("vote");
    expect(viewFor(s, seer).voteStartedAt).toBe(tVote);
    expect(viewFor(s, seer).dayStartedAt).toBeNull();
  });
});

describe("legacy state compatibility", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  function stripPhase3(state: GameState): GameState {
    const legacy = structuredClone(state) as unknown as Record<string, unknown>;
    delete legacy.guesses;
    delete legacy.evilKills;
    delete legacy.dayGrantRound;
    return legacy as unknown as GameState;
  }

  it("handles missing guesses and evilKills when a night kill awards a Stalker guess", () => {
    const base = startedWith(6, full({ stalker: 1, villager: 5 }));
    const stalker = idOf(base, "stalker");
    const victim = idOf(base, "villager", 0);
    const legacy = { ...stripPhase3(base), evilKills: 1 } as GameState;

    const res = step(legacy, { type: "wolfVote", playerId: stalker, targetId: victim });
    expect(res.state.phase).toBe("day");
    expect(res.state.evilKills).toBe(2);
    expect(res.state.guesses).toEqual({ [stalker]: 1 });
    expect(viewFor(res.state, stalker).myGuesses).toBe(1);
  });

  it("handles missing guesses and dayGrantRound when a Detective enters Day 2", () => {
    const base = startedWith(6, full({ werewolf: 1, detective: 1, villager: 4 }));
    const wolf = idOf(base, "werewolf");
    const det = idOf(base, "detective");
    const victim = idOf(base, "villager", 0);
    const legacy = { ...stripPhase3(base), round: 2 } as GameState;

    const res = step(legacy, { type: "wolfVote", playerId: wolf, targetId: victim });
    expect(res.state.phase).toBe("day");
    expect(res.state.dayGrantRound).toBe(2);
    expect(res.state.guesses).toEqual({ [det]: 1 });
    expect(viewFor(res.state, det).myGuesses).toBe(1);
  });

  it("rejects guess cleanly and renders viewFor when guesses is missing", () => {
    const base = startedWith(5, full({ werewolf: 1, detective: 1, villager: 3 }));
    const wolf = idOf(base, "werewolf");
    const det = idOf(base, "detective");
    const day = step(base, { type: "wolfVote", playerId: wolf, targetId: idOf(base, "villager", 0) }).state;
    const legacy = stripPhase3(day);

    expect(viewFor(legacy, det).myGuesses).toBe(0);
    expect(() =>
      step(legacy, { type: "guess", playerId: det, targetId: wolf, role: "werewolf" }),
    ).toThrow(/no guesses/);
  });

  it("starts a legacy lobby whose roleConfig omits detective and stalker", () => {
    let lobby = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 4; i++) lobby = step(lobby, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    const legacyLobby = stripPhase3(lobby) as unknown as Record<string, unknown>;
    legacyLobby.roleConfig = { werewolf: 1, seer: 1, hunter: 0, villager: 2, jester: 0, hitman: 0, survivor: 0 };

    const started = step(legacyLobby as unknown as GameState, { type: "start", playerId: "p0" }).state;
    expect(started.phase).toBe("night");
    expect(started.guesses).toEqual({});
    expect(started.evilKills).toBe(0);
    expect(started.dayGrantRound).toBe(0);
    expect(started.roleConfig).toEqual({
      werewolf: 1,
      stalker: 0,
      arsonist: 0,
      seer: 1,
      hunter: 0,
      detective: 0,
      villager: 2,
      jester: 0,
      hitman: 0,
      survivor: 0,
    });
  });

  it("loads and transitions a pre-Phase-4 Redis room missing doused, arsonistTargets, and arsonist config", () => {
    const base = startedWith(4, full({ werewolf: 1, arsonist: 1, villager: 2 }));
    const wolf = idOf(base, "werewolf");
    const arso = idOf(base, "arsonist");
    const v0 = idOf(base, "villager", 0);
    const v1 = idOf(base, "villager", 1);

    const legacy = structuredClone(base) as unknown as Record<string, unknown>;
    delete legacy.doused;
    delete legacy.startVoteVotes;
    delete legacy.voteStartedAt;
    delete (legacy.nightState as Record<string, unknown>).arsonistTargets;
    delete (legacy.nightState as Record<string, unknown>).stepStartedAt;
    delete (legacy.nightState as Record<string, unknown>).wolfTied;
    expect(advanceIfTimedOut(legacy as unknown as GameState, 999_999, rng)).toBeNull();

    const afterWolf = step(legacy as unknown as GameState, { type: "wolfVote", playerId: wolf, targetId: v0 }).state;
    expect(afterWolf.doused).toEqual([]);
    expect(afterWolf.nightState.arsonistTargets).toEqual({});

    const afterDouse = step(afterWolf, { type: "douse", playerId: arso, targetId: v1 }).state;
    expect(afterDouse.doused).toEqual([v1]);
    expect(viewFor(afterDouse, arso).myDoused).toEqual([v1]);

    // returnToLobby clears doused as well
    const ended = everyoneVotes(openVote(afterDouse), wolf, arso);
    expect(ended.phase).toBe("ended");
    const back = step(ended, { type: "returnToLobby", playerId: "p0" }).state;
    expect(back.doused).toEqual([]);
  });

  it("loads a legacy Redis room missing dayStartedAt, dayPausedAt, shotStartedAt, and dayDurationSeconds", () => {
    const base = startedWith(5, full({ werewolf: 1, hunter: 1, villager: 3 }));
    const wolf = idOf(base, "werewolf");
    const hunter = idOf(base, "hunter");
    const v0 = idOf(base, "villager", 0);

    // Legacy room in day phase without dayStartedAt / dayPausedAt / settings.dayDurationSeconds
    const day = step(base, { type: "wolfVote", playerId: wolf, targetId: v0 }).state;
    const legacyDay = structuredClone(day) as unknown as Record<string, unknown>;
    delete legacyDay.dayStartedAt;
    delete legacyDay.dayPausedAt;
    delete (legacyDay.settings as Record<string, unknown>).dayDurationSeconds;
    expect(isDayTimedOut(legacyDay as unknown as GameState, 9_999_999)).toBe(false);
    expect(advanceIfTimedOut(legacyDay as unknown as GameState, 9_999_999, rng)).toBeNull();
    expect(viewFor(legacyDay as unknown as GameState, wolf).settings.dayDurationSeconds).toBe(
      DEFAULT_DAY_DURATION_SECONDS,
    );

    // Legacy room in hunterShot phase without shotStartedAt
    const paused = step(base, { type: "wolfVote", playerId: wolf, targetId: hunter }).state;
    const legacyHunter = structuredClone(paused) as unknown as Record<string, unknown>;
    delete legacyHunter.dayStartedAt;
    delete legacyHunter.dayPausedAt;
    delete (legacyHunter.hunterShot as Record<string, unknown>).shotStartedAt;
    expect(isHunterShotTimedOut(legacyHunter as unknown as GameState, 9_999_999)).toBe(false);
    expect(advanceIfTimedOut(legacyHunter as unknown as GameState, 9_999_999, rng)).toBeNull();

    const afterShot = step(legacyHunter as unknown as GameState, {
      type: "hunterAction",
      playerId: hunter,
      targetId: v0,
    }).state;
    expect(afterShot.phase).toBe("day");
    expect(typeof afterShot.dayStartedAt).toBe("number");
  });
});

describe("hunterShot and day discussion timeouts", () => {
  const full = (c: Partial<RoleConfig>): RoleConfig => ({ ...NO_ROLES, ...c });

  it("skips a single AFK Hunter after HUNTER_SHOT_TIMEOUT_MS without shooting", () => {
    const t0 = 10_000;
    const s = startedWith(5, full({ werewolf: 1, hunter: 1, villager: 3 }));
    const wolf = idOf(s, "werewolf");
    const hunter = idOf(s, "hunter");

    const paused = transition(s, { type: "wolfVote", playerId: wolf, targetId: hunter }, rng, t0).state;
    expect(paused.phase).toBe("hunterShot");
    expect(paused.hunterShot).toEqual({ hunterIds: [hunter], next: "day", shotStartedAt: t0 });
    expect(isHunterShotTimedOut(paused, t0 + HUNTER_SHOT_TIMEOUT_MS - 1)).toBe(false);
    expect(advanceIfTimedOut(paused, t0 + HUNTER_SHOT_TIMEOUT_MS - 1, rng)).toBeNull();

    const timedOut = advanceIfTimedOut(paused, t0 + HUNTER_SHOT_TIMEOUT_MS, rng)!;
    expect(timedOut).not.toBeNull();
    expect(timedOut.state.phase).toBe("day");
    expect(timedOut.state.hunterShot).toBeNull();
    expect(timedOut.state.dayStartedAt).toBe(t0 + HUNTER_SHOT_TIMEOUT_MS);
    expect(timedOut.events.some((e) => e.type === "hunter_shot")).toBe(false);
    expect(timedOut.state.players.filter((p) => p.alive)).toHaveLength(4);
  });

  it("skips an AFK first Hunter in a 2-Hunter queue and gives the second Hunter a fresh 45s", () => {
    const t0 = 50_000;
    let s = startedWith(6, full({ arsonist: 1, werewolf: 1, hunter: 2, villager: 2 }));
    const wolf = idOf(s, "werewolf");
    const arso = idOf(s, "arsonist");
    const h0 = idOf(s, "hunter", 0);
    const h1 = idOf(s, "hunter", 1);

    // Night 1: wolf skips, arso douses h0
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: null }, rng, t0).state;
    s = transition(s, { type: "douse", playerId: arso, targetId: h0 }, rng, t0).state;
    // Day 1 -> skip vote -> Night 2 -> Day 2
    s = openVote(s);
    for (const p of s.players.filter((x) => x.alive)) {
      s = transition(s, { type: "vote", playerId: p.id, targetId: null }, rng, t0).state;
    }
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: null }, rng, t0).state;
    // Night 3: wolf skips, arso douses h1
    s = openVote(s);
    for (const p of s.players.filter((x) => x.alive)) {
      s = transition(s, { type: "vote", playerId: p.id, targetId: null }, rng, t0).state;
    }
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: null }, rng, t0).state;
    s = transition(s, { type: "douse", playerId: arso, targetId: h1 }, rng, t0).state;

    // Day 3: Arsonist ignites both Hunters -> hunterShot queue [h0, h1]
    const tIgnite = t0 + 5_000;
    const paused = transition(s, { type: "ignite", playerId: arso }, rng, tIgnite).state;
    expect(paused.phase).toBe("hunterShot");
    expect(paused.hunterShot).toEqual({ hunterIds: [h0, h1], next: "day", shotStartedAt: tIgnite });

    // After 45s, h0 is AFK -> skipped without shooting; h1 gets a fresh 45s from tSecond
    const tSecond = tIgnite + HUNTER_SHOT_TIMEOUT_MS;
    const afterFirstTimeout = advanceIfTimedOut(paused, tSecond, rng)!;
    expect(afterFirstTimeout.state.phase).toBe("hunterShot");
    expect(afterFirstTimeout.state.hunterShot).toEqual({
      hunterIds: [h1],
      next: "day",
      shotStartedAt: tSecond,
    });
    expect(afterFirstTimeout.events.some((e) => e.type === "hunter_shot")).toBe(false);
    expect(viewFor(afterFirstTimeout.state, arso).hunterShot).toEqual({ hunterId: h1, shotStartedAt: tSecond });

    // At tSecond + 44_999, h1 STILL has time left and is not skipped
    expect(advanceIfTimedOut(afterFirstTimeout.state, tSecond + HUNTER_SHOT_TIMEOUT_MS - 1, rng)).toBeNull();

    // Branch A: h1 takes their shot in time -> returns to day
    const shotRes = transition(
      afterFirstTimeout.state,
      { type: "hunterAction", playerId: h1, targetId: idOf(afterFirstTimeout.state, "villager") },
      rng,
      tSecond + 10_000,
    ).state;
    expect(shotRes.phase).toBe("day");
    expect(shotRes.hunterShot).toBeNull();

    // Branch B: h1 is also AFK at tSecond + 45_000 -> skipped and game returns to day
    const bothTimedOut = advanceIfTimedOut(
      afterFirstTimeout.state,
      tSecond + HUNTER_SHOT_TIMEOUT_MS,
      rng,
    )!;
    expect(bothTimedOut.state.phase).toBe("day");
    expect(bothTimedOut.state.hunterShot).toBeNull();
    expect(bothTimedOut.state.players.filter((p) => p.alive)).toHaveLength(4);
  });

  it("auto-starts voting when dayDurationSeconds expires and does not reset on startVote retract", () => {
    let s = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 5; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    s = step(s, { type: "setSettings", playerId: "p0", settings: { endGameOnNeutralWin: false, dayDurationSeconds: 60 } })
      .state;
    s = step(s, { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, villager: 4 }) }).state;
    s = step(s, { type: "start", playerId: "p0" }).state;

    const tDayStart = 100_000;
    const day = transition(
      s,
      { type: "wolfVote", playerId: idOf(s, "werewolf"), targetId: idOf(s, "villager", 0) },
      rng,
      tDayStart,
    ).state;
    expect(day.phase).toBe("day");
    expect(day.dayStartedAt).toBe(tDayStart);

    // Vote to start voting then retract midway -> dayStartedAt must NOT reset
    const v1 = day.players.find((p) => p.alive)!.id;
    const afterVote = transition(day, { type: "startVote", playerId: v1 }, rng, tDayStart + 20_000).state;
    const afterRetract = transition(
      afterVote,
      { type: "startVote", playerId: v1, retract: true },
      rng,
      tDayStart + 30_000,
    ).state;
    expect(afterRetract.dayStartedAt).toBe(tDayStart);
    expect(isDayTimedOut(afterRetract, tDayStart + 59_999)).toBe(false);
    expect(advanceIfTimedOut(afterRetract, tDayStart + 59_999, rng)).toBeNull();

    const expired = advanceIfTimedOut(afterRetract, tDayStart + 60_000, rng)!;
    expect(expired.state.phase).toBe("vote");
    expect(expired.state.dayStartedAt).toBeNull();
    expect(expired.events.some((e) => e.type === "vote_started")).toBe(true);
  });

  it("pauses day timer during hunterShot and excludes pause duration from elapsed time", () => {
    let s = createGame("ABCD", "p0", "P0");
    for (let i = 1; i < 7; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `P${i}` }).state;
    s = step(s, { type: "setSettings", playerId: "p0", settings: { endGameOnNeutralWin: false, dayDurationSeconds: 60 } })
      .state;
    s = step(
      s,
      { type: "setRoles", playerId: "p0", config: full({ werewolf: 1, detective: 1, hunter: 1, villager: 4 }) },
    ).state;
    s = step(s, { type: "start", playerId: "p0" }).state;

    const wolf = idOf(s, "werewolf");
    const det = idOf(s, "detective");
    const hunter = idOf(s, "hunter");

    // Advance to Day 2 so Detective has 1 guess (starts at tDay = 1_000_000)
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: idOf(s, "villager", 0) }, rng, 900_000).state;
    s = openVote(s);
    for (const p of s.players.filter((x) => x.alive)) {
      s = transition(s, { type: "vote", playerId: p.id, targetId: null }, rng, 900_000).state;
    }
    const tDay = 1_000_000;
    s = transition(s, { type: "wolfVote", playerId: wolf, targetId: idOf(s, "villager", 0) }, rng, tDay).state;
    expect(s.phase).toBe("day");
    expect(s.round).toBe(2);
    expect(s.dayStartedAt).toBe(tDay);

    // 25s into Day 2 (35s left), Detective guesses Hunter -> enters hunterShot pause
    const tPause = tDay + 25_000;
    const paused = transition(s, { type: "guess", playerId: det, targetId: hunter, role: "hunter" }, rng, tPause).state;
    expect(paused.phase).toBe("hunterShot");
    expect(paused.dayPausedAt).toBe(tPause);
    // Even if 100s pass conceptually, isDayTimedOut stays false while paused in hunterShot
    expect(isDayTimedOut(paused, tDay + 120_000)).toBe(false);

    // 30s spent in hunterShot -> Hunter shoots villager at tResume = tPause + 30_000
    const tResume = tPause + 30_000;
    const resumed = transition(
      paused,
      { type: "hunterAction", playerId: hunter, targetId: idOf(paused, "villager") },
      rng,
      tResume,
    ).state;
    expect(resumed.phase).toBe("day");
    expect(resumed.dayPausedAt).toBeNull();
    // Elapsed before pause was 25s -> 35s still remaining from tResume (so expires at tResume + 35_000 = tDay + 90_000)
    expect(isDayTimedOut(resumed, tResume + 34_999)).toBe(false);
    expect(advanceIfTimedOut(resumed, tResume + 34_999, rng)).toBeNull();

    const expired = advanceIfTimedOut(resumed, tResume + 35_000, rng)!;
    expect(expired.state.phase).toBe("vote");
    expect(expired.events.some((e) => e.type === "vote_started")).toBe(true);
  });
});