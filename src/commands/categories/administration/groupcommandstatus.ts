import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel, listItem } from "../../../utils/response.js";
import { resolveGroupTarget } from "../../../utils/group-command-target.js";

export default createCommand(
  {
    name: "groupcommandstatus",
    description: "Check whether bot commands are enabled in a group chat.",
    category: "administration",
    async run(context: CommandContext): Promise<CommandResult> {
      const { group, matches, reason } = await resolveGroupTarget(context, context.args.positional.join(" "));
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

      let enabled = true;
      try {
        enabled = await context.services.automation.commandsEnabled(group.threadId);
      } catch {
        return { text: panel({ title: "STATUS UNAVAILABLE", tone: "danger", lines: ["I could not read this group's command setting right now."] }) };
      }

      return {
        text: panel({
          title: "GROUP COMMAND STATUS",
          tone: enabled ? "success" : "warning",
          subtitle: group.name ?? group.threadId,
          rows: [
            ["Group", group.name ?? "Unknown"],
            ["Thread ID", group.threadId],
            ["Commands", enabled ? "ON" : "OFF"],
          ],
          footer: enabled ? "!disablegroupcommands to turn commands off" : "!enablegroupcommands to turn commands on",
        }),
      };
    },
  },
  {
    aliases: ["groupcmdstatus"],
    usage: ["!groupcommandstatus [group name|thread ID]"],
    examples: ["!groupcommandstatus", "!groupcommandstatus 123456789012345", "!groupcommandstatus My Group"],
    permission: "owner",
    maintenanceSafe: true,
    cooldownMs: 1200,
  },
);
