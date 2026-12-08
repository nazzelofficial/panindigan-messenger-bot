/**
 * Renders membership notices as real PNG cards.
 *
 * Messenger text cannot carry a background or a profile photo, so welcome and
 * goodbye notices are drawn as an actual image: a gradient card showing the
 * member's real Facebook profile photo (fetched from the URL Messenger returns
 * for the account) beside their name. When the photo cannot be fetched the card
 * falls back to a plain monogram — never an invented or photo-like placeholder.
 *
 * A Noto Sans font ships in `assets/fonts` and is registered explicitly so text
 * renders identically on Linux hosts (Render/Docker) that have no system fonts
 * installed.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

const FONT_FAMILY = "Panindigan Sans";
const WIDTH = 1080;
/** Cards grow with their copy between these bounds (Messenger scales images). */
const MIN_HEIGHT = 640;
const MAX_HEIGHT = 960;

/** Left edge of the text column, just past the avatar. */
const TEXT_LEFT = 452;
const TEXT_RIGHT = WIDTH - 72;
const MAX_TEXT_WIDTH = TEXT_RIGHT - TEXT_LEFT;

/** Vertical rhythm of the top-aligned text column. */
const TOP_PADDING = 150;
const EYEBROW_STEP = 46;
const NAME_STEP = 84;
const SUBTITLE_STEP = 44;
const SUBTITLE_GAP = 8;
const META_STEP = 38;
const META_GAP = 10;
const BODY_STEP = 40;
const BODY_GAP = 14;
/** Space kept between the last body line, the footer, and the card edge. */
const FOOTER_GAP = 48;
const FOOTER_BOTTOM = 76;
/** Caps that keep every block inside MAX_HEIGHT without dropping copy. */
const MAX_SUBTITLE_LINES = 4;
const MAX_BODY_LINES = 6;

export type MemberCardKind = "welcome" | "goodbye" | "readded";

export interface MemberCardSpec {
  readonly kind: MemberCardKind;
  /** Short uppercase label above the name, e.g. "WELCOME". */
  readonly eyebrow: string;
  /** The member's real display name. */
  readonly name: string;
  readonly subtitle?: string;
  /** Short supporting lines (the configured welcome/goodbye message). */
  readonly lines?: readonly string[];
  /** Small "Label · Value" facts, e.g. join time and member count. */
  readonly meta?: readonly (readonly [string, string])[];
  readonly footer?: string;
  /** Real Facebook profile photo URL from getUser(); null when unavailable. */
  readonly photoUrl?: string | null;
  readonly isVerified?: boolean;
}

const ACCENT: Record<MemberCardKind, readonly [string, string]> = {
  welcome: ["#4f46e5", "#9333ea"],
  goodbye: ["#1e293b", "#475569"],
  readded: ["#059669", "#34d399"],
};

/** Only what the wrap/truncate helpers need, so they stay easy to test. */
interface TextContext {
  measureText(text: string): { width: number };
}

let fontsReady = false;
let canvasModule: typeof import("@napi-rs/canvas") | undefined;

async function loadCanvasModule(): Promise<typeof import("@napi-rs/canvas")> {
  canvasModule ??= await import("@napi-rs/canvas");
  return canvasModule;
}

/** Resolves `assets/fonts` for both `src/` (dev) and `dist/` (production). */
function fontsDirectory(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "..", "..", "assets", "fonts");
}

async function ensureFonts(): Promise<void> {
  if (fontsReady) return;
  const { GlobalFonts } = await loadCanvasModule();
  const directory = fontsDirectory();
  // Descriptors are required: without them the newest face (Bold) would win
  // for every weight and body text would render bold.
  GlobalFonts.registerFromPath(path.join(directory, "NotoSans-Regular.ttf"), FONT_FAMILY, {
    weight: 400,
  });
  GlobalFonts.registerFromPath(path.join(directory, "NotoSans-Bold.ttf"), FONT_FAMILY, {
    weight: 700,
  });
  fontsReady = true;
}

/** Fetches a real Facebook profile photo; returns undefined when unavailable. */
async function fetchProfilePhoto(url: string): Promise<Buffer | undefined> {
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
        accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        referer: "https://www.facebook.com/",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return undefined;
    const contentType = (response.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    if (contentType !== "" && !contentType.startsWith("image/")) return undefined;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > 8_000_000) return undefined;
    return bytes;
  } catch {
    return undefined;
  }
}

