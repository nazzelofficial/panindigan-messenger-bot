import { panel } from "./response.js";

/** Reads the anti-left flag from the group_settings row. */
export function antiLeftEnabled(settings: Record<string, unknown> | undefined): boolean {
  return settings?.["antileft_enabled"] === true;
}

/** Shared status card used by the admin command and the member-facing view. */
export function antiLeftStatusCard(enabled: boolean): string {
  return panel({
    title: "ANTI-LEFT STATUS",
    tone: enabled ? "success" : "warning",
    rows: [
      ["Setting", enabled ? "ON" : "OFF"],
      ["Members", enabled ? "Leaving is reversed" : "Free to leave"],
    ],
    footer: "!antileft on · !antileft off",
  });
}
