import { describe, expect, it, vi } from "vitest";
import antileft from "../../src/commands/categories/moderation/antileft.js";
import antileftstatus from "../../src/commands/categories/moderation/antileftstatus.js";
import type { CommandContext } from "../../src/commands/types.js";
import { antiLeftStatusCard } from "../../src/utils/antileft.js";

function contextFor(positional: string[], enabled = false) {
  const settings: Record<string, unknown> = { antileft_enabled: enabled };
  const updates: Array<Record<string, unknown>> = [];
  const runs: string[] = [];
  const ctx = {
    args: {
      name: "antileft",
      positional,
      named: {},
      raw: `antileft ${positional.join(" ")}`.trim(),
    },
    threadId: "t1",
    services: {
      automation: {
        settings: async () => settings,
        updateSettings: async (_id: string, patch: Record<string, unknown>) => {
          Object.assign(settings, patch);
          updates.push(patch);
        },
        recordRun: async (_id: string, kind: string) => {
          runs.push(kind);
        },
      },
    },
    reply: vi.fn(),
  } as unknown as CommandContext;
  return { ctx, settings, updates, runs };
}

describe("antileft command", () => {
  it("shows OFF status with no argument and after explicit status", async () => {
    const first = contextFor([]);
    expect((await antileft.run(first.ctx)).text).toContain("Setting: OFF");

    const second = contextFor(["status"], true);
    const result = await antileft.run(second.ctx);
    expect(result.text).toContain("ANTI-LEFT STATUS");
    expect(result.text).toContain("Setting: ON");
    expect(second.updates).toHaveLength(0);
  });

  it("turns protection on and off with clean confirmation cards", async () => {
    const on = contextFor(["on"]);
    const onResult = await antileft.run(on.ctx);
    expect(on.settings["antileft_enabled"]).toBe(true);
    expect(on.updates).toEqual([{ antileft_enabled: true }]);
    expect(on.runs).toEqual(["antileft"]);
    expect(onResult.text).toContain("ANTI-LEFT ON");
    expect(onResult.text).toContain("added back automatically");

    const off = contextFor(["off"], true);
    const offResult = await antileft.run(off.ctx);
    expect(off.settings["antileft_enabled"]).toBe(false);
    expect(offResult.text).toContain("ANTI-LEFT OFF");
    expect(offResult.text).toContain("leave the group normally");
  });

  it("shows usage for an unknown subcommand without changing anything", async () => {
    const { ctx, updates } = contextFor(["maybe"]);
    const result = await antileft.run(ctx);
    expect(result.text).toContain("ANTI-LEFT USAGE");
    expect(result.text).toContain("!antileft status");
    expect(updates).toHaveLength(0);
  });

  it("never emits box drawing and uses the right permissions", () => {
    expect(antileft.permission).toBe("admin");
    expect(antileftstatus.permission).toBe("public");
    expect(antileft.aliases).toEqual(["antileave", "noleft"]);
    expect(antiLeftStatusCard(true)).not.toMatch(/[╔═║╠╚]/);
  });
});
