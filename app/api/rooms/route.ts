import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { createGame, viewFor } from "@/game/engine";
import { createRoom, issueToken } from "@/lib/redis";
import { createRoomSchema } from "@/lib/schemas";
import { errorResponse, parse, readJson } from "@/lib/api";
 
/** POST /api/rooms  { name }  ->  creates a room with the caller as host. */
export async function POST(req: Request) {
  try {
    const { name } = parse(createRoomSchema, await readJson(req));
 
    const playerId = nanoid(10);
    const state = await createRoom((code) => createGame(code, playerId, name));
    const token = await issueToken(state.code, playerId);
 
    return NextResponse.json(
      { code: state.code, playerId, token, view: viewFor(state, playerId) },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
 