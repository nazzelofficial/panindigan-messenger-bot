import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";

export default createCommand(
  {
    name: "goodbye",
    description: "Preview the farewell message used when members leave this group.",
    category: "automation",
    async run(context: CommandContext): Promise<CommandResult> {
      const settings = await context.services.automation.settings(context.threadId);
      const value = settings["goodbye_message"];
      const custom = typeof value === "string"
        ? value.replace(/\r\n/g, "\n").split("\n").filter((line) => line.trim().length > 0)
        : [];
      return {
        text: panel({
          title: "FAREWELL MESSAGE",
          tone: "info",
          lines: custom.length > 0
            ? custom
            : ["No custom message set. Departing members get the default note."],
          footer: "!setgoodbye <message> to change it",
        }),
      };
    },
  },
  {
    aliases: [],
    usage: ["!goodbye"],
    examples: ["!goodbye"],
    permission: "admin",
    cooldownMs: 1000,
  },
);
