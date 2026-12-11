export type Role = "villager" | "werewolf" | "seer" | "hunter";
export type Phase = "lobby" | "night" | "day" | "vote" | "hunterShot" | "ended";
export type Team = "good" | "evil";


export interface NightAbility {
  isDone(s: GameState, actors: Player[]): boolean;
  hasActed(s: GameState, player: Player): boolean;
}

/** Everything the game needs to know about one role. Each role lives in its own file in roles/. */
export interface RoleDefinition {
  id: Role;
  label: string;
  category: Category;
  defaultCount?: (playerCount: number) => number;
  fillsRemainder?: boolean;
  night?: NightAbility;
  shootsOnDeath?: boolean;
}

export interface Player {
  id: string;
  name: string;
  role: Role | null;
  alive: boolean;
}

export interface NightState {
  step: number;
  wolfVotes: Record<string, string>; 
  seerTargets: Record<string, string>;
}


export type Category = "evil" | "neutralKiller" | "neutral" | "good";


export type RoleConfig = Record<Role, number>;

export interface HunterShotState {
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
  winners: string[]; // ids of every player on the winning side, set when the game ends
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
  | { type: "seer_result"; to: string; targetId: string; role: Role } // the seer sees the exact role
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
  /** Set during the "hunterShot" phase so the UI knows whose shot it is. */
  hunterShot: { hunterId: string } | null;
}