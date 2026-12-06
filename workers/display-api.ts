// Read-and-adjust API for the MaraX espresso machine display.
//
// The display can't do the passphrase login, so these routes skip the cookie gate and
// take a bearer token instead (the DISPLAY_TOKEN secret). Without that secret the API
// doesn't exist: unlike the login gate it fails closed. The token reaches no more than
// the display needs: the open beans with their recipes and photos, the four recipe
// values of an open bean, and adding a bag it scanned.
//
//   GET   /api/display               open beans with their recipes, supports If-None-Match
//   GET   /api/display/images/<key>  a bag photo; ?size=120|240 for a square PNG thumbnail
//   PATCH /api/display/recipes/<id>  {"dose"?, "yield"?, "grind"?, "time"?}
//   POST  /api/display/scan          a bag photo as the body: the scan's brand, name, shop photo
//   POST  /api/display/beans         a form with brand, name, the signed shop photo, the photo

import { and, eq } from "drizzle-orm";

import { endOfShelf, getAppSettings, getDb, shelfOrder } from "../app/db";
import { beans, recipes } from "../app/db/schema";
import {
  MAX_ADD_BYTES,
  MAX_SCAN_BYTES,
  mediaType,
  parseNewBean,
  readBody,
  shopImageSigned,
  signShopImage,
} from "../app/lib/display-add";
import {
  THUMBNAIL_SIZES,
  parseRecipeUpdate,
  parseThumbnailSize,
  toDisplayBean,
  toDisplayRecipe,
} from "../app/lib/display";
import { imageResponse, resolveContentType } from "../app/lib/image-types";
import { uploadImage } from "../app/lib/images.server";
import { ScanError, saveShopImage, scanBag, scanEnabled } from "../app/lib/scan.server";

const PREFIX = "/api/display";
const MAX_BODY_BYTES = 1024;

const encoder = new TextEncoder();

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** Compares digests rather than the strings, so neither length nor content leaks through timing. */
async function tokenMatches(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { ...init, headers });
}

function error(status: number, message: string, headers?: HeadersInit): Response {
  return json({ error: message }, { status, headers });
}

export function isDisplayApiPath(pathname: string): boolean {
  return pathname === PREFIX || pathname.startsWith(`${PREFIX}/`);
}

export async function handleDisplayApi(request: Request, env: Env): Promise<Response> {
  const token = env.DISPLAY_TOKEN;
  if (!token) return new Response("Not found", { status: 404 });

  const auth = request.headers.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  if (!given || !(await tokenMatches(given, token))) {
    return error(401, "Missing or wrong token.", { "www-authenticate": "Bearer" });
  }

  const path = new URL(request.url).pathname.slice(PREFIX.length);
  const method = request.method;

  if (path === "" || path === "/") {
    if (method !== "GET") return error(405, "Use GET.", { allow: "GET" });
    return listBeans(request);
  }

  const image = path.match(/^\/images\/([^/]+)$/);
  if (image) {
    if (method !== "GET") return error(405, "Use GET.", { allow: "GET" });
    let key: string;
    try {
      key = decodeURIComponent(image[1]);
    } catch {
      return error(404, "No such image.");
    }
    const size = parseThumbnailSize(new URL(request.url).searchParams.get("size"));
    if (!size.ok) return error(400, `size must be one of ${THUMBNAIL_SIZES.join(", ")}.`);
    // only photos of open beans, the token doesn't reach the archive
    if (!(await isOpenBeanImage(key))) return error(404, "No such image.");
    if (size.size !== null) return thumbnail(env, request, key, size.size);
    const object = await env.IMAGES.get(key);
    if (!object) return error(404, "No such image.");
    return imageResponse(object, key);
  }

  const recipe = path.match(/^\/recipes\/(\d+)$/);
  if (recipe) {
    if (method !== "PATCH") return error(405, "Use PATCH.", { allow: "PATCH" });
    return updateRecipe(request, Number(recipe[1]));
  }

  if (path === "/scan") {
    if (method !== "POST") return error(405, "Use POST.", { allow: "POST" });
    return scan(request, token);
  }

  if (path === "/beans") {
    if (method !== "POST") return error(405, "Use POST.", { allow: "POST" });
    return addBean(request, token);
  }

  return error(404, "No such route.");
}

