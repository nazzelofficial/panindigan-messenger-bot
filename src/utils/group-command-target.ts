import type { CommandContext } from "../commands/types.js";
import type { RegisteredGroup } from "../messenger/group-registry.js";

export interface TargetResult {
  readonly group?: RegisteredGroup;
  readonly matches: readonly (RegisteredGroup | { threadId: string; name: string | null })[];
  readonly reason: string;
}

function toGroup(t: { id: string; name: string | null; isGroup: boolean; canReply: boolean; participantIds: readonly string[]; adminIDs: readonly string[] }): RegisteredGroup {
  return {
    threadId: t.id,
    name: t.name,
    isGroup: t.isGroup,
    canReply: t.canReply,
    participantCount: t.participantIds.length,
    adminIds: t.adminIDs,
    lastSeenAt: Date.now(),
  };
}

/** Resolve a typed group name or numeric thread ID to a known group. */
export async function resolveGroupTarget(context: CommandContext, raw: string): Promise<TargetResult> {
  const needle = raw.trim();
  const registry = context.messenger.groups;
  if (!needle) {
    const group = registry.get(context.threadId);
    return { group, matches: group ? [group] : [], reason: "current" };
  }
  if (/^\d+$/.test(needle)) {
    const group = registry.get(needle);
    if (group) return { group, matches: [group], reason: "id" };
    try {
      const thread = await context.messenger.getThread(needle);
      if (thread && thread.isGroup) {
        const g = toGroup(thread);
        return { group: g, matches: [g], reason: "id" };
      }
    } catch { /* fall through */ }
    return { matches: [], reason: "none" };
  }
  const local = registry.resolve(needle);
  if (local.group) return { group: local.group, matches: local.matches, reason: "name" };
  if (local.matches.length > 1) return { matches: local.matches, reason: "ambiguous" };
  try {
    const results = await context.messenger.searchThreads(needle);
    const groupThreads = results.filter((t) => t.isGroup);
    const exact = groupThreads.filter((t) => t.name?.trim().toLowerCase() === needle.toLowerCase());
    const matches = (exact.length > 0 ? exact : groupThreads).map(toGroup);
    if (matches.length === 1) return { group: matches[0], matches, reason: "search" };
    return { matches, reason: matches.length > 1 ? "ambiguous" : "none" };
  } catch {
    return { matches: [], reason: "lookup-failed" };
  }
}
