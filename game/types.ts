export type Role =
  | "villager"
  | "werewolf"
  | "seer"
  | "hunter"
  | "detective"
  | "stalker"
  | "arsonist"
  | "jester"
  | "hitman"
  | "survivor";
export type Phase = "lobby" | "night" | "day" | "vote" | "hunterShot" | "ended";
/**
 * Who a game can end for. "good", "evil", and "arsonist" are the competing sides; "neutral"
 * means a neutral player (Jester, Hitman) completed their goal and the host chose to end the
 * game when that happens.
 */
export type Team = "good" | "evil" | "arsonist" | "neutral";

export type Rng = () => number;

/** How a player died. Role hooks use this (the Jester only wins if the cause is "vote"). */
export type DeathCause = "night" | "vote" | "hunter" | "guess" | "ignite";

/** Host settings that are not role counts. */
export interface GameSettings {
  /** End the game as soon as a Jester or Hitman completes their goal. */
  endGameOnNeutralWin: boolean;
  /** Length of the day discussion phase in seconds before voting starts automatically. */
  dayDurationSeconds: number;
}

/** What a role hook can read and change. Hooks mutate `s` and add to `events`. */
export interface HookContext {
  s: GameState;
  events: GameEvent[];
  rng: Rng;
  categoryOf(role: Role): Category;
}

/** What a role can do at night. Roles that have one take turns, in NIGHT_ORDER (roles/index.ts). */
export interface NightAbility {
  /** True once every living player of the role has finished their night action. */
  isDone(s: GameState, actors: Player[]): boolean;
  /** True if this player has already acted tonight. */
  hasActed(s: GameState, player: Player): boolean;
}

/** Everything the game needs to know about one role. Each role lives in its own file in roles/. */
export interface RoleDefinition {
  id: Role;
  label: string;
  category: Category;
  /** One or two sentences shown to the player: what they do and how they win. */
  description: string;
  /** How many the automatic role split gives this role (not used by the filler role). */
  defaultCount?: (playerCount: number) => number;
  /** This role takes every place the other roles leave open (the villager). */
  fillsRemainder?: boolean;
  /** The role's night ability, if it has one. */
  night?: NightAbility;
  /** When a player of this role dies they shoot one other player (the hunter). */
  shootsOnDeath?: boolean;
  /** True for roles that act together during the nightly wolf kill and know each other. */
  joinsWolfKill?: boolean;
  /** True for roles that can guess another player's role during the day. */
  canGuess?: boolean;
  /** Runs once when the game starts, after roles are dealt (the Hitman picks targets here). */
  onGameStart?(ctx: HookContext): void;
  /** Runs whenever anyone dies. The hook decides if the death matters to this role. */
  onPlayerDied?(ctx: HookContext, victim: Player, cause: DeathCause): void;
}

export interface Player {
  id: string;
  name: string;
  role: Role | null; // null while the game is in the lobby
  alive: boolean;
}

export interface NightState {
  /** Which entry of NIGHT_ORDER (game/roles.ts) is acting right now. */
  step: number;
  wolfVotes: Record<string, string | null>; // werewolf id -> target id, or null for "no kill"
  wolfTied: boolean; // true while all living wolves have voted and top choices are tied
  seerTargets: Record<string, string>; // seer id -> the player they inspected
  arsonistTargets: Record<string, string | null>; // arsonist id -> doused target id, or null if skipped
  /** Unix ms timestamp when the current night step opened (null outside night or on legacy states). */
  stepStartedAt: number | null;
}

/** The four groups roles are sorted into in the lobby. */
export type Category = "evil" | "neutralKiller" | "neutral" | "good";

/** How many of each role the host wants. null in GameState means "automatic". */
export type RoleConfig = Record<Role, number>;

/** Set while the game is paused waiting for a dead hunter to take their shot. */
export interface HunterShotState {
  /** Dead hunters who still owe a shot; the first one shoots now. */
  hunterIds: string[];
  /** Where the game continues once every shot has been taken. */
  next: "day" | "night";
  /** Unix ms timestamp when the current hunter's 45s shot timer opened (null on legacy states). */
  shotStartedAt: number | null;
}

/** The full, authoritative state. Lives on the server (Redis) only. Never send it to clients. */
export interface GameState {
  code: string;
  hostId: string;
  phase: Phase;
  round: number;
  players: Player[];
  nightState: NightState;
  votes: Record<string, string | null>; // voter id -> target id, or null for skip
  startVoteVotes: string[]; // living player ids currently voting to start voting
  voteStartedAt: number | null; // Unix ms timestamp when voting began (null outside vote)
  dayStartedAt: number | null; // Unix ms timestamp when day began (shifted forward on hunterShot pause)
  dayPausedAt: number | null; // Unix ms timestamp when day discussion paused for hunterShot
  hunterShot: HunterShotState | null;
  roleConfig: RoleConfig | null; // null = automatic
  settings: GameSettings;
  hitmanTargets: Record<string, string>; // Hitman id -> the player they must get voted out
  neutralWinners: string[]; // Jester/Hitman players who have completed their goal
  doused: string[]; // player ids currently doused by the Arsonist (server-only, private)
  guesses: Record<string, number>; // player id -> banked guesses (uncapped)
  evilKills: number; // successful nightly wolf-pack kills (every 2 grants Stalkers +1 guess)
  dayGrantRound: number; // highest round whose Detective day-grant check already ran
  winner: Team | null; // null until the game has ended
  winners: string[]; // ids of every player on the winning side, set when the game ends
}

