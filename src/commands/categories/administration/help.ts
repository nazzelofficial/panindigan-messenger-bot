import {
  createCommand,
  type CommandCategory,
  type CommandContext,
  type CommandResult,
} from "../../types.js";
import { panel, listItem } from "../../../utils/response.js";

const CATEGORY_EMOJI: Record<string, string> = {
  administration: "🛡️",
  moderation: "🔨",
  information: "ℹ️",
  utility: "🧰",
  automation: "⚙️",
  entertainment: "🎮",
  economy: "💰",
  leveling: "📈",
  games: "🎲",
  media: "🖼️",
  ai: "🤖",
};

const CATEGORIES: readonly CommandCategory[] = [
  "administration",
  "moderation",
  "information",
  "utility",
  "automation",
  "entertainment",
  "economy",
  "leveling",
  "games",
  "media",
  "ai",
];

export default createCommand(
  {
    name: "help",
    description: "Show the command catalogue or details for one command or category.",
    category: "administration",
    async run(context: CommandContext): Promise<CommandResult> {
      const requested = context.args.positional[0]?.toLowerCase();
      const { CommandRegistry } = await import("../../registry.js");
      const { loadAllCommands } = await import("../../loader.js");
      const registry = new CommandRegistry();
      for (const command of loadAllCommands(context.config)) registry.register(command);
      const prefix = context.config.identity.commandPrefix;

      // A category name always wins over a same-named command (for example
      // "leveling" and "economy"), so `!help leveling` browses the whole
      // category instead of collapsing to a single command's detail card.
      if (requested && CATEGORIES.some((category) => category === requested)) {
        const category = requested as CommandCategory;
        const list = registry.byCategory(category);
        const emoji = CATEGORY_EMOJI[category] ?? "▸";
        return {
          text: panel({
            title: category,
            tone: "info",
            subtitle: `${emoji} ${list.length} commands · ${prefix}help <command> for usage`,
            lines: list.map((command) => `▸ ${command.name} — ${command.description}`),
            footer: `${prefix}help to see every category.`,
          }),
        };
      }

      if (requested) {
        const command = registry.resolve(requested);
        if (command) {
          const detailRows: Array<readonly [string, string | number]> = [];
          detailRows.push(["Usage", command.usage[0] ?? ""]);
          for (const usage of command.usage.slice(1)) detailRows.push(["", usage]);
          if (command.aliases.length) detailRows.push(["Aliases", command.aliases.join(", ")]);
          if (command.examples.length) {
            detailRows.push(["Examples", command.examples.slice(0, 2).join(" · ")]);
          }
          return {
            text: panel({
              title: command.name,
              tone: "info",
              subtitle: command.description,
              rows: detailRows,
              footer: `Cooldown ${command.cooldownMs}ms`,
            }),
          };
        }
        return {
          text: `No command or category named "${requested}". Type ${prefix}help to browse everything.`,
        };
      }

      const body = CATEGORIES.map((category) =>
        listItem(
          CATEGORY_EMOJI[category] ?? "▸",
          `${category} (${registry.byCategory(category).length})`,
        ),
      );
      return {
        text: panel({
          title: "PANINDIGAN COMMANDS",
          tone: "info",
          subtitle: `Prefix: ${prefix}  ·  ${registry.size} commands in ${CATEGORIES.length} categories`,
          lines: body,
          footer: `${prefix}help <category> · ${prefix}help <command>`,
        }),
      };
    },
  },
  {
    aliases: ["h"],
    usage: ["!help [category|command]", "!help economy"],
    examples: ["!help", "!help moderation", "!help daily"],
    permission: "public",
    cooldownMs: 1200,
    maintenanceSafe: false,
  },
);
