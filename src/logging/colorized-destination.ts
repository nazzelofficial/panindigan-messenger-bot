/**
 * Panindigan Messenger Bot - clean colorized console renderer.
 * Never emits raw JSON. Soft, readable colors (not glaring).
 */

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  darkGray: "\x1b[38;5;240m",
  gray: "\x1b[38;5;244m",
  // Soft vibrant palette — readable, not glaring
  mint: "\x1b[38;5;108m",
  mintBright: "\x1b[38;5;155m",
  peach: "\x1b[38;5;223m",
  lavender: "\x1b[38;5;183m",
  lavenderBright: "\x1b[38;5;219m",
  sky: "\x1b[38;5;110m",
  skyBright: "\x1b[38;5;123m",
  rose: "\x1b[38;5;168m",
  roseBright: "\x1b[38;5;211m",
  gold: "\x1b[38;5;222m",
  goldBright: "\x1b[38;5;229m",
  green: "\x1b[38;5;108m",
  greenBright: "\x1b[38;5;155m",
  red: "\x1b[38;5;168m",
  redBright: "\x1b[38;5;204m",
  white: "\x1b[38;5;252m",
} as const;

// Severity -> { icon, color, label }
const SEVERITY: Record<number, { icon: string; color: string }> = {
  60: { icon: "✖", color: C.redBright },
  50: { icon: "✖", color: C.red },
  40: { icon: "▲", color: C.gold },
  30: { icon: "✓", color: C.mintBright },
  20: { icon: "●", color: C.sky },
  10: { icon: "›", color: C.gray },
};

// Module -> color (fallback: white)
const MODULE_COLOR: Record<string, string> = {
  SYS: C.gray,
  BOT: C.mintBright,
  COMMAND: C.greenBright,
  EVENT: C.lavenderBright,
  CONN: C.skyBright,
  NOTIFY: C.goldBright,
  DATABASE: C.mint,
  API: C.sky,
  AUTH: C.roseBright,
  SESSION: C.rose,
  STEALTH: C.gray,
  SERVER: C.sky,
  UPDATE: C.mint,
};

// Visible length of a string with ANSI codes stripped.
function visibleLen(text: string): number {
  // eslint-disable-next-line no-control-regex -- ANSI escape sequences are intentionally matched.
  return text.replace(/\x1b\[[0-9;]*m/g, "").length;
}

// Pad visible text to `width` cells without breaking ANSI sequences.
function padVisible(text: string, width: number, padChar = " "): string {
  const v = visibleLen(text);
  if (v >= width) return text;
  return text + padChar.repeat(width - v);
}

function clock12(raw: unknown): string {
  const d = typeof raw === "number" || typeof raw === "string" ? new Date(raw) : new Date();
  if (Number.isNaN(d.getTime())) return "[--:--:-- --]";
  const h = d.getHours();
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `[${pad(h12)}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${ampm}]`;
}

function statusColor(value: unknown): string {
  const text = String(value ?? "");
  if (/^(connected|ready|enabled|active|ok|true|online|success|loaded|passed)$/i.test(text)) return C.mintBright;
  if (/^(disconnected|halted|down|false|offline|error|failed|fail|rejected)$/i.test(text)) return C.redBright;
  if (/^https?:\/\//i.test(text)) return C.skyBright;
  return C.white;
}

function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, (_k, item: unknown) => {
      if (item !== null && typeof item === "object") {
        if (seen.has(item)) return "[Circular]";
        seen.add(item);
      }
      return item;
    }) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Renders one structured log record into the clean console format. */
export function renderLogRecord(record: Record<string, unknown>): string {
  const level = typeof record["level"] === "number" ? (record["level"] as number) : 30;
  const sev = (SEVERITY[level] ?? SEVERITY[30])!;
  const icon = typeof record["icon"] === "string" ? (record["icon"] as string) : sev.icon;
  const iconColor = typeof record["iconColor"] === "string" ? (record["iconColor"] as string) : sev.color;

  const rawModule = typeof record["module"] === "string" ? record["module"] : typeof record["component"] === "string" ? record["component"] : "";
  const module = rawModule.toUpperCase();
  const moduleColor = MODULE_COLOR[module] ?? C.white;

  const msg = typeof record["msg"] === "string" ? record["msg"] : "";
  const msgColor = typeof record["msgColor"] === "string" ? (record["msgColor"] as string) : C.white;
  const time = clock12(record["time"]);

  // Fixed-width module column (10 visible cells)
  const badgeCol = padVisible(`${moduleColor}${module}${C.reset}`, 10);

  let out = `${C.darkGray}${time}${C.reset}  ${iconColor}${icon}${C.reset}  ${badgeCol}`;

  if (msg) {
    out += `  ${msgColor}${msg}${C.reset}`;
  }

  // Context key=value pairs (softly colored)
  const reserved = new Set([
    "level", "time", "msg", "name", "library", "pid", "hostname", "module", "component",
    "err", "service", "environment", "icon", "iconColor", "msgColor",
  ]);
  const context = Object.entries(record).filter(([k]) => !reserved.has(k));
  if (context.length > 0) {
    out += `  ${C.darkGray}·${C.reset} ` + context.map(([k, v]) => {
      const text = typeof v === "string" ? v : safeStringify(v);
      const short = text.length > 80 ? `${text.slice(0, 77)}...` : text;
      return `${C.gray}${k}${C.reset}${C.darkGray}=${statusColor(v)}${short}${C.reset}`;
    }).join(` ${C.darkGray}·${C.reset} `);
  }

  // Error block
  const err = record["err"];
  if (err !== null && typeof err === "object") {
    const errObj = err as Record<string, unknown>;
    const text = typeof errObj["message"] === "string" ? errObj["message"] : safeStringify(errObj);
    out += `  ${C.darkGray}err${C.reset}=${C.redBright}${text}${C.reset}`;
    if (typeof errObj["stack"] === "string") {
      for (const stackLine of errObj["stack"].split("\n")) {
        out += `\n      ${C.dim}${stackLine}${C.reset}`;
      }
    }
  }

  return out;
}

/** Renders a raw log line. JSON lines are parsed; plain text is rendered cleanly (never as raw JSON). */
export function renderLogLine(line: string): string {
  const trimmed = line.trim();
  if (trimmed === "") return "";
  try {
    const record = JSON.parse(trimmed) as Record<string, unknown>;
    if (record && typeof record === "object") return renderLogRecord(record);
  } catch {
    // Not JSON - render as a plain message.
  }
  return `${C.darkGray}${clock12(Date.now())}${C.reset}  ${C.white}${trimmed}${C.reset}`;
}
