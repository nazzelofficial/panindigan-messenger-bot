import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel, listItem } from "../../../utils/response.js";
import { resolveGroupTarget } from "../../../utils/group-command-target.js";

export default createCommand(
  {
    name: "enablegroupcommands",
    description: "Re-enable bot commands in a specific group chat.",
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

      try {
        await context.services.automation.setCommandsEnabled(group.threadId, true);
      } catch {
        return { text: panel({ title: "SETTING NOT SAVED", tone: "danger", lines: ["Commands were not enabled because the database is unavailable."] }) };
      }

      return {
        text: panel({
          title: "GROUP COMMANDS ENABLED",
          tone: "success",
          subtitle: group.name ?? group.threadId,
          rows: [
            ["Group", group.name ?? "Unknown"],
            ["Thread ID", group.threadId],
            ["Commands", "ON"],
          ],
          footer: "Commands will run in this group again.",
        }),
      };
    },
  },
  {
    aliases: ["groupcmdon"],
    usage: ["!enablegroupcommands [group name|thread ID]"],
    examples: ["!enablegroupcommands", "!enablegroupcommands 123456789012345", "!enablegroupcommands My Group"],
    permission: "owner",
    maintenanceSafe: true,
    cooldownMs: 1500,
  },
);
