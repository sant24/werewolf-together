import { NextResponse } from "next/server";
import { ablyRest, playerChannel, publicChannel } from "@/lib/ably";
import { authenticate, errorResponse, parse } from "@/lib/api";
import { roomCodeSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * GET /api/ably-token?code=ABCD   (header: Authorization: Bearer <player token>)
 *
 * Gives the browser a short-lived Ably token that can ONLY subscribe to the room's public
 * channel and that player's own private channel, never anyone else's.
 */
export async function GET(req: Request) {
  try {
    const code = parse(roomCodeSchema, new URL(req.url).searchParams.get("code") ?? "");
    const playerId = await authenticate(req, code);

    const tokenRequest = await ablyRest().auth.createTokenRequest({
      clientId: playerId,
      capability: JSON.stringify({
        [publicChannel(code)]: ["subscribe"],
        [playerChannel(code, playerId)]: ["subscribe"],
      }),
      ttl: 60 * 60 * 1000, // 1 hour
    });

    return NextResponse.json(tokenRequest);
  } catch (error) {
    return errorResponse(error);
  }
}