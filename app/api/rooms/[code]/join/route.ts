import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { transition, viewFor } from "@/game/engine";
import { issueToken, loadGame, saveGame, withGameLock } from "@/lib/redis";
import { joinRoomSchema, roomCodeSchema } from "@/lib/schemas";
import { errorResponse, HttpError, parse, readJson } from "@/lib/api";
 
/** POST /api/rooms/ABCD/join  { name }  ->  adds the caller to the lobby. */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const code = parse(roomCodeSchema, (await ctx.params).code);
    const { name } = parse(joinRoomSchema, await readJson(req));
    const playerId = nanoid(10);
 
    const { state, token } = await withGameLock(code, async () => {
      const current = await loadGame(code);
      if (!current) throw new HttpError(404, "Room not found");
 
      const result = transition(current, { type: "join", playerId, name }); // throws if illegal
      const token = await issueToken(code, playerId);
      await saveGame(result.state);
      return { state: result.state, token };
    });
 
    return NextResponse.json({ code, playerId, token, view: viewFor(state, playerId) });
  } catch (error) {
    return errorResponse(error);
  }
}