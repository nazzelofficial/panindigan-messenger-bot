import winston from "winston";
import type { AppConfig } from "../config/index.js";
import { renderLogLine } from "./colorized-destination.js";

type LogFn = (...args: unknown[]) => AppLogger;

export interface AppLogger {
  level: string;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
  debug: LogFn;
  fatal: LogFn;
  trace: LogFn;
  child: (bindings: Record<string, unknown>) => AppLogger;
  flush: () => void;
}

const LEVELS: winston.config.AbstractConfigSetLevels = {
  fatal: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
  trace: 5,
};

const SENSITIVE_KEYS = new Set([
  "appstate", "fb_appstate", "password", "smtppassword", "token", "accesstoken",
  "bottoken", "apikey", "api_key", "authorization", "cookie", "connectionstring",
  "databaseurl", "authenticationtoken", "sessionsecret", "secret", "privatekey",
]);

function redactValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redactValue(v, seen));
  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) out[k] = "[REDACTED]";
      else out[k] = redactValue(v, seen);
    }
    return out;
  }
  return value;
}

function wrap(logger: winston.Logger): AppLogger {
  const call = (level: string, args: unknown[]): AppLogger => {
    if (args.length === 1) {
      const [a] = args;
      if (typeof a === "string") logger.log(level, a);
      else if (a && typeof a === "object") logger.log(level, { ...(a as Record<string, unknown>) });
      else logger.log(level, String(a));
    } else if (args.length >= 2) {
      const [a, b, ...rest] = args;
      if (a && typeof a === "object" && typeof b === "string") {
        logger.log(level, b, a as Record<string, unknown>, ...rest);
      } else if (typeof a === "string") {
        logger.log(level, a, ...(b !== undefined ? [b] : []), ...rest);
      } else {
        logger.log(level, String(a), b as any, ...rest);
      }
    } else {
      logger.log(level, "");
    }
    return api;
  };

  const api: AppLogger = {
    get level() { return logger.level; },
    set level(v: string) { logger.level = v; },
    info: (...args) => call("info", args),
    warn: (...args) => call("warn", args),
    error: (...args) => call("error", args),
    debug: (...args) => call("debug", args),
    fatal: (...args) => call("fatal", args),
    trace: (...args) => call("trace", args),
    child: (bindings) => wrap(logger.child(bindings)),
    flush: () => undefined,
  };
  return api;
}

export function createLogger(config: AppConfig): AppLogger {
  const base = winston.createLogger({
    levels: LEVELS,
    level: config.logging.minimumLevel === "trace" ? "trace" : config.logging.minimumLevel,
    defaultMeta: {
      library: "panindigan-messenger-bot",
      environment: config.application.environment,
      botName: config.identity.botName,
    },
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.printf((info) => {
        const { timestamp, level, message, splat, ...rest } = info as Record<string, unknown>;
        let meta = rest;
        if (config.logging.redactSensitiveValues) meta = redactValue(meta) as Record<string, unknown>;
        const lvl = typeof level === "string" ? level : "info";
        const pinoLike = {
          time: typeof timestamp === "string" ? Date.parse(timestamp) : Date.now(),
          level: lvl === "fatal" ? 60 : lvl === "error" ? 50 : lvl === "warn" ? 40 : lvl === "info" ? 30 : lvl === "debug" ? 20 : 10,
          msg: typeof message === "string" ? message : String(message ?? ""),
          ...meta,
        };
        return renderLogLine(JSON.stringify(pinoLike));
      }),
    ),
    transports: [new winston.transports.Console({ stderrLevels: ["fatal", "error"] })],
  });

  return wrap(base);
}

export function childLogger(parent: AppLogger, component: string): AppLogger {
  return parent.child({ module: component });
}
