import { describe, it, expect } from "vitest";
import { createGame, transition, viewFor, EngineError } from "./engine";
import type { Action, GameState, Role, RoleConfig } from "./types";
import { configProblem, defaultConfig, roleCounts } from "./roles";

const rng = () => 0; // deterministic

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
  const caller =
    s.players.find((p) => p.id === s.hostId && p.alive)?.id ?? s.players.find((p) => p.alive)!.id;
  return step(s, { type: "startVote", playerId: caller }).state;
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

  it("lets only the host change them, and only in the lobby", () => {
    let s = createGame("ABCD", "p0", "A");
    s = step(s, { type: "join", playerId: "p1", name: "B" }).state;
    const config = { werewolves: 1, seer: false, hunter: false };
    expect(() => step(s, { type: "setRoles", playerId: "p1", config })).toThrow(/host/);
    expect(() => step(s, { type: "setRoles", playerId: "p0", config: { ...config, werewolves: 0 } })).toThrow(/werewolves/);

    const res = step(s, { type: "setRoles", playerId: "p0", config });
    expect(res.state.roleConfig).toEqual(config);
    expect(res.events.find((e) => e.type === "roles_updated")).toBeDefined();
    expect(viewFor(res.state, "p1").roleConfig).toEqual(config);

    const started = startedGame(4);
    expect(() => step(started, { type: "setRoles", playerId: "p0", config })).toThrow(/lobby/);
  });

  it("uses the host's custom split when the game starts", () => {
    const s = startedWith(8, { werewolves: 3, seer: false, hunter: false });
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
  });

  it("refuses to start with settings that do not fit the number of players", () => {
    let s = createGame("ABCD", "p0", "A");
    for (let i = 1; i < 4; i++) s = step(s, { type: "join", playerId: `p${i}`, name: `N${i}` }).state;
    s = step(s, { type: "setRoles", playerId: "p0", config: { werewolves: 2, seer: true, hunter: false } }).state;
    expect(() => step(s, { type: "start", playerId: "p0" })).toThrow(/fewer werewolves/);
  });

  it("a game without a seer ends the night as soon as the werewolf has voted", () => {
    const s = startedWith(5, { werewolves: 1, seer: false, hunter: false });
    const res = step(s, { type: "wolfVote", playerId: idOf(s, "werewolf"), targetId: idOf(s, "villager") });
    expect(res.state.phase).toBe("day");
  });

  it("describes the split correctly for the lobby screen", () => {
    expect(roleCounts(6, null)).toEqual({ werewolves: 1, seer: 1, hunter: 1, villagers: 3 });
    expect(roleCounts(6, { werewolves: 2, seer: false, hunter: true })).toEqual({
      werewolves: 2,
      seer: 0,
      hunter: 1,
      villagers: 3,
    });
    expect(configProblem(4, defaultConfig(4))).toBeNull();
    expect(configProblem(4, { werewolves: 3, seer: false, hunter: false })).toMatch(/fewer/);
    expect(configProblem(2, { werewolves: 1, seer: true, hunter: true })).toMatch(/Too many/);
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
    expect(seerEvent).toMatchObject({ to: seer, targetId: wolf, isWerewolf: true });
  });

  it("does not wait for the hunter to act", () => {
    const s = startedGame(5);
    const res = playNight(s, idOf(s, "villager"));
    expect(res.state.phase).toBe("day");
  });

  it("rejects illegal night actions", () => {
    const s = startedGame(4);
    const wolf = idOf(s, "werewolf");
    const villager = idOf(s, "villager");
    expect(() => step(s, { type: "wolfVote", playerId: villager, targetId: wolf })).toThrow(/werewolf can/);
    expect(() => step(s, { type: "wolfVote", playerId: wolf, targetId: wolf })).toThrow(/each other/);
    expect(() => step(s, { type: "seerAction", playerId: idOf(s, "seer"), targetId: idOf(s, "seer") })).toThrow(/yourself/);
    expect(() => step(s, { type: "vote", playerId: wolf, targetId: villager })).toThrow(/time to vote/);
  });
});

describe("hunter", () => {
  it("killed at night: game pauses, then the hunter's shot decides what happens next", () => {
    const s = startedGame(5);
    const hunter = idOf(s, "hunter");
    const res = playNight(s, hunter);

    expect(res.state.phase).toBe("hunterShot");
    expect(res.state.hunterShot).toEqual({ hunterId: hunter, next: "day" });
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
    expect(shot.state.winner).toBe("villagers");
  });

  it("voted out: the hunter shoots, then the next night begins", () => {
    let s = startedGame(6);
    const wolf = idOf(s, "werewolf");
    const hunter = idOf(s, "hunter");

    s = playNight(s, idOf(s, "villager", 0)).state;
    s = openVote(s);
    s = everyoneVotes(s, hunter, wolf);

    expect(s.phase).toBe("hunterShot");
    expect(s.hunterShot).toEqual({ hunterId: hunter, next: "night" });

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
    expect(res.state.winner).toBe("werewolves"); // wolf vs one villager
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
    expect(res.state.winner).toBe("villagers");
    expect(res.events.find((e) => e.type === "game_ended")).toBeDefined();
  });

  it("werewolves win when they equal the remaining villagers", () => {
    const { s: afterNight, wolf, seer } = finishNightOne(startedGame(4));
    let s = openVote(afterNight);
    const villager = idOf(s, "villager");

    s = step(s, { type: "vote", playerId: wolf, targetId: villager }).state;
    s = step(s, { type: "vote", playerId: seer, targetId: villager }).state;
    const res = step(s, { type: "vote", playerId: villager, targetId: seer });

    expect(res.state.winner).toBe("werewolves");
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
    expect(view.hunterShot).toEqual({ hunterId: hunter });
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
});