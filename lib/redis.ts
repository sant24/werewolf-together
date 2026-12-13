import {Redis} from "@upstash/redis";
import { customAlphabet, nanoid} from "nanoid";
import { normalizeState } from "@/game/engine";
import type { GameState } from "@/game/types";


const ROOM_TTL_SECONDS = 60 * 60 * 6;

const newRoomCode = customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 4);

let client: Redis | null = null;

function redis(): Redis{
    if (client) return client;
    const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
    if (!url || !token) {
        throw new Error("Missing Upstash Redis environment variables (see .env.example)");
    }
    client = new Redis({ url, token });
    return client;
}

const roomKey = (code: string) => `room:${code}`;
const tokensKey = (code: string) => `room:${code}:tokens`;
const lockKey = (code: string) => `room:${code}:lock`;

export async function loadGame(code: string): Promise<GameState | null> {
  const state = await redis().get<GameState>(roomKey(code));
  return state ? normalizeState(state) : null;
}
 
export async function saveGame(state: GameState): Promise<void> {
  await redis().set(roomKey(state.code), state, { ex: ROOM_TTL_SECONDS });
  await redis().expire(tokensKey(state.code), ROOM_TTL_SECONDS);
}

export async function createRoom(build: (code: string) => GameState): Promise<GameState> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const state = build(newRoomCode());
    const stored = await redis().set(roomKey(state.code), state, {
      nx: true,
      ex: ROOM_TTL_SECONDS,
    });
    if (stored) return state;
  }
  throw new Error("Could not allocate a room code");
}

export async function issueToken(code: string, playerId: string): Promise<string> {
  const token = nanoid(32);
  await redis().hset(tokensKey(code), { [token]: playerId });
  await redis().expire(tokensKey(code), ROOM_TTL_SECONDS);
  return token;
}
 
export async function playerIdFromToken(code: string, token: string): Promise<string | null> {
  return redis().hget<string>(tokensKey(code), token);
}

const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;
 
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
 
export async function withGameLock<T>(code: string, fn: () => Promise<T>): Promise<T> {
  const owner = nanoid();
  for (let attempt = 0; attempt < 30; attempt++) {
    const acquired = await redis().set(lockKey(code), owner, { nx: true, px: 5000 });
    if (acquired) {
      try {
        return await fn();
      } finally {
        await redis().eval(RELEASE_SCRIPT, [lockKey(code)], [owner]);
      }
    }
    await sleep(100);
  }
  throw new Error("The room is busy, please try again");
}