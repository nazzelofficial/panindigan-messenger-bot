import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel, listItem } from "../../../utils/response.js";
import { contentGuardEnabled, contentGuardStatusCard } from "../../../utils/content-guard.js";
import { resolveGroupTarget } from "../../../utils/group-command-target.js";

export default createCommand(
  {
    name: "contentguardstatus",
    description: "Check whether content guard is on in a group.",
    category: "moderation",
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

      const settings = await context.services.automation.settings(group.threadId);
      const card = contentGuardStatusCard(contentGuardEnabled(settings));
      return { text: `${card}\nGroup: ${group.name ?? group.threadId} (${group.threadId})` };
    },
  },
  {
    aliases: ["antibastosstatus"],
    usage: ["!contentguardstatus [group name|thread ID]"],
    examples: ["!contentguardstatus", "!contentguardstatus My Group"],
    permission: "public",
    cooldownMs: 1000,
  },
);
