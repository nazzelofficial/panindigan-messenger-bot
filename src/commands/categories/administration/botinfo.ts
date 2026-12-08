import { VERSION as LIBRARY_VERSION } from "panindigan-automate";
import { createCommand, type CommandContext, type CommandResult } from "../../types.js";
import { panel } from "../../../utils/response.js";
import { botVersion } from "../../../utils/version.js";
import { formatDuration } from "../../../utils/time.js";

export default createCommand(
  {
    name: "botinfo",
    description: "Show bot identity, runtime and the library it runs on.",
    category: "administration",
    async run(context: CommandContext): Promise<CommandResult> {
      const me = await context.messenger.getMe();
      const prefix = context.config.identity.commandPrefix;
      const rows: Array<readonly [string, string]> = [
        ["Display name", context.config.identity.botName],
        ["Logged in as", me?.name ?? context.messenger.currentUserId],
        ["Publisher", context.config.identity.publisher.name],
        ["Library", `panindigan-automate ${LIBRARY_VERSION}`],
        ["Bot", `panindigan-messenger-bot ${botVersion()}`],
        ["Runtime", `Node ${process.version}`],
        ["Locale", context.config.application.language],
        ["Timezone", context.config.application.timezone],
        ["Environment", context.config.application.environment],
        ["Uptime", formatDuration(process.uptime() * 1000)],
      ];
      return {
        text: panel({
          title: context.config.application.name,
          tone: "info",
          subtitle: "Identity, runtime and the automation library in use",
          rows,
          footer: `Type ${prefix}help for the command list.`,
        }),
      };
    },
  },
  {
    aliases: ["about"],
    usage: ["!botinfo"],
    examples: ["!botinfo"],
    permission: "public",
    cooldownMs: 1000,
    maintenanceSafe: true,
  },
);
