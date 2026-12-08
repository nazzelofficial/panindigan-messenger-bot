import type { AppConfig } from "../../config/index.js";
import type { DatabaseBundle } from "../../databases/index.js";
import type { AppLogger } from "../../logging/logger.js";
import type { IncomingEvent, MessengerGateway } from "../../messenger/client.js";
import type { CommandDispatcher } from "../../commands/dispatcher.js";
import type { AutomationService } from "../automation/service.js";
import type { OutboxService } from "../outbox/service.js";
import type { ModerationService } from "../moderation/service.js";
import { splitMessage } from "../../utils/text.js";
import { antiLeftEnabled } from "../../utils/antileft.js";
import { formatDateTime } from "../../utils/time.js";
import { withTimeout } from "../../utils/promise.js";
import { panel } from "../../utils/response.js";
import { renderMemberCard, type MemberCardSpec } from "../../utils/member-card.js";
import {
  welcomeCard,
  farewellCard,
  readdedCard,
  memberLabel,
  customLines,
  type WelcomeProfile,
} from "../../utils/member-messages.js";

const MEMBERSHIP_DEDUPE_MS = 60_000;
const READ_ADD_COOLDOWN_MS = 5 * 60_000;
const REMOVAL_SUPPRESSION_MS = 2 * 60_000;
const NAME_CACHE_MS = 6 * 60 * 60_000;
/**
 * De-duplication and archiving are bookkeeping, not the reply itself. Both are
 * bounded so an unreachable Redis or MongoDB can never hold a command response
 * hostage: MongoDB alone allows 10s of server selection before it throws, and
 * Redis is configured with its offline queue enabled, which never gives up.
 */
const AUXILIARY_TIMEOUT_MS = 3_000;

/** Best-effort thread id for log context; membership events carry it directly. */
function threadIdOf(incoming: IncomingEvent): string | undefined {
  if ("threadId" in incoming) return incoming.threadId;
  if ("event" in incoming) {
    const threadId = (incoming.event as { threadId?: unknown }).threadId;
    return typeof threadId === "string" ? threadId : undefined;
  }
  return undefined;
}

/** Validates, de-duplicates and routes incoming Messenger activity. */
export class EventProcessingService {
  private dispatcher: CommandDispatcher | undefined;

  /** Short-lived guards so re-adding a leaver cannot loop or undo a kick/ban. */
  readonly #seenEvents = new Map<string, number>();
  readonly #suppressed = new Map<string, number>();
  readonly #readdAt = new Map<string, number>();
  readonly #botReadds = new Map<string, number>();
  readonly #names = new Map<string, { name: string; expiresAt: number }>();

  public constructor(
    private readonly config: AppConfig,
    private readonly databases: DatabaseBundle,
    private readonly automation: AutomationService,
    private readonly gateway: MessengerGateway,
    private readonly outbox: OutboxService,
    private readonly moderation: ModerationService,
    private readonly logger: AppLogger,
  ) {}

  public setDispatcher(dispatcher: CommandDispatcher): void {
    this.dispatcher = dispatcher;
  }

  /**
   * Marks a removal as intentional (kick/ban). Anti-left will not undo it.
   * Call this before `removeParticipant` so the leave event cannot race ahead.
   */
  public suppressReadd(threadId: string, userId: string, ttlMs = REMOVAL_SUPPRESSION_MS): void {
    this.#suppressed.set(`${threadId}:${userId}`, Date.now() + ttlMs);
  }

  /** Releases the guard when a removal attempt fails. */
  public allowReadd(threadId: string, userId: string): void {
    this.#suppressed.delete(`${threadId}:${userId}`);
  }

