import { NextResponse } from "next/server";
import { advanceIfTimedOut, NIGHT_STEP_TIMEOUT_MS, viewFor } from "@/game/engine";
import { publishEvents } from "@/lib/ably";
import { loadGame, saveGame, withGameLock } from "@/lib/redis";
import { roomCodeSchema } from "@/lib/schemas";
import { authenticate, errorResponse, HttpError, parse } from "@/lib/api";

/** GET /api/rooms/ABCD  (header: Authorization: Bearer <token>)  ->  this player's view. */
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const code = parse(roomCodeSchema, (await ctx.params).code);
    const playerId = await authenticate(req, code);

    let state = await loadGame(code);
    if (!state) throw new HttpError(404, "Room not found");

    if (
      state.phase === "night" &&
      state.nightState.stepStartedAt !== null &&
      Date.now() - state.nightState.stepStartedAt >= NIGHT_STEP_TIMEOUT_MS
    ) {
      const result = await withGameLock(code, async () => {
        const current = await loadGame(code);
        if (!current) throw new HttpError(404, "Room not found");
        const timedOut = advanceIfTimedOut(current);
        if (timedOut) {
          await saveGame(timedOut.state);
          return timedOut;
        }
        return { state: current, events: [] };
      });
      state = result.state;
      await publishEvents(code, result.events);
    }

    return NextResponse.json({ view: viewFor(state, playerId) });
  } catch (error) {
    return errorResponse(error);
  }
}