export type Role = "villager" | "werewolf" | "seer" | "hunter";
export type Phase = "lobby" | "night" | "day" | "vote" | "hunterShot" | "ended";
export type Team = "villagers" | "werewolves";

export interface Player {
  id: string;
  name: string;
  role: Role | null; // null while the game is in the lobby
  alive: boolean;
}

export interface NightState {
  /** Which entry of NIGHT_ORDER (game/roles.ts) is acting right now. */
  step: number;
  wolfVotes: Record<string, string>; // werewolf id -> target id
  seerTargets: Record<string, string>; // seer id -> the player they inspected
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
}

/** The full, authoritative state. Lives on the server (Redis) only. Never send it to clients. */
export interface GameState {
  code: string;
  hostId: string;
  phase: Phase;
  round: number;
  players: Player[];
  nightState: NightState;
  votes: Record<string, string>; // voter id -> target id
  hunterShot: HunterShotState | null;
  roleConfig: RoleConfig | null; // null = automatic
  winner: Team | null; // null until the game has ended
}

export type Action =
  | { type: "join"; playerId: string; name: string }
  | { type: "leave"; playerId: string }
  | { type: "setRoles"; playerId: string; config: RoleConfig | null } // host only, lobby only
  | { type: "start"; playerId: string }
  | { type: "returnToLobby"; playerId: string } // host only, after the game has ended
  | { type: "wolfVote"; playerId: string; targetId: string }
  | { type: "seerAction"; playerId: string; targetId: string }
  | { type: "hunterAction"; playerId: string; targetId: string } // the dead hunter's shot
  | { type: "startVote"; playerId: string }
  | { type: "vote"; playerId: string; targetId: string };

/**
 * Events produced by a transition. `to` says who may see it:
 * "all" = public channel, otherwise a single player's id (private channel).
 */
export type GameEvent =
  | { type: "player_joined"; to: "all"; playerId: string; name: string }
  | { type: "player_left"; to: "all"; playerId: string }
  | { type: "roles_updated"; to: "all"; config: RoleConfig | null }
  | { type: "game_started"; to: "all" }
  | { type: "role_assigned"; to: string; role: Role; teammates: string[] }
  | { type: "night_started"; to: "all"; round: number }
  | { type: "night_turn"; to: string } // private: your role's turn to act has begun
  | { type: "returned_to_lobby"; to: "all" }
  | { type: "seer_result"; to: string; targetId: string; isWerewolf: boolean }
  | { type: "night_result"; to: "all"; killedId: string | null }
  | { type: "hunter_died"; to: "all"; hunterId: string }
  | { type: "hunter_shot"; to: "all"; hunterId: string; targetId: string }
  | { type: "vote_started"; to: "all" }
  | {
      type: "vote_result";
      to: "all";
      eliminatedId: string | null;
      tally: Record<string, number>;
    }
  | { type: "game_ended"; to: "all"; winner: Team; roles: Record<string, Role> };

/** What one specific player is allowed to know. This is what API routes return to clients. */
export interface PlayerView {
  code: string;
  hostId: string;
  phase: Phase;
  round: number;
  winner: Team | null;
  me: { id: string; role: Role | null; alive: boolean } | null;
  players: { id: string; name: string; alive: boolean; role: Role | null }[];
  /** True if I already submitted my action/vote for the current phase. */
  hasActed: boolean;
  /** True while it is my role's turn in the night order (and I am alive). */
  myNightTurn: boolean;
  /** The host's role settings (null = automatic). */
  roleConfig: RoleConfig | null;
  /** Set during the "hunterShot" phase so the UI knows whose shot it is. */
  hunterShot: { hunterId: string } | null;
}