  public async handle(incoming: IncomingEvent): Promise<void> {
    try {
      await this.#route(incoming);
    } catch (error) {
      // The gateway fires these handlers without awaiting them, so an error
      // escaping here used to surface only as an unhandled rejection while the
      // chat saw no reply at all. Log it with context so a missed response is
      // diagnosable instead of silent.
      this.logger.error(
        {
          kind: incoming.kind,
          threadId: threadIdOf(incoming),
          error: error instanceof Error ? error.message.slice(0, 300) : String(error),
        },
        "Event handling failed before a response could be sent",
      );
    }
  }

  async #route(incoming: IncomingEvent): Promise<void> {
    if (incoming.kind === "message" || incoming.kind === "message_reply") {
      const event = incoming.event;
      if (!event.messageId || !event.threadId || !event.senderId) return;
      if (this.config.security.validateIncomingEvents && typeof event.timestamp !== "number")
        return;
      if (this.config.security.deduplicateIncomingEvents) {
        if (!(await this.#claimDedupe(event.messageId))) return;
      }
      await this.#archiveMessage(event.messageId, event.threadId, event.senderId, event.body, event.attachments);
      const isCommand = event.body?.startsWith(this.config.identity.commandPrefix) ?? false;
      if (!isCommand && this.config.modules.leveling && !event.isSelf) {
        await this.awardParticipationXp(event.senderId).catch((error: unknown) => {
          this.logger.warn({ error: String(error) }, "Could not award participation XP");
        });
      }
      const outcome = await this.dispatcher?.handle(incoming);
      if (!outcome?.handled && !isCommand) {
        const blocked = await this.#checkContentGuard(event.threadId, event.senderId, event.body ?? "", event.isSelf);
        if (!blocked) await this.runAutomation(event.threadId, event.body ?? "");
      }
      return;
    }

    if (incoming.kind === "participant_join" || incoming.kind === "participant_leave") {
      const ids = incoming.kind === "participant_join" ? incoming.addedIds : incoming.removedIds;
      await this.#archiveEvent(incoming.kind, incoming.threadId, {
        kind: incoming.kind,
        threadId: incoming.threadId,
        memberIds: [...ids],
        timestamp: incoming.timestamp,
      });
      if (incoming.kind === "participant_join") {
        await this.#onJoin(incoming.threadId, ids, incoming.timestamp);
      } else {
        await this.#onLeave(incoming.threadId, ids, incoming.timestamp);
      }
      return;
    }

