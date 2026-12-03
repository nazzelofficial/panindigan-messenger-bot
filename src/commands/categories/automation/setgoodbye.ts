import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";

/** Keeps the author's line breaks; the parser's positional tokens do not. */
function messageFromRaw(raw: string): string {
  const command = raw.split(/\s+/)[0] ?? "";
  return raw.slice(command.length).trim();
}

export default createCommand(
  {
    name: "setgoodbye",
    description: "Set, replace, or clear the farewell message for this group.",
    category: "automation",
    async run(context: CommandContext): Promise<CommandResult> {
      const message = messageFromRaw(context.args.raw);
      const clearing = /^(reset|default|clear)$/i.test(message);
      if (!message) {
        return {
          text: panel({
            title: "FAREWELL SETUP",
            tone: "warning",
            lines: ["Usage: !setgoodbye <message>", "Use !setgoodbye reset for the default note."],
          }),
        };
      }

      await context.services.automation.updateSettings(context.threadId, {
        goodbye_message: clearing ? "" : message,
      });
      await context.services.automation.recordRun(context.threadId, "setgoodbye", {
        cleared: clearing,
        length: message.length,
      });

      if (clearing) {
        return {
          text: panel({
            title: "FAREWELL RESET",
            tone: "success",
            lines: ["Departing members will now get the default note."],
            footer: "!goodbye to preview it",
          }),
        };
      }

      const preview = message.replace(/\r\n/g, "\n").split("\n").slice(0, 6);
      return {
        text: panel({
          title: "FAREWELL SAVED",
          tone: "success",
          lines: preview,
          footer: "!goodbye to preview · !setgoodbye reset to clear",
        }),
      };
    },
  },
  {
    aliases: [],
    usage: ["!setgoodbye <message>", "!setgoodbye reset"],
    examples: ["!setgoodbye Thanks for being here — you will be missed.", "!setgoodbye reset"],
    permission: "admin",
    cooldownMs: 2000,
  },
);
