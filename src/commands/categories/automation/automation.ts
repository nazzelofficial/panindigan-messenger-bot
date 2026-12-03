import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";
import { antiLeftEnabled } from "../../../utils/antileft.js";
import { formatDateTime } from "../../../utils/time.js";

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
    name: "automation",
    description: "Show this group's automation settings at a glance.",
    category: "automation",
    async run(context: CommandContext): Promise<CommandResult> {
      const [settings, responses, triggers, jobs] = await Promise.all([
        context.services.automation.settings(context.threadId),
        context.services.automation.responses(context.threadId),
        context.services.automation.triggers(context.threadId),
        context.services.scheduler.list(5),
      ]);
      const upcoming = jobs
        .slice(0, 2)
        .map((job) => {
          const due = field(job, "dueAt");
          const when = due instanceof Date ? formatDateTime(due.getTime()) : show(due);
          return `${show(field(job, "kind"))} at ${when}`;
        })
        .join(" · ");

      const rows: Array<readonly [string, string | number]> = [
        ["Welcome", shortText(settings["welcome_message"], "default")],
        ["Goodbye", shortText(settings["goodbye_message"], "default")],
        ["Anti-left", antiLeftEnabled(settings) ? "ON" : "OFF"],
        ["Auto-react", show(settings["auto_react_emoji"], "off")],
        ["Auto-delete", `${show(settings["auto_delete_seconds"], "0")}s`],
        ["Announcements", show(settings["announcement_enabled"], "off")],
        ["Auto responses", responses.length],
        ["Keyword triggers", triggers.length],
      ];

      return {
        text: panel({
          title: "AUTOMATION",
          tone: "info",
          subtitle: context.threadName ?? `Thread ${context.threadId}`,
          rows,
          footer: upcoming ? `Next: ${upcoming}` : "No scheduled jobs",
        }),
      };
    },
  },
  {
    aliases: [],
    usage: ["!automation"],
    examples: ["!automation"],
    permission: "admin",
    cooldownMs: 2000,
  },
);
