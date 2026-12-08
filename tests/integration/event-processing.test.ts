import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { configSchema } from "../../src/config/schema.js";
import { EventProcessingService } from "../../src/services/event-processing/service.js";
import type { AutomationService } from "../../src/services/automation/service.js";
import type { OutboxService } from "../../src/services/outbox/service.js";
import type { ModerationService } from "../../src/services/moderation/service.js";
import type { DatabaseBundle } from "../../src/databases/index.js";
import type { MessengerGateway, IncomingEvent } from "../../src/messenger/client.js";
import type { CommandDispatcher } from "../../src/commands/dispatcher.js";
import type { AppLogger } from "../../src/logging/logger.js";

const baseConfig = configSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), "config.json"), "utf8")),
);

function harness(
  options: {
    antileft?: boolean;
    welcome?: string;
    goodbye?: string;
    profileError?: boolean;
    /** When true the outbox accepts the rendered PNG instead of refusing it. */
    imageDelivery?: boolean;
    /** When true message archiving throws, as it does when MongoDB is down. */
    archiveFailure?: boolean;
  } = {},
) {
  const config = structuredClone(baseConfig);
  config.modules.automation = true;
  const sent: string[] = [];
  const images: Buffer[] = [];
  const added: string[] = [];
  const archived: unknown[] = [];

  const automation = {
    settings: async () => ({
      welcome_message: options.welcome ?? "",
      goodbye_message: options.goodbye ?? "",
      antileft_enabled: options.antileft ?? false,
    }),
    recordRun: async () => undefined,
  } as unknown as AutomationService;

  const gateway = {
    currentUserId: "BOT",
    getThread: async () => ({
      id: "t1",
      name: "Panindigan",
      isGroup: true,
      participantIds: ["BOT", "U1", "U2", "U3"],
      participants: [
        { id: "BOT", name: "Panindigan Bot", accountType: "user" },
        { id: "U1", name: "Alex", accountType: "user" },
        { id: "U2", name: "Sam", accountType: "user" },
        { id: "U3", name: "Rae", accountType: "user" },
      ],
    }),
    addParticipant: async (_thread: string, id: string) => {
      added.push(id);
    },
    getUser: async (id: string) => {
      if (options.profileError) throw new Error("Profile lookup unavailable");
      return {
        id,
        name: "Alex Santos",
        firstName: "Alex",
        vanity: "alex.santos",
        profileUrl: "https://www.facebook.com/alex.santos",
        photoUrl: null,
        gender: null,
        isFriend: false,
        isVerified: true,
        isBirthday: false,
        type: "user",
      };
    },
    sendText: async () => ({ messageId: "x" }),
  } as unknown as MessengerGateway;

  const outbox = {
    sendSingle: async (_thread: string, text: string) => {
      sent.push(text);
      return true;
    },
    // Returning false mimics a platform that refuses the upload, so the
    // service falls back to the text card instead of dropping the event.
    sendImage: async (_thread: string, bytes: Buffer) => {
      if (!options.imageDelivery) return false;
      images.push(bytes);
      return true;
    },
  } as unknown as OutboxService;

  const databases = {
    automation: {},
    archive: {
      archiveEvent: async (...args: unknown[]) => {
        archived.push(args);
      },
      archiveMessage: async () => {
        if (options.archiveFailure) throw new Error("MongoDB is unavailable");
      },
    },
  } as unknown as DatabaseBundle;

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as AppLogger;

  const moderation = {
    filters: async () => [],
    addWarning: async () => undefined,
    recordAction: async () => undefined,
  } as unknown as ModerationService;
  const service = new EventProcessingService(config, databases, automation, gateway, outbox, moderation, logger);
  return { service, sent, images, added, archived, logger };
}

const JOIN_TIME = Date.UTC(2026, 11, 3, 14, 30, 0); // 10:30 PM in Asia/Manila

const join = (ids: readonly string[]): IncomingEvent => ({
  kind: "participant_join",
  threadId: "t1",
  addedIds: ids,
  timestamp: JOIN_TIME,
  addedBy: "U2",
});
const leave = (ids: readonly string[]): IncomingEvent => ({
  kind: "participant_leave",
  threadId: "t1",
  removedIds: ids,
  timestamp: JOIN_TIME,
  removedBy: "U2",
});
const message = (body: string): IncomingEvent => ({
  kind: "message",
  event: {
    type: "message",
    messageId: "msg-1",
    threadId: "t1",
    senderId: "U1",
    isGroup: true,
    body,
    attachments: [],
    mentions: [],
    isSelf: false,
    timestamp: Date.now(),
  },
});

