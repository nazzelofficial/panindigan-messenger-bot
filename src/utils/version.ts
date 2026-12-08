import { readFileSync } from "node:fs";
import path from "node:path";

let cached: string | undefined;

/**
 * Version of this bot package, read once from the package.json at the app
 * root. Uses the same `process.cwd()` convention the changelog command already
 * relies on, and degrades to "unknown" when the file is unavailable (for
 * example when the process is started outside the project directory).
 */
export function botVersion(): string {
  if (cached !== undefined) return cached;
  try {
    const raw = readFileSync(path.resolve(process.cwd(), "package.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    const version = (parsed as { version?: unknown }).version;
    cached = typeof version === "string" && version.length > 0 ? version : "unknown";
  } catch {
    cached = "unknown";
  }
  return cached;
}