export type Action =
  | { type: "join"; playerId: string; name: string }
  | { type: "leave"; playerId: string }
  | { type: "setRoles"; playerId: string; config: RoleConfig | null } // host only, lobby only
  | { type: "setSettings"; playerId: string; settings: GameSettings } // host only, lobby only
  | { type: "start"; playerId: string }
  | { type: "returnToLobby"; playerId: string } // host only, after the game has ended
  | { type: "wolfVote"; playerId: string; targetId: string | null }
  | { type: "seerAction"; playerId: string; targetId: string }
  | { type: "douse"; playerId: string; targetId: string | null }
  | { type: "ignite"; playerId: string }
  | { type: "hunterAction"; playerId: string; targetId: string } // the dead hunter's shot
  | { type: "guess"; playerId: string; targetId: string; role: Role }
  | { type: "startVote"; playerId: string; retract?: boolean }
  | { type: "vote"; playerId: string; targetId: string | null };

/**
 * Events produced by a transition. `to` says who may see it:
 * "all" = public channel, otherwise a single player's id (private channel).
 */
export type GameEvent =
  | { type: "player_joined"; to: "all"; playerId: string; name: string }
  | { type: "player_left"; to: "all"; playerId: string }
  | { type: "roles_updated"; to: "all"; config: RoleConfig | null }
  | { type: "settings_updated"; to: "all"; settings: GameSettings }
  | { type: "hitman_target"; to: string; targetId: string } // private: your Hitman target
  | { type: "role_changed"; to: string; role: Role } // private: e.g. Hitman -> Survivor
  | { type: "goal_completed"; to: string; role: Role } // private: you have won your goal
  | { type: "game_started"; to: "all" }
  | { type: "role_assigned"; to: string; role: Role; teammates: string[] }
  | { type: "night_started"; to: "all"; round: number }
  | { type: "night_turn"; to: string } // private: your role's turn to act has begun
  | { type: "wolf_votes_updated"; to: string; wolfVotes: Record<string, string | null>; tied: boolean } // private: living wolf-pack only
  | { type: "wolf_vote_tied"; to: string } // private: living wolf-pack only
  | { type: "returned_to_lobby"; to: "all" }
  | { type: "seer_result"; to: string; targetId: string; role: Role } // the seer sees the exact role
  | { type: "doused"; to: string; targetId: string } // private: Arsonist doused a player
  | { type: "night_result"; to: "all"; killedId: string | null }
  | { type: "ignite_result"; to: "all"; killedIds: string[] }
  | { type: "hunter_died"; to: "all"; hunterId: string }
  | { type: "hunter_shot"; to: "all"; hunterId: string; targetId: string }
  | { type: "guess_result"; to: "all"; guesserId: string; targetId: string; guessedRole: Role; correct: true }
  | { type: "guess_result"; to: "all"; guesserId: string; correct: false }
  | { type: "start_vote_updated"; to: "all"; count: number; needed: number }
  | { type: "vote_started"; to: "all" }
  | {
      type: "vote_result";
      to: "all";
      eliminatedId: string | null;
      tally: Record<string, number>;
    }
  | { type: "game_ended"; to: "all"; winner: Team; winners: string[]; roles: Record<string, Role> };

/** What one specific player is allowed to know. This is what API routes return to clients. */
export interface PlayerView {
  code: string;
  hostId: string;
  phase: Phase;
  round: number;
  winner: Team | null;
  /** Ids of the winning side's players once the game has ended. */
  winners: string[];
  me: { id: string; role: Role | null; alive: boolean } | null;
  players: { id: string; name: string; alive: boolean; role: Role | null }[];
  /** True if I already submitted my action/vote for the current phase. */
  hasActed: boolean;
  /** True while it is my role's turn in the night order (and I am alive). */
  myNightTurn: boolean;
  /** The host's role settings (null = automatic). */
  roleConfig: RoleConfig | null;
  settings: GameSettings;
  /** If I am a Hitman: the player I must get voted out. */
  myTargetId: string | null;
  /** True once I have completed my own goal (Jester voted out, Hitman's target voted out). */
  myGoalDone: boolean;
  /** How many banked guesses I have right now. */
  myGuesses: number;
  /** If I am an Arsonist: living player ids currently doused. Empty for everyone else. */
  myDoused: string[];
  /** If I am a living wolf-pack member during night: live wolf votes. Empty for everyone else. */
  wolfVotes: Record<string, string | null>;
  /** True only for a living wolf-pack member during night when the wolf vote is tied. */
  wolfTied: boolean;
  /** Number of living players currently voting to start voting during the day. */
  startVoteCount: number;
  /** Strict majority of living players needed to start voting. */
  startVoteNeeded: number;
  /** True if I am currently voting to start voting. */
  iVotedToStart: boolean;
  /** True if I am allowed to vote/retract to start voting right now. */
  canStartVote: boolean;
  /** Set during the "day" phase (when not paused) so clients can render the discussion countdown. */
  dayStartedAt: number | null;
  /** Set during the "vote" phase so clients can render the voting countdown. */
  voteStartedAt: number | null;
  /** Set only while it is my role's night turn so no other player learns which roles exist. */
  nightStepDeadline: { startedAt: number; durationMs: number } | null;
  /** Set during the "hunterShot" phase so the UI knows whose shot it is and its start time. */
  hunterShot: { hunterId: string; shotStartedAt: number | null } | null;
}