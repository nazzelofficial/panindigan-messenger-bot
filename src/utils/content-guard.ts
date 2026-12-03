import { panel } from "./response.js";

export function contentGuardEnabled(settings: Record<string, unknown> | undefined): boolean {
  return settings?.["content_guard_enabled"] === true;
}

export function contentGuardStatusCard(enabled: boolean): string {
  return panel({
    title: "CONTENT GUARD STATUS",
    tone: enabled ? "success" : "warning",
    rows: [
      ["Setting", enabled ? "ON" : "OFF"],
      ["Covers", "Blocked words in text messages"],
      ["Not covered", "Images, videos, or stickers"],
    ],
    footer: "!contentguard on · !contentguard off",
  });
}