async function listBeans(request: Request): Promise<Response> {
  const db = getDb();
  const [openBeans, settings] = await Promise.all([
    db.query.beans.findMany({
      where: eq(beans.isArchived, false),
      orderBy: shelfOrder,
      with: { recipes: { with: { template: { with: { tag: true } } } } },
    }),
    getAppSettings(db),
  ]);
  const offset = settings.grinderOffset ?? 0;
  const body = JSON.stringify({ beans: openBeans.map((b) => toDisplayBean(b, offset)) });

  // The display polls; an unchanged list costs it a 304 instead of the whole JSON.
  const digest = await sha256(body);
  const etag = `"${[...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}"`;
  const headers = { etag, "cache-control": "no-cache" };
  if (etagMatches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, {
    headers: { ...headers, "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * If-None-Match may list several tags, and Cloudflare turns a strong ETag into a weak
 * one (W/"…") when it compresses the response, so compare weakly against each.
 */
function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === etag || tag === "*");
}

/** The body as text, or null once it grows past the limit. */
async function readLimited(request: Request, limit: number): Promise<string | null> {
  const bytes = await readBody(request, limit);
  return bytes && new TextDecoder().decode(bytes);
}

/**
 * A bag photo as a small square PNG for the display, which can't decode WebP or AVIF
 * and has no room for a 2700 px JPEG. Scaled by the Images binding (EXIF orientation
 * applied, cropped to fill the square) and kept in the Workers cache, so each photo is
 * transformed once. The cache sits behind the token and open-bean checks above.
 */
async function thumbnail(env: Env, request: Request, key: string, size: number): Promise<Response> {
  const cacheKey = new Request(
    new URL(`${PREFIX}/images/${encodeURIComponent(key)}?size=${size}`, request.url),
  );
  const cache = await caches.open("display-thumbnails");
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const object = await env.IMAGES.get(key);
  if (!object) return error(404, "No such image.");
  // the same types the original photo is served as, nothing else goes to the transformer
  if (!resolveContentType(object.httpMetadata?.contentType ?? null, key)) {
    await object.body.cancel();
    return new Response("Unsupported media type", { status: 415 });
  }
  let png: Response;
  try {
    const result = await env.IMAGE_TRANSFORM.input(object.body)
      .transform({ width: size, height: size, fit: "cover" })
      .output({ format: "image/png" });
    png = result.response();
  } catch (e) {
    console.error("thumbnail failed", key, e);
    return error(502, "The photo couldn't be scaled.");
  }
  const response = new Response(png.body, {
    headers: {
      "content-type": "image/png",
      // private: the request carries the token, so no shared cache on the way should keep it
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
  await cache.put(cacheKey, response.clone());
  return response;
}

async function isOpenBeanImage(key: string): Promise<boolean> {
  const db = getDb();
  const bean = await db.query.beans.findFirst({
    where: and(eq(beans.imageUrl, `/images/${key}`), eq(beans.isArchived, false)),
    columns: { id: true },
  });
  return bean !== undefined;
}

async function updateRecipe(request: Request, recipeId: number): Promise<Response> {
  const text = await readLimited(request, MAX_BODY_BYTES);
  if (text === null) return error(413, "Body too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return error(400, "Body is not valid JSON.");
  }

  const db = getDb();
  const [recipe, settings] = await Promise.all([
    db.query.recipes.findFirst({
      where: eq(recipes.id, recipeId),
      with: { bean: true, template: { with: { tag: true } } },
    }),
    getAppSettings(db),
  ]);
  // archived beans are out of the display's reach, so they answer like missing ones
  if (!recipe || recipe.bean.isArchived) return error(404, "No such recipe.");

  const offset = settings.grinderOffset ?? 0;
  const parsed = parseRecipeUpdate(body, recipe.template, offset);
  if (!parsed.ok) return error(400, parsed.error);

  await db.update(recipes).set(parsed.update).where(eq(recipes.id, recipeId));
  return json(toDisplayRecipe({ ...recipe, ...parsed.update }, offset));
}

/**
 * Scans a bag photo sent as the raw body (image/jpeg, or another type the scan reads).
 * Answers the scan's result, with the shop photo signed for adding the bag; like /scan
 * a 404 while scanning is off and a 422 with a message when the photo can't be read.
 */
async function scan(request: Request, token: string): Promise<Response> {
  if (!scanEnabled()) return error(404, "Scanning isn't set up.");
  const bytes = await readBody(request, MAX_SCAN_BYTES);
  if (bytes === null) return error(413, "The photo is too large.");
  const type = mediaType(request.headers.get("content-type"));
  try {
    const result = await scanBag(new File([bytes], "scan.jpg", { type }));
    const shopImageSignature = result.shopImageUrl ? await signShopImage(result.shopImageUrl, token) : "";
    return json({ ...result, shopImageSignature });
  } catch (e) {
    if (e instanceof ScanError) return error(422, e.message);
    throw e;
  }
}

/**
 * Adds a scanned bag as an open bean at the end of the shelf, as the Add page does: the
 * shop's photo when the scan found one (only with the signature /scan gave it), else
 * the scanned photo. Answers 201 with the new bean, without recipes yet.
 */
async function addBean(request: Request, token: string): Promise<Response> {
  const type = request.headers.get("content-type") ?? "";
  if (mediaType(type) !== "multipart/form-data") return error(415, "Send a multipart/form-data body.");
  const bytes = await readBody(request, MAX_ADD_BYTES);
  if (bytes === null) return error(413, "Body too large.");
  let form: FormData;
  try {
    form = await new Response(bytes, { headers: { "content-type": type } }).formData();
  } catch {
    return error(400, "Body is not a valid form.");
  }
  const parsed = parseNewBean(form);
  if (!parsed.ok) return error(400, parsed.error);
  const bean = parsed.bean;
  if (bean.shopImageUrl && !(await shopImageSigned(bean.shopImageUrl, bean.shopImageSignature, token))) {
    return error(400, "The shop photo isn't one a scan found.");
  }

  const imageUrl =
    (bean.shopImageUrl ? await saveShopImage(bean.shopImageUrl) : null) ?? (await uploadImage(bean.photo));
  const db = getDb();
  const [added] = await db
    .insert(beans)
    .values({ brand: bean.brand, name: bean.name, imageUrl, position: endOfShelf })
    .returning();
  return json(toDisplayBean({ ...added, recipes: [] }, 0), { status: 201 });
}
