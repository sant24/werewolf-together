import { z } from "zod";

export const nameSchema = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(20, "Name must be 20 characters or fewer");

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4}$/, "Invalid room code");

export const createRoomSchema = z.object({ name: nameSchema });

export const joinRoomSchema = z.object({ name: nameSchema });

const roleConfigSchema = z.object({
  werewolves: z.number().int().min(1, "At least 1 werewolf").max(9, "At most 9 werewolves"),
  seer: z.boolean(),
  hunter: z.boolean(),
});

const targetId = z.string().min(1, "Target is required").max(40, "Invalid target");

/**
 * What a client may send to the action route. There is deliberately no playerId here:
 * the server takes it from the player's secret token, so nobody can act as someone else.
 */
export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setRoles"), config: roleConfigSchema.nullable() }),
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("leave") }),
  z.object({ type: z.literal("startVote") }),
  z.object({ type: z.literal("wolfVote"), targetId }),
  z.object({ type: z.literal("seerAction"), targetId }),
  z.object({ type: z.literal("hunterAction"), targetId }),
  z.object({ type: z.literal("vote"), targetId }),
]);