describe("automatic membership notices", () => {
  it("sends one clean welcome card for a new member", async () => {
    const { service, sent, archived } = harness();
    await service.handle(join(["U1"]));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("WELCOME, ALEX ✓");
    expect(sent[0]).toContain("Profile: facebook.com/alex.santos");
    expect(sent[0]).toContain("Glad you joined Panindigan.");
    // Real data only: join time from the Messenger event, count and position
    // from the live participant list with the bot excluded.
    expect(sent[0]).toContain("Joined: December 3, 2026 at 10:30 PM");
    expect(sent[0]).toContain("Members: 3 (bot excluded)");
    expect(sent[0]).toContain("List position: #1 of 3");
    expect(sent[0]).not.toContain("Account created"); // no such Messenger data
    expect(sent[0]).not.toMatch(/[╔═║╠╚╗╝╣╩╦]/); // heavy box chars break Messenger
    expect(archived).toHaveLength(1);
  });

  it("falls back to the thread name when Messenger gives no profile", async () => {
    const { service, sent } = harness({ profileError: true });
    await service.handle(join(["U1"]));
    expect(sent[0]).toContain("WELCOME, ALEX");
    expect(sent[0]).not.toContain("Profile:");
    expect(sent[0]).not.toContain("✓"); // no verified badge without a profile
  });

  it("uses the last member's real position and never invents an account date", async () => {
    const { service, sent } = harness();
    await service.handle(join(["U3"]));
    expect(sent[0]).toContain("List position: #3 of 3");
    expect(sent[0]).not.toMatch(/Account|creation date|created on/i);
  });

  it("honours the configured welcome message with its line breaks", async () => {
    const { service, sent } = harness({ welcome: "Welcome in!\nCheck the pinned rules." });
    await service.handle(join(["U1"]));
    expect(sent[0]).toContain("Welcome in!");
    expect(sent[0]).toContain("Check the pinned rules.");
  });

  it("sends a farewell and does not re-add when anti-left is off", async () => {
    const { service, sent, added } = harness();
    await service.handle(leave(["U1"]));
    expect(added).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("GOODBYE, ALEX");
  });

  it("re-adds a leaver and announces it when anti-left is on", async () => {
    const { service, sent, added } = harness({ antileft: true });
    await service.handle(leave(["U1"]));
    expect(added).toEqual(["U1"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("WELCOME BACK, ALEX");
    expect(sent[0]).not.toContain("GOODBYE");

    // The re-add emits a join event of its own — it must not get a second card.
    await service.handle(join(["U1"]));
    expect(sent).toHaveLength(1);
  });

  it("does not undo an intentional admin removal", async () => {
    const { service, sent, added } = harness({ antileft: true });
    service.suppressReadd("t1", "U1");
    await service.handle(leave(["U1"]));
    expect(added).toEqual([]);
    expect(sent[0]).toContain("GOODBYE, ALEX");

    service.allowReadd("t1", "U1");
    await service.handle(leave(["U2"]));
    expect(added).toEqual(["U2"]);
  });

  it("ignores the bot itself and repeated membership events", async () => {
    const { service, sent, added } = harness({ antileft: true });
    await service.handle(join(["BOT"]));
    expect(sent).toHaveLength(0);

    await service.handle(join(["U1"]));
    await service.handle(join(["U1"]));
    expect(sent).toHaveLength(1);

    await service.handle(leave(["U1"]));
    await service.handle(leave(["U1"]));
    expect(added).toEqual(["U1"]);
    expect(sent.filter((text) => text.includes("WELCOME BACK"))).toHaveLength(1);
  });

  it("keeps a mixed batch adjacent: restore one, farewell the other", async () => {
    const { service, sent, added } = harness({ antileft: true });
    service.suppressReadd("t1", "U2");
    await service.handle(leave(["U1", "U2"]));
    expect(added).toEqual(["U1"]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain("WELCOME BACK");
    expect(sent[1]).toContain("GOODBYE");
  });

  it("keeps notices free of hidden nonces while distinct events still send", async () => {
    const { service, sent } = harness();
    await service.handle(join(["U1"]));
    await service.handle(join(["U2"]));
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toBe(sent[1]);
    // Nothing invisible may reach the chat: no zero-width nonce, ever.
    expect(sent.every((text) => !/[\u200B-\u200D\uFEFF]/.test(text))).toBe(true);
  });

  it("delivers the rendered card as an image with no text caption", async () => {
    const { service, sent, images } = harness({ imageDelivery: true });
    await service.handle(join(["U1"]));
    expect(images).toHaveLength(1);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(images[0]!.subarray(0, 8)).toEqual(png);
    expect(sent).toHaveLength(0); // image only — never a caption
  });
});

describe("message dispatch resilience", () => {
  function withDispatcher(service: EventProcessingService, behaviour?: () => Promise<void>) {
    const dispatched: string[] = [];
    service.setDispatcher({
      handle: async () => {
        if (behaviour) await behaviour();
        dispatched.push("handled");
        return { handled: true, success: true, durationMs: 1 };
      },
    } as unknown as CommandDispatcher);
    return dispatched;
  }

  it("still dispatches the command when message archiving fails", async () => {
    const { service, logger } = harness({ archiveFailure: true });
    const dispatched = withDispatcher(service);
    await service.handle(message("!balance"));
    expect(dispatched).toEqual(["handled"]);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("still dispatches the command when the archive repository is absent", async () => {
    const { service } = harness();
    const dispatched = withDispatcher(service);
    await service.handle(message("!balance"));
    expect(dispatched).toEqual(["handled"]);
  });

  it("logs a dispatcher failure instead of rejecting the handler", async () => {
    const { service, logger } = harness();
    withDispatcher(service, async () => {
      throw new Error("command pipeline exploded");
    });
    await expect(service.handle(message("!balance"))).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
  });
});


