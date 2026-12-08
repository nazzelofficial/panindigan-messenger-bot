import type { AppConfig } from "../../config/index.js";
import type { DatabaseBundle } from "../../databases/index.js";
import type { AppLogger } from "../../logging/logger.js";
import { withTimeout } from "../../utils/promise.js";

/**
 * Redis queues commands while it reconnects (its offline queue is enabled), so
 * a stalled Redis would otherwise hold the reply path instead of throttling it.
 */
const REDIS_TIMEOUT_MS = 2_000;

export interface AntiSpamResult {
  allowed: boolean;
  delayMs: number;
  count: number;
}

/** Sliding-window anti-spam with progressive throttling. */
export class AntiSpamService {
  public constructor(
    private readonly config: AppConfig,
    private readonly databases: DatabaseBundle,
    private readonly logger: AppLogger,
  ) {}

  public async evaluate(userId: string, threadId: string): Promise<AntiSpamResult> {
    const settings = this.config.rateLimiting.antiSpam;
    if (!settings.enabled || !this.databases.rateLimiter || !this.databases.redis) {
      return { allowed: true, delayMs: 0, count: 0 };
    }
    const key = this.databases.redis.keys.antiSpam(`${userId}:${threadId}`);
    const result = await withTimeout(
      this.databases.rateLimiter.allow(
        key,
        settings.observationWindowMs,
        settings.maximumMessages,
      ),
      REDIS_TIMEOUT_MS,
      "anti-spam evaluation timed out",
    ).catch((error: unknown) => {
      // Fail open so a stalled Redis cannot freeze the reply path; the sliding
      // window resumes as soon as Redis answers again.
      this.logger.warn(
        { userId, threadId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) },
        "Anti-spam state unreadable; allowing the message",
      );
      return null;
    });
    if (result === null) return { allowed: true, delayMs: 0, count: 0 };
    if (result.allowed) return { allowed: true, delayMs: 0, count: result.count };

    const overage = Math.max(1, result.count - settings.maximumMessages + 1);
    const delayMs = Math.min(
      settings.maximumDelayMs,
      settings.initialDelayMs + overage * settings.initialDelayMs,
    );
    this.logger.warn(
      { userId, threadId, count: result.count, delayMs },
      "Anti-spam limit triggered",
    );
    // Return a DENIAL (not allowed:true) so the dispatcher can tell the user
    // to slow down. Previously this slept and then returned allowed:true,
    // making the dispatcher's `if (!spam.allowed)` branch dead code — rapid
    // messages were throttled invisibly with no explanatory reply.
    return { allowed: false, delayMs, count: result.count };
  }
}
