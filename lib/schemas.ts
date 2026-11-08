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