import { z } from "zod";
import { ROLES } from "@/game/roles";
import type { Role } from "@/game/types";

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

const roleCount = z.number().int().min(0, "Counts cannot be negative").max(20, "Too many of one role");

// One number per role, built from the role list so a new role is picked up automatically.
const roleConfigSchema = z.object(
  Object.fromEntries(ROLES.map((role) => [role, roleCount])) as Record<Role, typeof roleCount>,
);

const targetId = z.string().min(1, "Target is required").max(40, "Invalid target");
const roleSchema = z.enum(ROLES as [Role, ...Role[]]);

/**
 * What a client may send to the action route. There is deliberately no playerId here:
 * the server takes it from the player's secret token, so nobody can act as someone else.
 */
export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setRoles"), config: roleConfigSchema.nullable() }),
  z.object({
    type: z.literal("setSettings"),
    settings: z.object({
      endGameOnNeutralWin: z.boolean(),
      dayDurationSeconds: z.number().int().min(15).max(1800).default(300),
    }),
  }),
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("returnToLobby") }),
  z.object({ type: z.literal("leave") }),
  z.object({ type: z.literal("startVote"), retract: z.boolean().optional() }),
  z.object({ type: z.literal("wolfVote"), targetId: targetId.nullable() }),
  z.object({ type: z.literal("seerAction"), targetId }),
  z.object({ type: z.literal("douse"), targetId: targetId.nullable() }),
  z.object({ type: z.literal("ignite") }),
  z.object({ type: z.literal("hunterAction"), targetId }),
  z.object({ type: z.literal("guess"), targetId, role: roleSchema }),
  z.object({ type: z.literal("vote"), targetId: targetId.nullable() }),
]);
