import { createHttpClient } from "@ably/pubsub-server";
import type { GameEvent } from "@/game/types";

type ServerClient = ReturnType<typeof createHttpClient>;

let client: ServerClient | null = null;

/**
 * Server-side Ably client (HTTP only). It comes from the *server* package, which declares to
 * Ably that this is our infrastructure rather than a user's device. The API key must never
 * reach the browser.
 */
export function ablyRest(): ServerClient {
  if (client) return client;
  const key = process.env.ABLY_API_KEY;
  if (!key) throw new Error("Missing ABLY_API_KEY environment variable");
  client = createHttpClient({ key });
  return client;
}

/** Everyone in the room can listen here. */
export const publicChannel = (code: string) => `room:${code}:public`;

/** Only that one player can listen here (roles, seer results). */
export const playerChannel = (code: string, playerId: string) =>
  `room:${code}:player:${playerId}`;

/**
 * Publishes engine events: events addressed to "all" go to the public channel, the rest to
 * the addressed player's private channel. Never throws: the game state is already saved by
 * the time we publish, and clients re-fetch their view on reconnect, so a realtime hiccup
 * must not fail the request.
 */
export async function publishEvents(code: string, events: GameEvent[]): Promise<void> {
  if (events.length === 0) return;

  try {
    const byChannel = new Map<string, { name: string; data: GameEvent }[]>();
    for (const event of events) {
      const channel = event.to === "all" ? publicChannel(code) : playerChannel(code, event.to);
      const list = byChannel.get(channel) ?? [];
      list.push({ name: event.type, data: event });
      byChannel.set(channel, list);
    }

    const rest = ablyRest();
    // One batched publish per channel keeps the order of events within a channel.
    await Promise.all(
      [...byChannel].map(([channel, messages]) => rest.channels.get(channel).publish(messages)),
    );
  } catch (error) {
    console.error("Failed to publish events to Ably", error);
  }
}