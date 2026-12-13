// FILE: lib/client-api.ts
// Browser-side helpers: remembers who you are in each room and talks to the API routes.
import type { GameSettings, PlayerView, Role, RoleConfig } from "@/game/types";

export interface Session {
  playerId: string;
  token: string;
}

export interface JoinResult {
  code: string;
  playerId: string;
  token: string;
  view: PlayerView;
}

/** Everything a player may send to /api/rooms/[code]/action. */
export type ClientAction =
  | { type: "setRoles"; config: RoleConfig | null }
  | { type: "setSettings"; settings: GameSettings }
  | { type: "start" }
  | { type: "returnToLobby" }
  | { type: "leave" }
  | { type: "startVote"; retract?: boolean }
  | { type: "ignite" }
  | { type: "douse" | "wolfVote" | "vote"; targetId: string | null }
  | { type: "guess"; targetId: string; role: Role }
  | { type: "seerAction" | "hunterAction"; targetId: string };

const sessionKey = (code: string) => `werewolf:${code}`;

export function loadSession(code: string): Session | null {
  try {
    const raw = localStorage.getItem(sessionKey(code));
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(code: string, session: Session): void {
  try {
    localStorage.setItem(sessionKey(code), JSON.stringify(session));
  } catch {
    // Storage can be blocked (private mode); the player just won't be remembered.
  }
}

export function clearSession(code: string): void {
  try {
    localStorage.removeItem(sessionKey(code));
  } catch {
    // ignore
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Request failed");
  return data as T;
}

const jsonPost = (body: unknown, token?: string): RequestInit => ({
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  },
  body: JSON.stringify(body),
});

export const createRoom = (name: string) => request<JoinResult>("/api/rooms", jsonPost({ name }));

export const joinRoom = (code: string, name: string) =>
  request<JoinResult>(`/api/rooms/${code}/join`, jsonPost({ name }));

export const fetchView = (code: string, token: string) =>
  request<{ view: PlayerView }>(`/api/rooms/${code}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

export const sendAction = (code: string, token: string, action: ClientAction) =>
  request<{ view: PlayerView }>(`/api/rooms/${code}/action`, jsonPost(action, token));
