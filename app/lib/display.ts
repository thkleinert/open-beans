// Shapes recipes for the MaraX espresso machine display and checks the changes it
// sends back. Pure functions without Worker imports, so they run under plain Node
// in the tests; the HTTP side lives in workers/display-api.ts.

import type { Bean, Recipe, RecipeTemplate, Tag } from "../db/schema";

export interface Limits {
  min: number;
  max: number;
  step: number;
}

export const DISPLAY_FIELDS = ["dose", "yield", "grind", "time"] as const;
export type DisplayField = (typeof DISPLAY_FIELDS)[number];

export interface DisplayRecipe {
  id: number;
  name: string;
  style: string | null;
  /** g of beans */
  dose: number;
  /** g in the cup */
  yield: number;
  /** what to dial the grinder to, with the recalibration offset applied */
  grind: number;
  /** s */
  time: number;
  limits: Record<DisplayField, Limits>;
}

export interface DisplayBean {
  id: number;
  brand: string;
  name: string;
  rating: number;
  /** path of the bag photo on the display API, null without a photo */
  image: string | null;
  recipes: DisplayRecipe[];
}

export type RecipeWithTemplate = Recipe & {
  template: (RecipeTemplate & { tag: Tag | null }) | null;
};

export type BeanWithRecipes = Bean & { recipes: RecipeWithTemplate[] };

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function roundToStep(value: number, step: number) {
  const decimals = (String(step).split(".")[1] || "").length;
  return parseFloat(value.toFixed(decimals));
}

/** The nearest value a slider can produce: its grid starts at min and moves in steps. */
function snapToStep(value: number, min: number, step: number) {
  if (!(step > 0)) return value;
  return roundToStep(min + Math.round((value - min) / step) * step, step);
}

/** A stored text value as a number, or the fallback when it holds no number (e.g. "fine"). */
function parseStored(text: string | null, fallback: number) {
  const value = text ? parseInt(text, 10) : NaN;
  return Number.isFinite(value) ? value : fallback;
}

/**
 * The limits each value may take, in the units the display shows. Defaults and the
 * grinder offset match the recipe sliders in RecipeCard.tsx, so the display and the
 * app always show the same numbers.
 */
export function recipeLimits(
  template: RecipeTemplate | null,
  grinderOffset: number,
): Record<DisplayField, Limits> {
  const t = template;
  return {
    dose: { min: t?.beanMin ?? 0, max: t?.beanMax ?? 30, step: t?.beanStep ?? 0.5 },
    yield: { min: t?.weightMin ?? 20, max: t?.weightMax ?? 200, step: t?.weightStep ?? 1 },
    grind: {
      min: (t?.grinderMin ?? 0) + grinderOffset,
      max: (t?.grinderMax ?? 50) + grinderOffset,
      step: t?.grinderStep ?? 1,
    },
    time: { min: t?.brewMin ?? 0, max: t?.brewMax ?? 600, step: t?.brewStep ?? 5 },
  };
}

export function toDisplayRecipe(recipe: RecipeWithTemplate, grinderOffset: number): DisplayRecipe {
  const t = recipe.template;
  const limits = recipeLimits(t, grinderOffset);
  // the app shows NaN for text it can't read, the display gets the template default
  const grinderRaw = parseStored(recipe.grinderCoarseness, t?.grinderDefault ?? 12);
  const brewRaw = parseStored(recipe.brewTime, t?.brewDefault ?? 30);
  return {
    id: recipe.id,
    name: recipe.name,
    style: t?.tag?.name ?? null,
    dose: clamp(recipe.beanAmount ?? t?.beanDefault ?? 18, limits.dose.min, limits.dose.max),
    yield: clamp(recipe.finalWeight ?? t?.weightDefault ?? 40, limits.yield.min, limits.yield.max),
    grind: clamp(grinderRaw + grinderOffset, limits.grind.min, limits.grind.max),
    time: clamp(brewRaw, limits.time.min, limits.time.max),
    limits,
  };
}

/** Recipes in the order the bean page shows them: by template, then by their own position. */
export function sortRecipes<T extends RecipeWithTemplate>(recipes: T[]): T[] {
  return [...recipes].sort((a, b) => {
    const pa = a.template?.position ?? 99;
    const pb = b.template?.position ?? 99;
    return pa - pb || (a.position ?? 0) - (b.position ?? 0);
  });
}

/** `/images/<key>` as stored on the bean becomes the token-protected display path. */
export function displayImagePath(imageUrl: string | null): string | null {
  if (!imageUrl?.startsWith("/images/")) return null;
  return `/api/display/images/${imageUrl.slice("/images/".length)}`;
}

/**
 * Square thumbnail edges the display may ask for with `?size=`. A fixed set keeps the
 * number of distinct transformations (which Cloudflare counts per month) small.
 */
export const THUMBNAIL_SIZES = [120, 240] as const;

export type ThumbnailSize = { ok: true; size: number | null } | { ok: false };

/** The `size` query parameter: null for the original photo, or one of THUMBNAIL_SIZES. */
export function parseThumbnailSize(param: string | null): ThumbnailSize {
  if (param === null) return { ok: true, size: null };
  const size = Number(param);
  if (!(THUMBNAIL_SIZES as readonly number[]).includes(size) || String(size) !== param) return { ok: false };
  return { ok: true, size };
}

export function toDisplayBean(bean: BeanWithRecipes, grinderOffset: number): DisplayBean {
  return {
    id: bean.id,
    brand: bean.brand,
    name: bean.name,
    rating: bean.rating ?? 0,
    image: displayImagePath(bean.imageUrl),
    recipes: sortRecipes(bean.recipes).map((r) => toDisplayRecipe(r, grinderOffset)),
  };
}

/** Columns to write for a valid change, in the units the database stores. */
export interface RecipeUpdate {
  beanAmount?: number;
  finalWeight?: number;
  grinderCoarseness?: string;
  brewTime?: string;
}

export type ParseResult = { ok: true; update: RecipeUpdate } | { ok: false; error: string };

/**
 * Checks a change sent by the display: a JSON object with one or more of dose, yield,
 * grind and time, each a number within the recipe's limits. Values snap to the nearest
 * slider step, so the display can't store anything the app's sliders couldn't, and the
 * grinder offset is taken back out, so the stored setting stays the offset-independent one.
 */
export function parseRecipeUpdate(
  body: unknown,
  template: RecipeTemplate | null,
  grinderOffset: number,
): ParseResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Expected a JSON object." };
  }
  const entries = Object.entries(body);
  if (entries.length === 0) {
    return { ok: false, error: `Send at least one of ${DISPLAY_FIELDS.join(", ")}.` };
  }
  const limits = recipeLimits(template, grinderOffset);
  const values: Partial<Record<DisplayField, number>> = {};
  for (const [key, value] of entries) {
    if (!(DISPLAY_FIELDS as readonly string[]).includes(key)) {
      return { ok: false, error: `Unknown field ${key}.` };
    }
    const field = key as DisplayField;
    const { min, max, step } = limits[field];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, error: `${field} must be a number.` };
    }
    const snapped = snapToStep(value, min, step);
    if (snapped < min || snapped > max) {
      return { ok: false, error: `${field} must be from ${min} to ${max}.` };
    }
    values[field] = snapped;
  }
  const update: RecipeUpdate = {};
  if (values.dose !== undefined) update.beanAmount = values.dose;
  if (values.yield !== undefined) update.finalWeight = values.yield;
  if (values.grind !== undefined) update.grinderCoarseness = String(values.grind - grinderOffset);
  if (values.time !== undefined) update.brewTime = String(values.time);
  return { ok: true, update };
}
