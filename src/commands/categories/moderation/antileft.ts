import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";
import { antiLeftEnabled, antiLeftStatusCard } from "../../../utils/antileft.js";

/** Group-wide anti-left switch. Toggling is deliberately admin-only so members
 * cannot turn off the protection that is meant to keep them in the group. */
export default createCommand(
  {
    name: "antileft",
    description: "Turn anti-left protection on or off, or check its current status.",
    category: "moderation",
    async run(context: CommandContext): Promise<CommandResult> {
      const requested = context.args.positional[0]?.toLowerCase();

      if (requested === undefined || requested === "status") {
        const settings = await context.services.automation.settings(context.threadId);
        return { text: antiLeftStatusCard(antiLeftEnabled(settings)) };
      }

      if (requested !== "on" && requested !== "off") {
        return {
          text: panel({
            title: "ANTI-LEFT USAGE",
            tone: "warning",
            lines: [
              "!antileft on   keep members in the group",
              "!antileft off  let members leave normally",
              "!antileft status  check the current setting",
            ],
            footer: "Admins only.",
          }),
        };
      }

      const enabled = requested === "on";
      try {
        await context.services.automation.updateSettings(context.threadId, {
          antileft_enabled: enabled,
        });
        await context.services.automation.recordRun(context.threadId, "antileft", { enabled });
      } catch {
        return {
          text: panel({
            title: "SETTING NOT SAVED",
            tone: "danger",
            lines: ["Anti-left was not changed because the database is unavailable."],
            footer: "Try again in a moment.",
          }),
        };
      }

      return {
        text: panel({
          title: `ANTI-LEFT ${enabled ? "ON" : "OFF"}`,
          tone: enabled ? "success" : "warning",
          lines: [
            enabled
              ? "Members who leave are added back automatically."
              : "Members can leave the group normally.",
          ],
          footer: enabled ? "!antileft off to allow leaving" : "!antileft on to protect membership",
        }),
      };
    },
  },
  {
    aliases: ["antileave", "noleft"],
    usage: ["!antileft <on|off|status>", "!antileft status"],
    examples: ["!antileft on", "!antileft off", "!antileft status"],
    permission: "admin",
    cooldownMs: 2000,
  },
);
