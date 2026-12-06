// Scanning a bag and adding it from the display: reading a size-limited body, checking
// the new bean's fields, and signing the shop photo a scan found so that adding the bag
// can fetch that photo and nothing else. Pure functions without Worker imports, so they
// run under plain Node in the tests; the HTTP side lives in workers/display-api.ts.

// no runtime imports: the tests load this file in Node as it is

/** Longest brand and name the bean table takes, as in scan.ts. */
const MAX_FIELD_LENGTH = 100;

/** A bag photo to scan: base64 makes it a third larger, and the API takes 5 MB per image. */
export const MAX_SCAN_BYTES = 3_750_000;

/** A new bean: its two fields and the scanned photo, which images.server.ts caps at 8 MB. */
export const MAX_ADD_BYTES = 8 * 1024 * 1024 + 64 * 1024;

/** The body's bytes, or null once it grows past the limit, with or without Content-Length. */
export async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length") ?? "0") > limit) return null;
  if (!request.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(new ArrayBuffer(size));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The media type without parameters, lower case: "image/jpeg" from "image/JPEG; q=1". */
export function mediaType(header: string | null): string {
  return (header ?? "").split(";")[0].trim().toLowerCase();
}

const encoder = new TextEncoder();

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Signs a shop photo address a scan found, keyed by the display token. Adding the bag
 * then fetches the photo only with a matching signature, so the token can't make the
 * Worker fetch an address of its own choosing.
 */
export function signShopImage(url: string, secret: string): Promise<string> {
  return hmacHex(secret, `shop-image:${url}`);
}

export async function shopImageSigned(url: string, signature: string, secret: string): Promise<boolean> {
  if (!url || !signature) return false;
  const expected = await signShopImage(url, secret);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

export interface NewBean {
  brand: string;
  name: string;
  /** The shop photo a scan found and signed, "" without one */
  shopImageUrl: string;
  shopImageSignature: string;
  /** The scanned photo, saved when the shop's isn't used or can't be fetched */
  photo: File | null;
}

function field(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

/** The new bean the display sends as a form, or the error to answer with. */
export function parseNewBean(form: FormData): { ok: true; bean: NewBean } | { ok: false; error: string } {
  const brand = field(form, "brand").trim();
  const name = field(form, "name").trim();
  if (!brand || !name) return { ok: false, error: "Brand and name are required." };
  if (brand.length > MAX_FIELD_LENGTH || name.length > MAX_FIELD_LENGTH) {
    return { ok: false, error: `Brand and name take at most ${MAX_FIELD_LENGTH} characters.` };
  }
  const photo = form.get("photo");
  return {
    ok: true,
    bean: {
      brand,
      name,
      shopImageUrl: field(form, "shopImageUrl").trim(),
      shopImageSignature: field(form, "shopImageSignature").trim(),
      photo: photo instanceof File && photo.size > 0 ? photo : null,
    },
  };
}
