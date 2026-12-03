import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";
import { antiLeftEnabled } from "../../../utils/antileft.js";

function field(row: unknown, key: string): unknown {
  if (typeof row !== "object" || row === null) return undefined;
  return (row as Record<string, unknown>)[key];
}

function show(value: unknown, fallback = "—"): string {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return String(value);
  return fallback;
}

function shortText(value: unknown, fallback: string): string {
  const text = show(value, fallback);
  return text.length > 32 ? `${text.slice(0, 31)}…` : text;
}

export default createCommand(
  {
    name: "autoresponder",
    description: "Show the auto-responder settings and stored rules for this group.",
    category: "automation",
    async run(context: CommandContext): Promise<CommandResult> {
      const [settings, responses, triggers] = await Promise.all([
        context.services.automation.settings(context.threadId),
        context.services.automation.responses(context.threadId),
        context.services.automation.triggers(context.threadId),
      ]);
      return {
        text: panel({
          title: "AUTO-RESPONDER",
          tone: "info",
          subtitle: context.threadName ?? `Thread ${context.threadId}`,
          rows: [
            ["Auto responses", responses.length],
            ["Keyword triggers", triggers.length],
            ["Welcome", shortText(field(settings, "welcome_message"), "default")],
            ["Goodbye", shortText(field(settings, "goodbye_message"), "default")],
            ["Anti-left", antiLeftEnabled(settings) ? "ON" : "OFF"],
            ["Auto-react", show(field(settings, "auto_react_emoji"), "off")],
            ["Auto-delete", `${show(field(settings, "auto_delete_seconds"), "0")}s`],
            ["Announcements", show(field(settings, "announcement_enabled"), "off")],
          ],
          footer: "!responses · !triggers · !automation",
        }),
      };
    },
  },
  {
    aliases: [],
    usage: ["!autoresponder"],
    examples: ["!autoresponder"],
    permission: "admin",
    cooldownMs: 1500,
  },
);
