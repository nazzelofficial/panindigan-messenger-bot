import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { configSchema } from "../../src/config/schema.js";
import { CooldownService } from "../../src/services/cooldown/service.js";
import type { DatabaseBundle } from "../../src/databases/index.js";
import type { CommandDefinition } from "../../src/commands/types.js";
import type { AppLogger } from "../../src/logging/logger.js";

const config = configSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), "config.json"), "utf8")),
);

const command = { name: "ping", cooldownMs: 2000 } as CommandDefinition;

/** In-memory stand-in for the Redis-backed cooldown store. */
function fakeStore() {
  const values = new Map<string, number>();
  const store = {
    acquire: async (key: string, cooldownMs: number) => {
      const now = Date.now();
      const expiresAt = values.get(key);
      if (expiresAt !== undefined && expiresAt > now) {
        return { allowed: false, remainingMs: expiresAt - now };
      }
      values.set(key, now + cooldownMs);
      return { allowed: true, remainingMs: 0 };
    },
    check: async (key: string) => {
      const expiresAt = values.get(key);
      const now = Date.now();
      if (expiresAt !== undefined && expiresAt > now) {
        return { allowed: false, remainingMs: expiresAt - now };
      }
      return { allowed: true, remainingMs: 0 };
    },
    release: async (key: string) => {
      values.delete(key);
    },
  };
  return { store, values };
}

function bundle(store: unknown): DatabaseBundle {
  return {
    redis: {
      keys: { cooldown: (scope: string, id: string, action: string) => `cd:${scope}:${id}:${action}` },
    },
    cooldowns: store,
  } as unknown as DatabaseBundle;
}

describe("cooldown enforcement", () => {
  it("allows the first run and blocks the next one inside the window", async () => {
    const { store } = fakeStore();
    const service = new CooldownService(config, bundle(store));

    const first = await service.checkCommand("u1", "t1", command);
    expect(first.allowed).toBe(true);

    const second = await service.checkCommand("u1", "t1", command);
    expect(second.allowed).toBe(false);
    expect(second.remainingMs).toBeGreaterThan(0);
    expect(service.describe(second)).toMatch(/Please wait/);
  });

  it("releases the keys it took when another key already blocks the run", async () => {
    const { store, values } = fakeStore();
    const service = new CooldownService(config, bundle(store));
    // Hold only the global window, as an unrelated earlier command would.
    values.set("cd:global:all:command", Date.now() + 1000);

    const denied = await service.checkCommand("u1", "t1", command);
    expect(denied.allowed).toBe(false);
    // A blocked run must not silently consume the command's own cooldown,
    // otherwise the next attempt would be denied again for no visible reason.
    expect(values.has("cd:command:ping:execution")).toBe(false);
    expect(values.has("cd:user:u1:ping")).toBe(false);
  });

  it("fails closed, with a readable wait, when Redis never answers", async () => {
    const wedged = {
      acquire: () => new Promise<never>(() => undefined),
      check: () => new Promise<never>(() => undefined),
      release: () => Promise.resolve(),
    };
    const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as AppLogger;
    const service = new CooldownService(config, bundle(wedged), logger);

    const result = await service.checkCommand("u1", "t1", command);
    expect(result.allowed).toBe(false);
    expect(result.remainingMs).toBeGreaterThan(0);
    // The reply must never read as "less than a minute".
    expect(service.describe(result)).toMatch(/Please wait \d+ seconds?/);
    expect(logger.warn).toHaveBeenCalled();
  }, 10_000);
});
