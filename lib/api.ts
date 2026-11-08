import { NextResponse } from "next/server";
import type { z } from "zod";
import { EngineError } from "@/game/engine";
import { playerIdFromToken } from "@/lib/redis";

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

/** Validates untrusted input; throws a 400 with the first problem found. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(400, result.error.issues[0]?.message ?? "Invalid request");
  }
  return result.data;
}

/**
 * Works out which player is calling from the secret token in the
 * `Authorization: Bearer <token>` header. Never trust a player id sent in the body.
 */
export async function authenticate(req: Request, code: string): Promise<string> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "Missing player token");

  const playerId = await playerIdFromToken(code, token);
  if (!playerId) throw new HttpError(401, "Invalid player token");
  return playerId;
}

/** Turns anything thrown inside a route into a JSON error response. */
export function errorResponse(error: unknown): NextResponse {
  if (error instanceof HttpError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof EngineError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  console.error(error);
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}