async function loadProfileImage(
  url: string,
  loadImage: (source: Buffer) => Promise<import("@napi-rs/canvas").Image>,
): Promise<import("@napi-rs/canvas").Image | undefined> {
  const bytes = await fetchProfilePhoto(url);
  if (!bytes) return undefined;
  try {
    return await loadImage(bytes);
  } catch {
    // Not a decodable image (HTML error page, unsupported codec): no photo.
    return undefined;
  }
}

function wrapText(context: TextContext, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (current === "" || context.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current !== "") lines.push(current);
  return lines;
}

function truncate(context: TextContext, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text;
  let shortened = text;
  while (shortened.length > 1 && context.measureText(`${shortened}…`).width > maxWidth) {
    shortened = shortened.slice(0, -1);
  }
  return `${shortened}…`;
}

/** First letter of the name for the monogram fallback (never a fake photo). */
function monogramOf(name: string): string {
  const first = name.trim().charAt(0);
  return first === "" ? "•" : first.toUpperCase();
}

/**
 * Noto Sans ships no color-emoji glyphs, and minimal Linux images install no
 * emoji font, so pictographs would render as tofu boxes. Strip them (and the
 * variation/Joiner selectors that decorate them) while keeping the words.
 * The selectors are matched by alternation, never inside a character class:
 * combining characters in a class match misleadingly on their own.
 */
const PICTOGRAPH =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\uFE0F|\u200D|\u20E3/gu;

function sanitizeText(value: string): string {
  return value.replace(PICTOGRAPH, " ").replace(/\s+/g, " ").trim();
}

