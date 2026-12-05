// Run with `npm test` (Node's built-in runner, TypeScript types stripped).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  displayImagePath,
  parseThumbnailSize,
  parseRecipeUpdate,
  sortRecipes,
  toDisplayBean,
  toDisplayRecipe,
  type RecipeWithTemplate,
} from "../app/lib/display.ts";
import type { RecipeTemplate } from "../app/db/schema.ts";

const template: RecipeTemplate = {
  id: 1,
  name: "Espresso Small",
  tagId: 1,
  position: 0,
  beanMin: 10, beanMax: 25, beanStep: 0.5, beanDefault: 18,
  grinderMin: 0, grinderMax: 25, grinderStep: 1, grinderDefault: 12,
  weightMin: 20, weightMax: 60, weightStep: 0.5, weightDefault: 40,
  brewMin: 20, brewMax: 45, brewStep: 1, brewDefault: 30,
};

function recipe(overrides: Partial<RecipeWithTemplate> = {}): RecipeWithTemplate {
  return {
    id: 7,
    name: "Espresso Small",
    category: null,
    templateId: 1,
    position: 0,
    beanId: 3,
    grinderCoarseness: "12",
    beanAmount: 18,
    brewTime: "28",
    finalWeight: 36,
    template: { ...template, tag: { id: 1, name: "Espresso" } },
    ...overrides,
  };
}

describe("toDisplayRecipe", () => {
  it("turns the stored text values into numbers", () => {
    const r = toDisplayRecipe(recipe(), 0);
    assert.deepEqual(
      { name: r.name, style: r.style, dose: r.dose, yield: r.yield, grind: r.grind, time: r.time },
      { name: "Espresso Small", style: "Espresso", dose: 18, yield: 36, grind: 12, time: 28 },
    );
  });

  it("applies the grinder offset to the setting and its limits", () => {
    const r = toDisplayRecipe(recipe(), -2);
    assert.equal(r.grind, 10);
    assert.deepEqual(r.limits.grind, { min: -2, max: 23, step: 1 });
  });

  it("falls back to the template defaults like the app does", () => {
    const r = toDisplayRecipe(
      recipe({ grinderCoarseness: null, beanAmount: null, brewTime: null, finalWeight: null }),
      0,
    );
    assert.deepEqual([r.dose, r.yield, r.grind, r.time], [18, 40, 12, 30]);
  });

  it("clamps values outside the template range like the sliders do", () => {
    const r = toDisplayRecipe(recipe({ brewTime: "90", beanAmount: 5 }), 0);
    assert.equal(r.time, 45);
    assert.equal(r.dose, 10);
  });

  it("uses the template default for stored text that isn't a number", () => {
    const r = toDisplayRecipe(recipe({ grinderCoarseness: "fine", brewTime: "" }), 0);
    assert.equal(r.grind, 12);
    assert.equal(r.time, 30);
  });

  it("works without a template", () => {
    const r = toDisplayRecipe(recipe({ template: null, templateId: null }), 0);
    assert.equal(r.style, null);
    assert.equal(r.grind, 12);
  });
});

describe("sortRecipes", () => {
  it("orders by template position, then by recipe position", () => {
    const later = { ...template, id: 2, position: 1, tag: null };
    const sorted = sortRecipes([
      recipe({ id: 1, template: later, position: 0 }),
      recipe({ id: 2, position: 1 }),
      recipe({ id: 3, position: 0 }),
      recipe({ id: 4, template: null, position: 0 }),
    ]);
    assert.deepEqual(sorted.map((r) => r.id), [3, 2, 1, 4]);
  });
});

describe("toDisplayBean", () => {
  it("lists the recipes in order and points the photo at the display API", () => {
    const bean = toDisplayBean(
      {
        id: 3, brand: "Roastery A", name: "Guji", imageUrl: "/images/abc_bag.jpg",
        isArchived: false, rating: null, position: 0,
        recipes: [recipe({ id: 2, position: 1 }), recipe({ id: 1, position: 0 })],
      },
      0,
    );
    assert.equal(bean.image, "/api/display/images/abc_bag.jpg");
    assert.equal(bean.rating, 0);
    assert.deepEqual(bean.recipes.map((r) => r.id), [1, 2]);
  });
});

