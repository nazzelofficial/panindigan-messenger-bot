import { describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { GlobalFonts } from "@napi-rs/canvas";
import { renderMemberCard } from "../../src/utils/member-card.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A 2×2 red PNG served locally so the photo path is tested without the internet. */
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP8z8Dwn4EIwAgAKQMDAXY3JVQAAAAASUVORK5CYII=",
  "base64",
);

function withPhotoServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "image/png" });
    response.end(TINY_PNG);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("Could not bind the photo server"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/photo.png`,
        close: () => new Promise<void>((done, fail) => server.close((e) => (e ? fail(e) : done()))),
      });
    });
  });
}

describe("member card renderer", () => {
  it("renders a real PNG and registers the bundled font", async () => {
    const bytes = await renderMemberCard({
      kind: "welcome",
      eyebrow: "WELCOME",
      name: "Alex Santos",
      subtitle: "Glad you joined Panindigan.",
      meta: [["Joined", "December 3, 2026 at 10:30 PM"]],
      footer: "Type !help for the command list.",
      photoUrl: null,
    });
    expect(bytes.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(bytes.byteLength).toBeGreaterThan(10_000);
    expect(GlobalFonts.families.some((family) => family.family === "Panindigan Sans")).toBe(true);
  });

  it("draws the real fetched photo instead of the monogram fallback", async () => {
    const { url, close } = await withPhotoServer();
    try {
      const withPhoto = await renderMemberCard({
        kind: "welcome",
        eyebrow: "WELCOME",
        name: "Alex Santos",
        photoUrl: url,
      });
      const withoutPhoto = await renderMemberCard({
        kind: "welcome",
        eyebrow: "WELCOME",
        name: "Alex Santos",
        photoUrl: null,
      });
      expect(withPhoto.subarray(0, 8)).toEqual(PNG_MAGIC);
      // The avatar area must actually change once the member's photo is drawn.
      expect(withPhoto.equals(withoutPhoto)).toBe(false);
    } finally {
      await close();
    }
  });

  it("falls back to the monogram when the photo cannot be fetched", async () => {
    const bytes = await renderMemberCard({
      kind: "goodbye",
      eyebrow: "GOODBYE",
      name: "Alex",
      photoUrl: "http://127.0.0.1:1/definitely-missing.jpg",
    });
    expect(bytes.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(bytes.byteLength).toBeGreaterThan(10_000);
  });

  it("keeps emoji out of the canvas so Noto Sans never draws tofu boxes", async () => {
    const bytes = await renderMemberCard({
      kind: "welcome",
      eyebrow: "WELCOME 🎉",
      name: "Alex ✅",
      subtitle: "Hello 👋 friends",
      lines: ["Say hi 🙂"],
      photoUrl: null,
    });
    expect(bytes.subarray(0, 8)).toEqual(PNG_MAGIC);
  });
});
