import path from "node:path";
import type { ClientOptions, Credentials } from "panindigan-automate";
import type { AppConfig, ResolvedSecrets } from "../config/index.js";
import type { AppLogger } from "../logging/logger.js";
import type { DatabaseBundle } from "../databases/index.js";
import { EnvironmentError } from "../utils/env.js";
import { DurableSessionStorage } from "./session-storage.js";

/**
 * Maps application configuration onto the ClientOptions of the installed
 * panindigan-automate. No legacy FCA option is passed through.
 */
export function buildClientOptions(
  config: AppConfig,
  secrets: ResolvedSecrets,
  databases?: DatabaseBundle,
  logger?: AppLogger,
): ClientOptions {
  // When the database bundle is available, persist the refreshed session in
  // Turso (durable) with the local file as a mirror/fallback. On ephemeral
  // hosts the file is lost on restart, so the durable copy is what keeps the
  // account logged in without a manual AppState re-export.
  const sessionStorage = databases
    ? new DurableSessionStorage(path.resolve(process.cwd(), "data", "session"), databases, logger)
    : undefined;
  const options: ClientOptions = {
    httpTimeout: config.messenger.connection.requestTimeoutMs,
    httpRetries: config.databases.turso.maximumRetries,
    reconnectAttempts: config.messenger.connection.reconnectAutomatically
      ? config.messenger.connection.maximumReconnectAttempts
      : 0,
    reconnectDelayMax: config.messenger.connection.reconnectDelayMs,
    userAgent: config.messenger.userAgent.trim() === "" ? undefined : config.messenger.userAgent,
    httpProxy: secrets.messengerProxyUrl,
    persistSession: true,
    storageAdapter: sessionStorage ?? "file",
    storageDirectory: path.resolve(process.cwd(), "data", "session"),
    logLevel: config.logging.minimumLevel,
    prettyPrint: config.logging.usePrettyOutput,
    // Automatic self-updates are disabled for a deterministic production
    // deployment; upgrades are performed deliberately by the operator.
    update: { enabled: false },
  };
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates the AppState before handing it to the library. Required cookies
 * are checked by name only — no values are ever read into logs or errors.
 */
export function parseAndValidateAppState(raw: string, logger?: AppLogger): Credentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new EnvironmentError("FB_APPSTATE", "FB_APPSTATE must contain valid JSON AppState data.");
  }

  let names: Set<string>;
  if (Array.isArray(parsed)) {
    names = new Set(parsed.filter(isRecord).map((entry) => String(entry.key ?? entry.name ?? "")));
    if (names.size === 0) {
      throw new EnvironmentError("FB_APPSTATE", "FB_APPSTATE contains no recognizable cookies.");
    }
  } else if (isRecord(parsed)) {
    names = new Set(Object.keys(parsed));
  } else {
    throw new EnvironmentError("FB_APPSTATE", "FB_APPSTATE must be an AppState array or object.");
  }

  const required = ["c_user", "xs", "datr"];
  const missing = required.filter((name) => !names.has(name));
  if (missing.length > 0) {
    throw new EnvironmentError(
      "FB_APPSTATE",
      `FB_APPSTATE is missing required cookies: ${missing.join(", ")}. Re-export the AppState from a logged-in browser session.`,
    );
  }
  // The library normalizes facebook.com domains itself. `sb` and `fr` are
  // recommended extras from browser exports, but they are not required for
  // login. `presence` is intentionally not checked: it is not a standard
  // facebook.com login cookie and is commonly absent on mobile browsers
  // (e.g. Quetta) that are not in desktop-site mode.
  const recommended = ["sb", "fr"];
  const missingRecommended = recommended.filter((name) => !names.has(name));
  if (missingRecommended.length > 0) {
    logger?.warn(
      { missingCookies: missingRecommended, cookieCount: names.size },
      "AppState lacks optional browser cookies; re-export the complete jar from the browser where you are logged in if login fails",
    );
  }
  return parsed as Credentials;
}
