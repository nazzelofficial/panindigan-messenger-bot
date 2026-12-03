import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { antiLeftEnabled, antiLeftStatusCard } from "../../../utils/antileft.js";

/** Member-facing view of the anti-left setting; it never changes anything. */
export default createCommand(
  {
    name: "antileftstatus",
    description: "Check whether anti-left protection is on in this group.",
    category: "moderation",
    async run(context: CommandContext): Promise<CommandResult> {
      const settings = await context.services.automation.settings(context.threadId);
      return { text: antiLeftStatusCard(antiLeftEnabled(settings)) };
    },
  },
  {
    aliases: ["antileftcheck"],
    usage: ["!antileftstatus"],
    examples: ["!antileftstatus"],
    permission: "public",
    cooldownMs: 1000,
  },
);
