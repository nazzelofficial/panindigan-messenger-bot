import { describe, expect, it } from "vitest";
import {
  welcomeCard,
  farewellCard,
  readdedCard,
  memberLabel,
  uniqueNotice,
} from "../../src/utils/member-messages.js";
import { antiLeftEnabled, antiLeftStatusCard } from "../../src/utils/antileft.js";

describe("member notice cards", () => {
  it("welcomes a member in one clean, Messenger-safe card", () => {
    const out = welcomeCard({
      names: ["Alex"],
      threadName: "Panindigan",
      prefix: "!",
      reference: "join:1:2",
    });
    expect(out).toContain("✅ WELCOME, ALEX");
    expect(out).toContain("Glad you joined Panindigan.");
    expect(out).toContain("!help");
    expect(out).not.toMatch(/[╔═║╠╚╗╝╣╩╦]/); // breaks in Messenger
    expect(out).not.toContain("(1/1)"); // never split into parts
    expect(out).toContain("\u200B\u200Cjoin:1:2"); // defeats exact-text dedupe
  });

  it("shows real join time, member count and list position, but no invented account date", () => {
    const out = welcomeCard({
      names: ["Alex"],
      prefix: "!",
      reference: "join:1:2",
      joinedAt: Date.UTC(2026, 11, 3, 14, 30, 0),
      memberCount: 42,
      listPosition: 42,
      timeZone: "Asia/Manila",
    });
    expect(out).toContain("Joined: December 3, 2026 at 10:30 PM");
    expect(out).toContain("Members: 42 (bot excluded)");
    expect(out).toContain("List position: #42 of 42");
    expect(out).not.toMatch(/Account.created|creation date/i);

    const without = welcomeCard({ names: ["Alex"], prefix: "!", reference: "r" });
    expect(without).not.toContain("Joined:");
    expect(without).not.toContain("Members:");
    expect(without).not.toContain("List position:");
  });

  it("personalises from real profile data and skips unsafe links", () => {
    const out = welcomeCard({
      names: ["Member 1204"],
      profile: {
        firstName: "Alex",
        name: "Alex Santos",
        vanity: "alex.santos",
        isVerified: true,
      },
      prefix: "!",
      reference: "r1",
    });
    expect(out).toContain("WELCOME, ALEX ✓");
    expect(out).toContain("Profile: facebook.com/alex.santos");
    expect(out).not.toContain("Member 1204");

    const unsafe = welcomeCard({
      names: ["Alex"],
      profile: { vanity: "evil link!", profileUrl: "javascript:alert(1)" },
      prefix: "!",
      reference: "r2",
    });
    expect(unsafe).not.toContain("Profile:");
    expect(unsafe).not.toContain("javascript");
  });

  it("uses the admin's custom welcome text instead of canned copy", () => {
    const out = welcomeCard({
      names: ["Sam"],
      custom: "Welcome in!\nLine two stays on its own line.",
      prefix: "!",
      reference: "join:3:4",
    });
    expect(out).toContain("Welcome in!");
    expect(out).toContain("Line two stays on its own line.");
    expect(out).not.toContain("Say hello");
  });

  it("sends a short farewell and a re-add notice", () => {
    const bye = farewellCard({ names: ["Alex"], reference: "leave:1" });
    expect(bye).toContain("GOODBYE, ALEX");
    expect(bye).toContain("You will be missed.");

    const back = readdedCard({ names: ["Alex"], prefix: "!", reference: "readd:1" });
    expect(back).toContain("WELCOME BACK, ALEX");
    expect(back).toContain("added you back");
    expect(back).toContain("!antileft off");
  });

  it("formats numeric ids and invisible references safely", () => {
    expect(memberLabel("61596880191204")).toBe("Member 1204");
    expect(memberLabel("")).toBe("Member");
    expect(memberLabel("A".repeat(40)).length).toBeLessThanOrEqual(18);
    expect(uniqueNotice("text", "ref")).toBe("text\u200B\u200Cref");
  });
});

describe("anti-left state", () => {
  it("reads only a true flag as enabled", () => {
    expect(antiLeftEnabled({ antileft_enabled: true })).toBe(true);
    expect(antiLeftEnabled({ antileft_enabled: false })).toBe(false);
    expect(antiLeftEnabled(undefined)).toBe(false);
  });

  it("renders a clear status card for both states", () => {
    const on = antiLeftStatusCard(true);
    const off = antiLeftStatusCard(false);
    expect(on).toContain("Setting: ON");
    expect(on).toContain("Leaving is reversed");
    expect(off).toContain("Setting: OFF");
    expect(off).toContain("Free to leave");
    expect(on).not.toMatch(/[╔═║╠╚]/);
  });
});