describe("displayImagePath", () => {
  it("ignores missing and foreign image URLs", () => {
    assert.equal(displayImagePath(null), null);
    assert.equal(displayImagePath("https://example.com/x.jpg"), null);
  });
});

describe("parseRecipeUpdate", () => {
  it("maps display fields to the stored columns", () => {
    assert.deepEqual(parseRecipeUpdate({ dose: 18.5, yield: 40, grind: 13, time: 29 }, template, 0), {
      ok: true,
      update: { beanAmount: 18.5, finalWeight: 40, grinderCoarseness: "13", brewTime: "29" },
    });
  });

  it("takes the grinder offset back out before storing", () => {
    assert.deepEqual(parseRecipeUpdate({ grind: 10 }, template, -2), {
      ok: true,
      update: { grinderCoarseness: "12" },
    });
  });

  it("snaps to the slider steps", () => {
    assert.deepEqual(parseRecipeUpdate({ dose: 18.25 }, template, 0), {
      ok: true,
      update: { beanAmount: 18.5 },
    });
    assert.deepEqual(parseRecipeUpdate({ dose: 18.04, yield: 36.2 }, template, 0), {
      ok: true,
      update: { beanAmount: 18, finalWeight: 36 },
    });
    const coarse = { ...template, brewMin: 20, brewStep: 5, grinderMin: 1, grinderStep: 2 };
    assert.deepEqual(parseRecipeUpdate({ time: 31, grind: 6 }, coarse, 0), {
      ok: true,
      update: { brewTime: "30", grinderCoarseness: "7" },
    });
  });

  it("snaps on the grid shifted by the grinder offset", () => {
    const coarse = { ...template, grinderMin: 1, grinderStep: 2 };
    // displayed grid is 0, 2, 4, … with offset -1; stored grid stays 1, 3, 5, …
    assert.deepEqual(parseRecipeUpdate({ grind: 5 }, coarse, -1), {
      ok: true,
      update: { grinderCoarseness: "7" },
    });
  });

  it("keeps float noise out of fine steps", () => {
    const filter = { ...template, beanMin: 0, beanMax: 20, beanStep: 0.1 };
    assert.deepEqual(parseRecipeUpdate({ dose: 15.3 }, filter, 0), {
      ok: true,
      update: { beanAmount: 15.3 },
    });
  });

  it("checks the limits in display units", () => {
    assert.equal(parseRecipeUpdate({ grind: -2 }, template, -2).ok, true);
    assert.equal(parseRecipeUpdate({ grind: 24 }, template, -2).ok, false);
    assert.equal(parseRecipeUpdate({ time: 46 }, template, 0).ok, false);
  });

  it("rejects anything that isn't a known numeric field", () => {
    for (const body of [null, [], "x", {}, { grind: "13" }, { grind: NaN }, { name: "x" }]) {
      assert.equal(parseRecipeUpdate(body, template, 0).ok, false, JSON.stringify(body));
    }
  });
});

describe("parseThumbnailSize", () => {
  it("is the original photo without a size", () => {
    assert.deepEqual(parseThumbnailSize(null), { ok: true, size: null });
  });

  it("takes the offered sizes", () => {
    assert.deepEqual(parseThumbnailSize("240"), { ok: true, size: 240 });
    assert.deepEqual(parseThumbnailSize("120"), { ok: true, size: 120 });
  });

  it("refuses anything else, so the transformations stay few", () => {
    for (const param of ["", "100", "240.0", "0240", " 240", "1e3", "abc", "-240"]) {
      assert.deepEqual(parseThumbnailSize(param), { ok: false }, param);
    }
  });
});
