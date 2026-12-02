// Pure parts of scanning a bag: the answer format the model reports in, checking that
// answer, and finding a shop's product photo in its page. No Cloudflare or SDK imports,
// so `npm test` runs them in Node. The request itself is in scan.server.ts.

/** What a scan suggests for a new bean. Empty strings where nothing was found. */
export interface ScanResult {
  brand: string;
  name: string;
  /** The roaster's page for this coffee, https */
  productUrl: string;
  /** The page's product photo, https, "" when the page has none */
  shopImageUrl: string;
}

/** Longest brand and name the bean table takes. */
export const MAX_FIELD_LENGTH = 100;

export const REPORT_TOOL_NAME = "report_bean";

/**
 * The tool the model answers with. Strict, so its input always has these fields; an
 * empty string stands for "not readable" or "not found".
 */
export const REPORT_TOOL = {
  name: REPORT_TOOL_NAME,
  description:
    "Report the coffee read from the bag and the roaster's page for it. Call exactly once, " +
    "after reading the label and searching. Use an empty string for anything you could not " +
    "read or find with confidence.",
  strict: true,
  input_schema: {
    type: "object" as const,
    properties: {
      brand: {
        type: "string",
        description: "The roaster as printed on the bag, e.g. \"Röstwerk\". Empty if unreadable.",
      },
      name: {
        type: "string",
        description:
          "The coffee's name as the roaster calls it: a blend name, or origin with region, farm " +
          "or process, e.g. \"Ethiopia Guji Natural\". Leave out weight, roast level and tasting " +
          "notes. Empty if unreadable.",
      },
      product_url: {
        type: "string",
        description:
          "The https address of this coffee's page in the roaster's own shop, copied from a " +
          "search result. Empty if no result clearly matches this coffee.",
      },
    },
    required: ["brand", "name", "product_url"],
    additionalProperties: false,
  },
};

export const SCAN_SYSTEM_PROMPT = `You help add a bag of coffee beans to a personal coffee journal.

You get a photo of the bag. Read the roaster (brand) and the coffee's name from the label. Labels often use stylised lettering; read carefully and keep accents and umlauts as printed. If the photo does not show a coffee bag or the label can't be read, report empty fields.

Then search the web for this coffee on the roaster's own website, so the journal can show the shop's photo of it. Prefer the roaster's own shop over resellers and marketplaces. Only report a page whose search result clearly is this coffee (same roaster, same name); a roaster's home page or a different coffee is not a match. Never write an address yourself: copy it from a search result.

Answer by calling ${REPORT_TOOL_NAME} once.`;

function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  // single spaces, no control characters, within the column's length
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_FIELD_LENGTH);
}

/** An https address on a public host name, normalised, or "" for anything else. */
export function publicHttpsUrl(value: unknown, base?: string): string {
  if (typeof value !== "string" || !value.trim()) return "";
  let url: URL;
  try {
    url = new URL(value.trim(), base);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" || url.username || url.password) return "";
  const host = url.hostname.toLowerCase();
  // host names only: no IP addresses, no single-label or local names
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal")) return "";
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) return "";
  if (url.port && url.port !== "443") return "";
  return url.toString();
}

/** The model's report as a ScanResult without the photo, or null when it isn't one. */
export function parseReport(input: unknown): Omit<ScanResult, "shopImageUrl"> | null {
  if (!input || typeof input !== "object") return null;
  const report = input as Record<string, unknown>;
  return {
    brand: clean(report.brand),
    name: clean(report.name),
    productUrl: publicHttpsUrl(report.product_url),
  };
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&#x2f;/gi, "/")
    .replace(/&#47;/g, "/")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function attribute(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!match) return null;
  return decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
}

/**
 * The product photo a shop page announces for link previews: og:image (its secure_url
 * first), then twitter:image, then link rel="image_src". Relative addresses resolve
 * against the page. "" when there is none.
 */
export function findProductImage(html: string, pageUrl: string): string {
  const found = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attribute(tag, "property") ?? attribute(tag, "name") ?? "").toLowerCase();
    const content = attribute(tag, "content");
    if (key && content && !found.has(key)) found.set(key, content);
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if ((attribute(tag, "rel") ?? "").toLowerCase() !== "image_src") continue;
    const href = attribute(tag, "href");
    if (href && !found.has("image_src")) found.set("image_src", href);
  }
  for (const key of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src", "image_src"]) {
    const url = publicHttpsUrl(found.get(key), pageUrl);
    if (url) return url;
  }
  return "";
}
