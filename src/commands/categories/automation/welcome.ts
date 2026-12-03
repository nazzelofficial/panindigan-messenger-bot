import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";

export default createCommand(
  {
    name: "welcome",
    description: "Preview the welcome message used for new members in this group.",
    category: "automation",
    async run(context: CommandContext): Promise<CommandResult> {
      const settings = await context.services.automation.settings(context.threadId);
      const value = settings["welcome_message"];
      const custom = typeof value === "string"
        ? value.replace(/\r\n/g, "\n").split("\n").filter((line) => line.trim().length > 0)
        : [];
      return {
        text: panel({
          title: "WELCOME MESSAGE",
          tone: "info",
          lines: custom.length > 0
            ? custom
            : ["No custom message set. New members get the default greeting."],
          footer: "!setwelcome <message> to change it",
        }),
      };
    },
  },
  {
    aliases: [],
    usage: ["!welcome"],
    examples: ["!welcome"],
    permission: "admin",
    cooldownMs: 1000,
  },
);