    await this.#archiveEvent(
      incoming.kind,
      "threadId" in incoming ? incoming.threadId : null,
      { ...incoming },
    );
  }

  async #archiveEvent(kind: string, threadId: string | null, payload: Record<string, unknown>): Promise<void> {
    try {
      await this.databases.archive?.archiveEvent(kind, threadId, payload);
    } catch (error) {
      this.logger.warn(
        { kind, threadId, error: error instanceof Error ? error.message : String(error) },
        "Could not archive membership event",
      );
    }
  }

  async #claimDedupe(eventId: string): Promise<boolean> {
    if (!this.databases.redis) return true;
    const key = this.databases.redis.keys.dedupe(eventId);
    try {
      return await withTimeout(
        this.databases.redis.set(key, "1", { ttlMs: 10 * 60_000, nx: true }),
        AUXILIARY_TIMEOUT_MS,
        "de-duplication claim timed out",
      );
    } catch (error) {
      // Dropping a duplicate is recoverable; dropping the reply is not, so an
      // unavailable Redis degrades to processing the event.
      this.logger.warn(
        { eventId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) },
        "De-duplication unavailable; processing the event anyway",
      );
      return true;
    }
  }

  /** Archiving is best effort and must never delay or cancel a reply. */
  async #archiveMessage(
    messageId: string,
    threadId: string,
    senderId: string,
    body: string | null,
    attachments: readonly unknown[] | undefined,
  ): Promise<void> {
    const archive = this.databases.archive;
    if (!archive || typeof archive.archiveMessage !== "function") return;
    try {
      await withTimeout(
        archive.archiveMessage({
          messageId,
          threadId,
          senderId,
          body,
          attachments: attachments ? [...attachments] : [],
        }),
        AUXILIARY_TIMEOUT_MS,
        "message archiving timed out",
      );
    } catch (error) {
      this.logger.warn(
        { messageId, threadId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) },
        "Could not archive message; the response was still sent",
      );
    }
  }

  /** Delta streams can repeat the same membership change; absorb duplicates. */
  #claimMembership(kind: string, threadId: string, userId: string): boolean {
    this.#prune(this.#seenEvents);
    const key = `${kind}:${threadId}:${userId}`;
    const existing = this.#seenEvents.get(key);
    if (existing !== undefined && existing > Date.now()) return false;
    this.#seenEvents.set(key, Date.now() + MEMBERSHIP_DEDUPE_MS);
    return true;
  }

  #prune(map: Map<string, number>): void {
    if (map.size < 400) return;
    const now = Date.now();
    for (const [key, expiresAt] of map) if (expiresAt <= now) map.delete(key);
  }

  /** A re-add emits its own join event; don't answer it with a second card. */
  #consumeBotReadd(threadId: string, userId: string): boolean {
    this.#prune(this.#botReadds);
    const key = `${threadId}:${userId}`;
    const expiresAt = this.#botReadds.get(key);
    if (expiresAt === undefined || expiresAt <= Date.now()) return false;
    this.#botReadds.delete(key);
    return true;
  }

  #isSuppressed(threadId: string, userId: string): boolean {
    const expiresAt = this.#suppressed.get(`${threadId}:${userId}`);
    return expiresAt !== undefined && expiresAt > Date.now();
  }

  #onReaddCooldown(threadId: string, userId: string): boolean {
    this.#prune(this.#readdAt);
    const expiresAt = this.#readdAt.get(`${threadId}:${userId}`);
    return expiresAt !== undefined && expiresAt > Date.now();
  }

  #cacheName(threadId: string, userId: string, name: string | null | undefined): void {
    if (!name) return;
    this.#names.set(`${threadId}:${userId}`, {
      name,
      expiresAt: Date.now() + NAME_CACHE_MS,
    });
    if (this.#names.size > 500) {
      const now = Date.now();
      for (const [key, value] of this.#names) if (value.expiresAt <= now) this.#names.delete(key);
    }
  }

  /** Best-effort display names from the live thread; IDs are a safe fallback. */
  async #resolveNames(threadId: string, ids: readonly string[]): Promise<{
    names: string[];
    threadName: string | null;
    participantIds: readonly string[];
  }> {
    let thread: Awaited<ReturnType<MessengerGateway["getThread"]>> | undefined;
    try {
      thread = await this.gateway.getThread?.(threadId);
    } catch {
      thread = undefined;
    }
    const live = new Map((thread?.participants ?? []).map((participant) => [participant.id, participant.name]));
    const names = ids.map((id) => {
      const fromThread = live.get(id);
      if (typeof fromThread === "string" && fromThread.trim()) {
        this.#cacheName(threadId, id, fromThread);
        return fromThread;
      }
      const cached = this.#names.get(`${threadId}:${id}`);
      if (cached && cached.expiresAt > Date.now()) return cached.name;
      return memberLabel(id);
    });
    return {
      names,
      threadName: thread?.name ?? null,
      participantIds: thread?.participantIds ?? [],
    };
  }

  /** Profile lookup is best-effort; the card falls back to the thread name. */
  async #profile(userId: string): Promise<WelcomeProfile | undefined> {
    try {
      const user = await this.gateway.getUser?.(userId);
      if (!user) return undefined;
      return {
        name: user.name,
        firstName: user.firstName,
        vanity: user.vanity,
        profileUrl: user.profileUrl,
        photoUrl: user.photoUrl,
        isVerified: user.isVerified,
      };
    } catch {
      return undefined;
    }
  }

  /**
   * Renders the PNG card and queues it on the thread outbox. Returns false when
   * the image could not be rendered or delivered, so the caller can fall back to
   * a text notice instead of dropping the membership event.
   */
  async #sendCard(threadId: string, spec: MemberCardSpec): Promise<boolean> {
    try {
      const bytes = await renderMemberCard(spec);
      return await this.outbox.sendImage(threadId, bytes);
    } catch (error) {
      this.logger.warn(
        { threadId, error: error instanceof Error ? error.message : String(error) },
        "Could not render or send member card image",
      );
      return false;
    }
  }

  async #settings(threadId: string): Promise<Record<string, unknown> | undefined> {
    if (!this.databases.automation) return undefined;
    try {
      return await this.automation.settings(threadId);
    } catch (error) {
      this.logger.warn(
        { threadId, error: error instanceof Error ? error.message : String(error) },
        "Could not read group settings for member notice",
      );
      return undefined;
    }
  }

  #members(ids: readonly string[], kind: string, threadId: string): string[] {
    const self = this.gateway.currentUserId;
    return ids.filter((id) => {
      if (typeof id !== "string" || id.length === 0 || id === self) return false;
      if (kind === "join" && this.#consumeBotReadd(threadId, id)) return false;
      return this.#claimMembership(kind, threadId, id);
    });
  }

  /** One real image card (background + the joiner's FB photo), text as fallback. */
  async #onJoin(threadId: string, ids: readonly string[], joinedAt: number): Promise<void> {
    if (!this.config.modules.automation) return;
    const members = this.#members(ids, "join", threadId);
    if (members.length === 0) return;
    try {
      const [{ names, threadName, participantIds }, settings, profile] = await Promise.all([
        this.#resolveNames(threadId, members),
        this.#settings(threadId),
        members.length === 1 ? this.#profile(members[0]!) : Promise.resolve(undefined),
      ]);
      // Live count from Messenger's participant list, with the bot removed.
      const memberIds = participantIds.filter((id) => id !== this.gateway.currentUserId);
      const memberCount = memberIds.length > 0 ? memberIds.length : undefined;
      const newest = members.find((id) => memberIds.includes(id));
      const listPosition = newest !== undefined ? memberIds.indexOf(newest) + 1 : undefined;

      const prefix = this.config.identity.commandPrefix;
      const timeZone = this.config.application.timezone;
      const displayName = profile?.firstName ?? profile?.name ?? names[0] ?? "New member";
      const subtitle = threadName
        ? `Glad you joined ${threadName}.`
        : "Glad you joined the group.";
      const configured = customLines(settings?.["welcome_message"]);
      const bodyLines =
        configured.length > 0
          ? configured
          : ["Say hello so we can get to know you.", "Pinned rules are at the top of the group."];

      // Only values Messenger itself reported — never a guess or a bot timestamp.
      const meta: Array<readonly [string, string]> = [];
      if (typeof joinedAt === "number" && Number.isFinite(joinedAt)) {
        meta.push(["Joined", formatDateTime(joinedAt, timeZone)]);
      }
      if (typeof memberCount === "number" && memberCount > 0) {
        meta.push(["Members", `${memberCount}`]);
      }
      if (
        typeof listPosition === "number" &&
        listPosition > 0 &&
        typeof memberCount === "number" &&
        memberCount > 0
      ) {
        meta.push(["Position", `#${listPosition} of ${memberCount}`]);
      }

      const delivered = await this.#sendCard(threadId, {
        kind: "welcome",
        eyebrow: "WELCOME",
        name: displayName,
        subtitle,
        lines: bodyLines,
        meta,
        footer: `Type ${prefix}help for the command list.`,
        photoUrl: profile?.photoUrl ?? null,
        isVerified: profile?.isVerified === true,
      });

      if (!delivered) {
        await this.outbox.sendSingle(
          threadId,
          welcomeCard({
            names,
            profile,
            threadName,
            custom: settings?.["welcome_message"],
            prefix,
            joinedAt,
            memberCount,
            listPosition,
            timeZone,
          }),
        );
      }
      this.logger.info(
        { threadId, members: members.length, image: delivered },
        "Welcome notice delivered",
      );
    } catch (error) {
      this.logger.warn(
        { threadId, error: error instanceof Error ? error.message : String(error) },
        "Could not deliver welcome notice",
      );
    }
  }

  async #onLeave(threadId: string, ids: readonly string[], leftAt: number): Promise<void> {
    const members = this.#members(ids, "leave", threadId);
    if (members.length === 0) return;
    try {
      const [{ names }, settings] = await Promise.all([
        this.#resolveNames(threadId, members),
        this.#settings(threadId),
      ]);
      const nameById = new Map(members.map((id, index) => [id, names[index] ?? id]));
      const protection = antiLeftEnabled(settings);
      const restored: Array<{ id: string; name: string }> = [];
      const farewells: Array<{ id: string; name: string }> = [];

      for (const id of members) {
        const name = nameById.get(id) ?? id;
        const canRestore =
          protection && !this.#isSuppressed(threadId, id) && !this.#onReaddCooldown(threadId, id);
        if (canRestore) {
          try {
            await this.gateway.addParticipant(threadId, id);
            this.#botReadds.set(`${threadId}:${id}`, Date.now() + MEMBERSHIP_DEDUPE_MS);
            this.#readdAt.set(`${threadId}:${id}`, Date.now() + READ_ADD_COOLDOWN_MS);
            restored.push({ id, name });
            if (this.databases.automation) {
              await this.automation
                .recordRun(threadId, "antileft_readd", { userId: id })
                .catch(() => undefined);
            }
            continue;
          } catch (error) {
            this.logger.warn(
              { threadId, userId: id, error: error instanceof Error ? error.message : String(error) },
              "Anti-left could not re-add a member",
            );
          }
        }
        farewells.push({ id, name });
      }

      if (restored.length > 0) {
        await this.outbox.sendSingle(
          threadId,
          readdedCard({
            names: restored.map((entry) => entry.name),
            prefix: this.config.identity.commandPrefix,
          }),
        );
        this.logger.info({ threadId, members: restored.length }, "Anti-left restored members");
      }

      if (farewells.length > 0) {
        if (!this.config.modules.automation) return;
        const prefix = this.config.identity.commandPrefix;
        const timeZone = this.config.application.timezone;
        const configured = customLines(settings?.["goodbye_message"]);
        const bodyLines =
          configured.length > 0 ? configured : ["Thanks for being here. You will be missed."];

        // A single leaver gets their real Facebook photo on the card; a batch
        // leave has no single profile, so the card shows a plain monogram.
        const profile = farewells.length === 1 ? await this.#profile(farewells[0]!.id) : undefined;
        const displayName =
          farewells.length === 1
            ? (profile?.firstName ?? profile?.name ?? farewells[0]!.name)
            : "Our members";
        const meta: Array<readonly [string, string]> = [];
        if (typeof leftAt === "number" && Number.isFinite(leftAt)) {
          meta.push(["Left", formatDateTime(leftAt, timeZone)]);
        }

        const delivered = await this.#sendCard(threadId, {
          kind: "goodbye",
          eyebrow: "GOODBYE",
          name: displayName,
          subtitle: "It was good having you here.",
          lines: bodyLines,
          meta,
          footer: `Type ${prefix}help for the command list.`,
          photoUrl: profile?.photoUrl ?? null,
          isVerified: profile?.isVerified === true,
        });

        if (!delivered) {
          await this.outbox.sendSingle(
            threadId,
            farewellCard({
              names: farewells.map((entry) => entry.name),
              custom: settings?.["goodbye_message"],
            }),
          );
        }
        this.logger.info(
          { threadId, members: farewells.length, image: delivered },
          "Farewell notice delivered",
        );
      }
    } catch (error) {
      this.logger.warn(
        { threadId, error: error instanceof Error ? error.message : String(error) },
        "Could not deliver leave notice",
      );
    }
  }

  private async awardParticipationXp(facebookId: string): Promise<void> {
    if (!this.databases.users) return;
    const user = await this.databases.users.upsert(facebookId);
    // Small, bounded XP award with a Redis lock so rapid messages cannot farm XP.
    const key = this.databases.redis?.keys.cooldown("user", facebookId, "xp") ?? `xp:${facebookId}`;
    if (this.databases.cooldowns) {
      const check = await this.databases.cooldowns.acquire(key, 60_000);
      if (!check.allowed) return;
    }
    await this.databases.leveling?.addXp(user.id, 5);
  }

  private async runAutomation(threadId: string, body: string): Promise<void> {
    if (!this.config.modules.automation || !body || !this.databases.automation) return;
    const responses = await this.automation.matchingResponses(threadId, body);
    for (const response of responses) {
      const text = (response as { response_text?: string }).response_text;
      if (!text) continue;
      await this.send(threadId, text);
      await this.automation.recordRun(threadId, "auto_response", { trigger: body });
    }
  }

  private async send(threadId: string, text: string): Promise<void> {
    for (const chunk of splitMessage(text, 1900)) await this.gateway.sendText(threadId, chunk);
}
  /** Returns true when the message was handled as blocked content. */
  async #checkContentGuard(threadId: string, senderId: string, body: string, isSelf: boolean): Promise<boolean> {
    if (isSelf || !body.trim()) return false;
    if (!this.config.modules.moderation || !this.databases.moderation) return false;
    let settings: Record<string, unknown> | undefined;
    try { settings = await this.automation.settings(threadId); } catch { return false; }
    if (settings?.["content_guard_enabled"] !== true) return false;

    const groupId = Number(threadId);
    if (!Number.isSafeInteger(groupId)) return false;
    let filters: unknown[];
    try {
      filters = await this.moderation.filters(groupId);
    } catch {
      return false;
    }
    if (filters.length === 0) return false;

    const lower = body.toLowerCase();
    const matched = filters.find((row) => {
      if (typeof row !== "object" || row === null) return false;
      const word = (row as Record<string, unknown>)["word"];
      return typeof word === "string" && word.length > 0 && lower.includes(word.toLowerCase());
    });
    if (!matched) return false;

    const word = String((matched as Record<string, unknown>)["word"] ?? "blocked word");
    const action = String((matched as Record<string, unknown>)["action"] ?? "warn");
    try {
      await this.moderation.addWarning(groupId, senderId, "content-guard", `Blocked word: ${word}`);
      await this.moderation.recordAction(groupId, "content_guard", senderId, "content-guard", `Matched "${word}" (${action})`);
    } catch { /* best effort */ }

    const note = action === "delete"
      ? "I cannot delete another person's message on Messenger. I recorded a warning instead."
      : action === "kick"
        ? "This word is set to kick. A group admin can review it with !modlogs."
        : "A warning was recorded.";
    await this.outbox.sendSingle(
      threadId,
      panel({
        title: "CONTENT GUARD",
        tone: "warning",
        lines: [
          "A message containing a blocked word was detected.",
          "Action: warning recorded",
          `Note: ${note}`,
          `Admins: ${this.config.identity.commandPrefix}contentguard status · ${this.config.identity.commandPrefix}filterlist`,
        ],
      }),
    ).catch(() => undefined);

    if (action === "kick") {
      this.suppressReadd(threadId, senderId);
      try {
        const client = this.gateway.raw?.();
        if (client) await client.removeParticipant(threadId, senderId);
      } catch (error) {
        this.allowReadd(threadId, senderId);
        this.logger.warn({ error: String(error) }, "Content guard kick failed");
      }
    }
    return true;
  }
}
