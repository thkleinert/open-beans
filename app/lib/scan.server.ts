// Scanning a bag: the photo goes to Claude, which reads the label and searches the web
// for the roaster's page; the Worker then reads that page's product photo. Needs the
// ANTHROPIC_API_KEY secret; without it scanning is off.

import Anthropic from "@anthropic-ai/sdk";
import { env } from "cloudflare:workers";
import { Buffer } from "node:buffer";

import { uploadImage } from "./images.server";
import {
  findProductImage,
  parseReport,
  publicHttpsUrl,
  REPORT_TOOL,
  REPORT_TOOL_NAME,
  SCAN_SYSTEM_PROMPT,
  type ScanResult,
} from "./scan";

const MODEL = "claude-opus-5-5";
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // the API's limit per image
const MAX_TURNS = 4; // web search may pause a turn; a few continuations are plenty
const MAX_PAGE_BYTES = 1024 * 1024; // the <head> with the product photo comes early
const MAX_SHOP_IMAGE_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const SHOP_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

export class ScanError extends Error {}

export function scanEnabled(): boolean {
  return Boolean(env.ANTHROPIC_API_KEY);
}

/** Reads a bag photo and finds the roaster's page and photo for it. */
export async function scanBag(photo: File): Promise<ScanResult> {
  if (!env.ANTHROPIC_API_KEY) throw new ScanError("Scanning isn't set up.");
  if (!PHOTO_TYPES.has(photo.type)) throw new ScanError("Use a JPEG, PNG or WebP photo.");
  if (photo.size === 0 || photo.size > MAX_PHOTO_BYTES) throw new ScanError("The photo is too large.");

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 120_000 });
  const data = Buffer.from(await photo.arrayBuffer()).toString("base64");
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: photo.type as "image/jpeg", data },
        },
        { type: "text", text: "Which coffee is this? Read the bag, find the roaster's page, then report." },
      ],
    },
  ];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SCAN_SYSTEM_PROMPT,
        messages,
        tools: [
          { type: "web_search_20260209", name: "web_search", max_uses: 3 },
          REPORT_TOOL,
        ],
        output_config: { effort: "medium" },
        // if a safety classifier declines, the API retries on a model it picks
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
    } catch (error) {
      if (error instanceof Anthropic.RateLimitError) throw new ScanError("Too many scans just now, try again in a minute.");
      if (error instanceof Anthropic.AuthenticationError) throw new ScanError("The Anthropic API key isn't valid.");
      if (error instanceof Anthropic.APIError || error instanceof Anthropic.APIConnectionError) {
        console.error("scan: Anthropic API", error);
        throw new ScanError("Couldn't reach the scanning service, try again.");
      }
      throw error;
    }

    const report = response.content.find(
      (block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use" && block.name === REPORT_TOOL_NAME,
    );
    if (report) {
      const result = parseReport(report.input);
      if (!result) throw new ScanError("The scan came back empty, try another photo.");
      return { ...result, shopImageUrl: result.productUrl ? await productImageOf(result.productUrl) : "" };
    }
    if (response.stop_reason === "refusal") throw new ScanError("This photo couldn't be scanned.");

    messages.push({ role: "assistant", content: response.content });
    // a paused search turn resumes on its own; an answer without the report gets a nudge
    if (response.stop_reason !== "pause_turn") {
      messages.push({ role: "user", content: `Report what you found with ${REPORT_TOOL_NAME}.` });
    }
  }
  throw new ScanError("The scan didn't finish, try again.");
}

async function fetchWithTimeout(url: string, accept: string): Promise<Response | null> {
  try {
    const response = await fetch(url, {
      headers: { Accept: accept, "User-Agent": "OpenBeans/1.0 (personal coffee journal)" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    // redirects may only lead to public https addresses as well
    if (!response.ok || !publicHttpsUrl(response.url || url)) return null;
    return response;
  } catch {
    return null;
  }
}

/** Reads at most `limit` bytes of a body, null when it's longer and must be whole. */
async function readLimited(response: Response, limit: number, whole: boolean): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      if (whole) return null;
      chunks.push(value.subarray(0, value.byteLength - (size - limit)));
      break;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(new ArrayBuffer(Math.min(size, limit)));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The product photo the page announces, "" when it can't be read. */
async function productImageOf(pageUrl: string): Promise<string> {
  const response = await fetchWithTimeout(pageUrl, "text/html");
  if (!response || !(response.headers.get("content-type") ?? "").includes("html")) return "";
  const bytes = await readLimited(response, MAX_PAGE_BYTES, false);
  if (!bytes) return "";
  return findProductImage(new TextDecoder().decode(bytes), response.url || pageUrl);
}

/**
 * Stores the shop's photo in R2 like an uploaded one, so the bean doesn't depend on the
 * shop keeping it. Returns the `/images/<key>` path, null when it can't be fetched.
 */
export async function saveShopImage(value: FormDataEntryValue | null): Promise<string | null> {
  const url = publicHttpsUrl(value);
  if (!url) return null;
  const response = await fetchWithTimeout(url, "image/*");
  if (!response) return null;
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!SHOP_IMAGE_TYPES.has(type)) return null;
  const bytes = await readLimited(response, MAX_SHOP_IMAGE_BYTES, true);
  if (!bytes) return null;
  const extension = type.split("/")[1];
  return uploadImage(new File([bytes], `shop.${extension === "jpeg" ? "jpg" : extension}`, { type }));
}
