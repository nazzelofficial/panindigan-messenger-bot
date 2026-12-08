import { describe, expect, it } from "vitest";
import help from "../../src/commands/categories/administration/help.js";
import type { CommandContext } from "../../src/commands/types.js";

// `help.run` dynamically imports the loader and registry, which pulls in every
// command module. Warm them here so that cost is paid during collection rather
// than inside the first test's timeout.
await import("../../src/commands/loader.js");
await import("../../src/commands/registry.js");

function contextFor(positional: string[]): CommandContext {
  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  return {
    command: help,
    args: { name: "help", positional, named: {}, raw: ["help", ...positional].join(" ") },
    senderId: "u1",
    threadId: "t1",
    threadName: null,
    isGroup: true,
    messageId: "m1",
    eventTimestamp: Date.now(),
    isReply: false,
    config: {
      identity: { commandPrefix: "!" },
      application: { timezone: "Asia/Manila" },
    },
    databases: {},
    services: {},
    messenger: {},
    logger,
    reply: async () => {},
    react: async () => {},
  } as unknown as CommandContext;
}

describe("help command", () => {
  it("lists the whole category for a category name that is also a command", async () => {
    const result = await help.run(contextFor(["leveling"]));
    const text = result?.text ?? "";
    // Category view: many commands listed, not one command's usage card.
    expect(text).toContain("commands");
    expect(text).not.toContain("Usage:");
    expect(text).not.toContain("Cooldown");
    // Spot-check commands that live in the leveling category.
    expect(text).toContain("rank");
    expect(text).toContain("levelup");
  });

  it("shows a single command's detail when asked by name", async () => {
    const result = await help.run(contextFor(["rank"]));
    const text = result?.text ?? "";
    expect(text).toContain("Usage:");
    expect(text).toContain("rank");
  });

  it("shows every category in the overview", async () => {
    const result = await help.run(contextFor([]));
    const text = result?.text ?? "";
    expect(text).toContain("leveling");
    expect(text).toContain("administration");
    expect(text).toContain("ai");
  });

  it("reports an unknown topic instead of a dead end", async () => {
    const result = await help.run(contextFor(["definitelynotacommand"]));
    expect(result?.text).toContain('No command or category named "definitelynotacommand"');
  });
});
