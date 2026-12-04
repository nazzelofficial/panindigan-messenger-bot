import { describe, expect, it } from "vitest";
import { renderLogLine } from "../../src/logging/colorized-destination.js";

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

describe("colorized console logs", () => {
  it("renders a JSON log line as a clean colored non-JSON line", () => {
    const line = JSON.stringify({
      level: 30,
      time: "2026-11-24T12:11:41.000Z",
      library: "panindigan-messenger-bot",
      module: "dispatcher",
      msg: "Command executed",
      command: "help",
    });
    const out = renderLogLine(line);
    const plain = stripAnsi(out);
    expect(out).not.toContain("{");
    expect(out).not.toContain('"level"');
    expect(plain).toContain("Command executed");
    expect(plain).toContain("DISPATCHER");
    // info level -> "✓" icon
    expect(plain).toContain("✓");
    // 12-hour clock with AM/PM
    expect(plain).toMatch(/\[\d{2}:\d{2}:\d{2} (AM|PM)\]/);
    // context key=value
    expect(plain).toContain("command=help");
    // ANSI colors present in raw output
    expect(out).toContain("\x1b[");
    // no raw JSON level/label tokens
    expect(plain).not.toContain("INFO");
  });

  it("uses the right icon for warn/error and renders stack traces", () => {
    const warn = renderLogLine(JSON.stringify({ level: 40, time: Date.now(), msg: "Slow down", delayMs: 2000 }));
    const plain = stripAnsi(warn);
    expect(plain).toContain("▲");
    expect(plain).toContain("Slow down");
    expect(plain).toContain("delayMs=2000");

    const err = renderLogLine(JSON.stringify({
      level: 50, time: Date.now(), msg: "Failed",
      err: { message: "boom", stack: "Error: boom\n  at x" },
    }));
    const errPlain = stripAnsi(err);
    expect(errPlain).toContain("✖");
    expect(errPlain).toContain("Failed");
    expect(errPlain).toContain("err=boom");
    expect(errPlain).toContain("  at x");
  });

  it("redaction censor is preserved in the rendered line", () => {
    const line = JSON.stringify({ level: 30, time: Date.now(), msg: "cfg", cookie: "[REDACTED]" });
    expect(renderLogLine(line)).toContain("[REDACTED]");
  });
});
