import { describe, it, expect } from "vitest";
import { actionSchema } from "./schemas";

describe("actionSchema", () => {
  it("accepts null targetId for wolfVote, vote, and douse", () => {
    expect(actionSchema.parse({ type: "wolfVote", targetId: null })).toEqual({
      type: "wolfVote",
      targetId: null,
    });
    expect(actionSchema.parse({ type: "vote", targetId: null })).toEqual({
      type: "vote",
      targetId: null,
    });
    expect(actionSchema.parse({ type: "douse", targetId: null })).toEqual({
      type: "douse",
      targetId: null,
    });
  });

  it("accepts startVote with or without retract, and rejects invalid targetId", () => {
    expect(actionSchema.parse({ type: "startVote" })).toEqual({ type: "startVote" });
    expect(actionSchema.parse({ type: "startVote", retract: true })).toEqual({
      type: "startVote",
      retract: true,
    });
    expect(actionSchema.parse({ type: "startVote", retract: false })).toEqual({
      type: "startVote",
      retract: false,
    });
    expect(() => actionSchema.parse({ type: "wolfVote", targetId: "" })).toThrow();
    expect(() => actionSchema.parse({ type: "vote", targetId: "" })).toThrow();
  });

  it("applies default dayDurationSeconds and enforces bounds on setSettings", () => {
    const parsed = actionSchema.parse({ type: "setSettings", settings: { endGameOnNeutralWin: false } });
    expect(parsed).toEqual({
      type: "setSettings",
      settings: { endGameOnNeutralWin: false, dayDurationSeconds: 300 },
    });
    expect(() =>
      actionSchema.parse({ type: "setSettings", settings: { endGameOnNeutralWin: true, dayDurationSeconds: 10 } }),
    ).toThrow();
    expect(() =>
      actionSchema.parse({ type: "setSettings", settings: { endGameOnNeutralWin: true, dayDurationSeconds: 1801 } }),
    ).toThrow();
  });
});
