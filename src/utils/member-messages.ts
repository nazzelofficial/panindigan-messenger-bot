/**
 * Member-facing notices for join/leave events.
 *
 * These are rendered as ONE short, Messenger-safe card per event so the reply
 * stays adjacent to the activity instead of being split into a wall of text.
 * Every card carries an invisible reference: the library's send idempotency is
 * keyed on thread + exact text with a 24h TTL, so two identical welcomes would
 * otherwise be silently dropped and the bot would look like it ignored them.
 */

import { panel, listItem } from "./response.js";
import { formatDateTime } from "./time.js";

const MAX_NAME = 18;

/** Invisible reference that defeats exact-text dedupe without changing the UI. */
export function uniqueNotice(text: string, reference: string): string {
  return `${text}\u200B\u200C${reference}`;
}

/** Short, readable label for a member when no profile name is available. */
export function memberLabel(input: string): string {
  const clean = input.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  if (!clean) return "Member";
  if (/^\d{5,}$/.test(clean)) return `Member ${clean.slice(-4)}`;
  const characters = [...clean];
  return characters.length > MAX_NAME ? `${characters.slice(0, MAX_NAME - 1).join("")}…` : clean;
}

function customLines(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Only verified fields returned by Messenger's `/chat/user_info/` endpoint. */
export interface WelcomeProfile {
  readonly name?: string | null;
  readonly firstName?: string | null;
  readonly vanity?: string | null;
  readonly profileUrl?: string | null;
  readonly isVerified?: boolean;
}

function profileGreeting(profile: WelcomeProfile | undefined): string | undefined {
  if (!profile) return undefined;
  const first = typeof profile.firstName === "string" ? profile.firstName.trim() : "";
  if (first) return first;
  const full = typeof profile.name === "string" ? profile.name.trim() : "";
  return full || undefined;
}

/** Only a real, safe Facebook profile address — never a fabricated link. */
function profileLink(profile: WelcomeProfile | undefined): string | undefined {
  if (!profile) return undefined;
  const vanity = profile.vanity;
  if (typeof vanity === "string" && /^[A-Za-z0-9._-]{1,60}$/.test(vanity)) {
    return `facebook.com/${vanity}`;
  }
  const url = profile.profileUrl;
  if (typeof url === "string" && /^https?:\/\/(www\.)?facebook\.com\/\S{1,80}$/i.test(url)) {
    return url;
  }
  return undefined;
}

export interface WelcomeCardInput {
  readonly names: readonly string[];
  /** Real profile data from getUser(); used only when Messenger returned it. */
  readonly profile?: WelcomeProfile;
  readonly threadName?: string | null;
  readonly custom?: unknown;
  readonly prefix: string;
  readonly reference: string;
  /** Epoch ms from the Messenger join event; omitted when unavailable. */
  readonly joinedAt?: number | null;
  /** Live group size from getThread(), excluding the bot account. */
  readonly memberCount?: number | null;
  /** Position in Messenger's participant list, excluding the bot. */
  readonly listPosition?: number | null;
  /** IANA timezone for the displayed join time. */
  readonly timeZone?: string;
}

/** Greeting sent when one or more members join. */
export function welcomeCard(input: WelcomeCardInput): string {
  const names = input.names.map(memberLabel);
  const greeting = names.length === 1
    ? profileGreeting(input.profile) ?? names[0]!
    : undefined;
  const displayName = greeting ? memberLabel(greeting) : undefined;
  const verified = names.length === 1 && input.profile?.isVerified === true;
  const title = displayName
    ? `WELCOME, ${displayName.toUpperCase()}${verified ? " ✓" : ""}`
    : "WELCOME, NEW MEMBERS";
  const configured = customLines(input.custom);
  const subtitle = input.threadName
    ? `Glad you joined ${input.threadName}.`
    : "Glad you joined the group.";
  const lines = configured.length > 0
    ? configured
    : [
        listItem("👋", "Say hello so we can get to know you."),
        listItem("📌", "Pinned rules are at the top of the group."),
      ];

  // Only show values that came from Messenger itself — never fill these in with
  // a guess or with the bot's own database timestamps.
  const rows: Array<readonly [string, string]> = [];
  if (typeof input.joinedAt === "number" && Number.isFinite(input.joinedAt)) {
    rows.push(["Joined", formatDateTime(input.joinedAt, input.timeZone)]);
  }
  if (typeof input.memberCount === "number" && input.memberCount > 0) {
    rows.push(["Members", `${input.memberCount} (bot excluded)`]);
  }
  if (
    typeof input.listPosition === "number" &&
    input.listPosition > 0 &&
    typeof input.memberCount === "number" &&
    input.memberCount > 0
  ) {
    rows.push(["List position", `#${input.listPosition} of ${input.memberCount}`]);
  }
  const link = profileLink(input.profile);
  if (link) rows.push(["Profile", link]);

  return uniqueNotice(
    panel({
      title,
      tone: "success",
      subtitle,
      rows: rows.length > 0 ? rows : undefined,
      lines,
      footer: `Type ${input.prefix}help for the command list.`,
    }),
    input.reference,
  );
}

export interface FarewellCardInput {
  readonly names: readonly string[];
  readonly custom?: unknown;
  readonly reference: string;
}

/** Note sent when a member leaves while anti-left is off. */
export function farewellCard(input: FarewellCardInput): string {
  const names = input.names.map(memberLabel);
  const title = names.length === 1
    ? `GOODBYE, ${names[0]!.toUpperCase()}`
    : "GOODBYE TO OUR MEMBERS";
  const configured = customLines(input.custom);
  const lines = configured.length > 0
    ? configured
    : ["Thanks for being here. You will be missed."];
  return uniqueNotice(
    panel({ title, tone: "info", lines }),
    input.reference,
  );
}

export interface ReadCardInput {
  readonly names: readonly string[];
  readonly prefix: string;
  readonly reference: string;
}

/** Note sent after anti-left adds a member back. */
export function readdedCard(input: ReadCardInput): string {
  const names = input.names.map(memberLabel);
  const title = names.length === 1
    ? `WELCOME BACK, ${names[0]!.toUpperCase()}`
    : "WELCOME BACK, MEMBERS";
  return uniqueNotice(
    panel({
      title,
      tone: "success",
      lines: [
        "Membership is protected here, so I added you back.",
        listItem("🔧", `Admins can change this with ${input.prefix}antileft off.`),
      ],
    }),
    input.reference,
  );
}
