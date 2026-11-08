import { NextResponse } from "next/server";
import { viewFor } from "@/game/engine";
import { loadGame } from "@/lib/redis";
import { roomCodeSchema } from "@/lib/schemas";
import { authenticate, errorResponse, HttpError, parse } from "@/lib/api";
 
export const dynamic = "force-dynamic";
 
/** GET /api/rooms/ABCD  (header: Authorization: Bearer <token>)  ->  this player's view. */
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const code = parse(roomCodeSchema, (await ctx.params).code);
    const playerId = await authenticate(req, code);
 
    const state = await loadGame(code);
    if (!state) throw new HttpError(404, "Room not found");
 
    return NextResponse.json({ view: viewFor(state, playerId) });
  } catch (error) {
    return errorResponse(error);
  }
}