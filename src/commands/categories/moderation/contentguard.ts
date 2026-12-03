import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel, listItem } from "../../../utils/response.js";
import { contentGuardEnabled, contentGuardStatusCard } from "../../../utils/content-guard.js";
import { resolveGroupTarget } from "../../../utils/group-command-target.js";

export default createCommand(
  {
    name: "contentguard",
    description: "Turn text content guard on or off, or check its status for a group.",
    category: "moderation",
    async run(context: CommandContext): Promise<CommandResult> {
      const requested = context.args.positional[0]?.toLowerCase();
      const targetRaw = context.args.positional.slice(1).join(" ");
      const action = requested === "on" || requested === "off" || requested === "status" ? requested : undefined;

      if (!action) {
        return {
          text: panel({
            title: "CONTENT GUARD USAGE",
            tone: "warning",
            lines: [
              "!contentguard on [group name|thread ID]",
              "!contentguard off [group name|thread ID]",
              "!contentguard status [group name|thread ID]",
            ],
            footer: "Checks blocked words in text messages only.",
          }),
        };
      }

      const { group, matches, reason } = await resolveGroupTarget(context, targetRaw);
      if (!group) {
        if (reason === "ambiguous") {
          return {
            text: panel({
              title: "GROUP AMBIGUOUS",
              tone: "warning",
              subtitle: "More than one group matches that name.",
              lines: matches.slice(0, 8).map((m) => listItem("👥", `${m.name ?? "Unnamed"} (${m.threadId})`)),
              footer: "Type the group thread ID to be exact.",
            }),
          };
        }
        return { text: panel({ title: "GROUP NOT FOUND", tone: "danger", lines: ["I could not find that group chat.", "Type the group name or numeric thread ID."] }) };
      }

      if (action === "status") {
        const settings = await context.services.automation.settings(group.threadId);
        const card = contentGuardStatusCard(contentGuardEnabled(settings));
        return { text: `${card}\nGroup: ${group.name ?? group.threadId} (${group.threadId})` };
      }

      const enabled = action === "on";
      try {
        await context.services.automation.updateSettings(group.threadId, { content_guard_enabled: enabled });
        await context.services.automation.recordRun(group.threadId, "contentguard", { enabled, actor: context.senderId });
      } catch {
        return { text: panel({ title: "SETTING NOT SAVED", tone: "danger", lines: ["Content guard was not changed because the database is unavailable."] }) };
      }

      return {
        text: panel({
          title: `CONTENT GUARD ${enabled ? "ON" : "OFF"}`,
          tone: enabled ? "success" : "warning",
          subtitle: group.name ?? group.threadId,
          rows: [
            ["Group", group.name ?? "Unknown"],
            ["Thread ID", group.threadId],
            ["Setting", enabled ? "ON" : "OFF"],
          ],
          lines: [
            enabled ? "Blocked words in text messages will be checked in this group." : "Blocked-word checks are turned off in this group.",
            "This checks blocked words in text messages only.",
          ],
          footer: enabled ? "Manage words with !addfilter / !removefilter" : "!contentguard on to enable it",
        }),
      };
    },
  },
  {
    aliases: ["antibastos"],
    usage: ["!contentguard <on|off|status> [group name|thread ID]"],
    examples: ["!contentguard on", "!contentguard off My Group", "!contentguard status 123456789012345"],
    permission: "admin",
    cooldownMs: 2000,
  },
);
