import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";

/** Keeps the author's line breaks; the parser's positional tokens do not. */
function messageFromRaw(raw: string): string {
  const command = raw.split(/\s+/)[0] ?? "";
  return raw.slice(command.length).trim();
}

export default createCommand(
  {
    name: "setwelcome",
    description: "Set, replace, or clear the welcome message for this group.",
    category: "automation",
    async run(context: CommandContext): Promise<CommandResult> {
      const message = messageFromRaw(context.args.raw);
      const clearing = /^(reset|default|clear)$/i.test(message);
      if (!message) {
        return {
          text: panel({
            title: "WELCOME SETUP",
            tone: "warning",
            lines: ["Usage: !setwelcome <message>", "Use !setwelcome reset for the default greeting."],
          }),
        };
      }

      await context.services.automation.updateSettings(context.threadId, {
        welcome_message: clearing ? "" : message,
      });
      await context.services.automation.recordRun(context.threadId, "setwelcome", {
        cleared: clearing,
        length: message.length,
      });

      if (clearing) {
        return {
          text: panel({
            title: "WELCOME RESET",
            tone: "success",
            lines: ["New members will now get the default greeting."],
            footer: "!welcome to preview it",
          }),
        };
      }

      const preview = message.replace(/\r\n/g, "\n").split("\n").slice(0, 6);
      return {
        text: panel({
          title: "WELCOME SAVED",
          tone: "success",
          lines: preview,
          footer: "!welcome to preview · !setwelcome reset to clear",
        }),
      };
    },
  },
  {
    aliases: [],
    usage: ["!setwelcome <message>", "!setwelcome reset"],
    examples: ["!setwelcome Welcome in! Say hi and check the pinned rules.", "!setwelcome reset"],
    permission: "admin",
    cooldownMs: 2000,
  },
);