export async function renderMemberCard(spec: MemberCardSpec): Promise<Buffer> {
  const { createCanvas, loadImage } = await loadCanvasModule();
  await ensureFonts();

  // Sanitize every free-text field once so emoji never reach the canvas.
  const eyebrow = sanitizeText(spec.eyebrow);
  const name = sanitizeText(spec.name);
  const subtitle = spec.subtitle === undefined ? undefined : sanitizeText(spec.subtitle);
  const footer = spec.footer === undefined ? undefined : sanitizeText(spec.footer);
  const lines =
    spec.lines === undefined
      ? undefined
      : spec.lines.map(sanitizeText).filter((line) => line.length > 0);
  const meta =
    spec.meta === undefined
      ? undefined
      : spec.meta
          .map(([label, value]) => [sanitizeText(label), sanitizeText(value)] as const)
          .filter(([label, value]) => label.length > 0 || value.length > 0);

  // --- Layout pass -------------------------------------------------------
  // Wrap and measure on a scratch context first, so the card grows to fit its
  // copy instead of truncating a sentence mid-line.
  const probe = createCanvas(8, 8).getContext("2d");

  probe.font = `700 62px "${FONT_FAMILY}"`;
  const badgeAllowance = spec.isVerified ? 56 : 0;
  const nameText = truncate(probe, name, MAX_TEXT_WIDTH - badgeAllowance);

  probe.font = `400 34px "${FONT_FAMILY}"`;
  const subtitleLines =
    subtitle === undefined || subtitle === ""
      ? []
      : wrapText(probe, subtitle, MAX_TEXT_WIDTH).slice(0, MAX_SUBTITLE_LINES);

  probe.font = `400 28px "${FONT_FAMILY}"`;
  const metaRows = (meta ?? []).slice(0, 3);

  probe.font = `400 30px "${FONT_FAMILY}"`;
  const bodyLines: string[] = [];
  for (const raw of lines ?? []) {
    for (const line of wrapText(probe, raw, MAX_TEXT_WIDTH)) {
      if (bodyLines.length >= MAX_BODY_LINES) break;
      bodyLines.push(line);
    }
    if (bodyLines.length >= MAX_BODY_LINES) break;
  }

  let contentEnd = TOP_PADDING + EYEBROW_STEP + NAME_STEP;
  if (subtitleLines.length > 0) contentEnd += subtitleLines.length * SUBTITLE_STEP + SUBTITLE_GAP;
  if (metaRows.length > 0) contentEnd += metaRows.length * META_STEP + META_GAP;
  if (bodyLines.length > 0) contentEnd += BODY_GAP;
  contentEnd += bodyLines.length * BODY_STEP;

  const height = Math.min(
    MAX_HEIGHT,
    Math.max(MIN_HEIGHT, contentEnd + FOOTER_GAP + FOOTER_BOTTOM),
  );
  const footerY = height - FOOTER_BOTTOM;

  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext("2d");

  const [from, to] = ACCENT[spec.kind] ?? ACCENT.goodbye;
  const background = ctx.createLinearGradient(0, 0, WIDTH, height);
  background.addColorStop(0, from);
  background.addColorStop(1, to);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, WIDTH, height);

  // Soft diagonal sheen so the flat gradient reads as a designed card.
  ctx.save();
  ctx.globalAlpha = 0.07;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(WIDTH * 0.5, 0);
  ctx.lineTo(WIDTH, 0);
  ctx.lineTo(WIDTH, height);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Avatar: the member's real profile photo, clipped to a circle.
  const centerX = 250;
  const centerY = height / 2;
  const radius = 140;
  const photo = spec.photoUrl ? await loadProfileImage(spec.photoUrl, loadImage) : undefined;

  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (photo) {
    const scale = Math.max((radius * 2) / photo.width, (radius * 2) / photo.height);
    const drawWidth = photo.width * scale;
    const drawHeight = photo.height * scale;
    ctx.drawImage(photo, centerX - drawWidth / 2, centerY - drawHeight / 2, drawWidth, drawHeight);
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.20)";
    ctx.fillRect(centerX - radius, centerY - radius, radius * 2, radius * 2);
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 132px "${FONT_FAMILY}"`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(monogramOf(name), centerX, centerY + 4);
  }
  ctx.restore();

  ctx.lineWidth = 8;
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Text column — drawn exactly as measured in the layout pass above.
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  let y = TOP_PADDING;

  ctx.letterSpacing = "5px";
  ctx.font = `700 28px "${FONT_FAMILY}"`;
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.fillText(eyebrow.toUpperCase(), TEXT_LEFT, y);
  ctx.letterSpacing = "0px";
  y += EYEBROW_STEP;

  ctx.font = `700 62px "${FONT_FAMILY}"`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(nameText, TEXT_LEFT, y);
  if (spec.isVerified) {
    const badgeX = TEXT_LEFT + ctx.measureText(nameText).width + 24;
    const badgeY = y + 34;
    ctx.save();
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 20, 0, Math.PI * 2);
    ctx.fillStyle = "#22c55e";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#ffffff";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(badgeX - 9, badgeY);
    ctx.lineTo(badgeX - 2, badgeY + 7);
    ctx.lineTo(badgeX + 10, badgeY - 8);
    ctx.stroke();
    ctx.restore();
  }
  y += NAME_STEP;

  if (subtitleLines.length > 0) {
    ctx.font = `400 34px "${FONT_FAMILY}"`;
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    for (const line of subtitleLines) {
      ctx.fillText(line, TEXT_LEFT, y);
      y += SUBTITLE_STEP;
    }
    y += SUBTITLE_GAP;
  }

  if (metaRows.length > 0) {
    ctx.font = `400 28px "${FONT_FAMILY}"`;
    ctx.fillStyle = "rgba(255,255,255,0.72)";
    for (const [label, value] of metaRows) {
      ctx.fillText(`${label}  ·  ${value}`, TEXT_LEFT, y);
      y += META_STEP;
    }
    y += META_GAP;
  }

  if (bodyLines.length > 0) {
    ctx.font = `400 30px "${FONT_FAMILY}"`;
    ctx.fillStyle = "rgba(255,255,255,0.90)";
    y += BODY_GAP;
    for (const line of bodyLines) {
      ctx.fillText(line, TEXT_LEFT, y);
      y += BODY_STEP;
    }
  }

  if (footer) {
    ctx.font = `400 26px "${FONT_FAMILY}"`;
    ctx.fillStyle = "rgba(255,255,255,0.62)";
    ctx.fillText(footer, TEXT_LEFT, footerY);
  }

  return Buffer.from(canvas.toBuffer("image/png"));
}
