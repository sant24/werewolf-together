import { NextResponse } from "next/server";
import { transition, viewFor } from "@/game/engine";
import { publishEvents } from "@/lib/ably";
import { loadGame, saveGame, withGameLock } from "@/lib/redis";
import { actionSchema, roomCodeSchema } from "@/lib/schemas";
import { authenticate, errorResponse, HttpError, parse, readJson } from "@/lib/api";
 
/**
 * POST /api/rooms/ABCD/action  (header: Authorization: Bearer <token>)
 * body: { "type": "start" } | { "type": "vote", "targetId": "..." } | ...
 */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const code = parse(roomCodeSchema, (await ctx.params).code);
    const playerId = await authenticate(req, code); // who is calling, from the token
    const body = parse(actionSchema, await readJson(req));
    const action = { ...body, playerId };
 
    const result = await withGameLock(code, async () => {
      const current = await loadGame(code);
      if (!current) throw new HttpError(404, "Room not found");
 
      const next = transition(current, action); // throws EngineError if illegal
      await saveGame(next.state);
      return next;
    });
 
    await publishEvents(code, result.events); // after the lock is released
    return NextResponse.json({ view: viewFor(result.state, playerId) });
  } catch (error) {
    return errorResponse(error);
  }
}
 