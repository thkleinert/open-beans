// Run with `npm test` (Node's built-in runner, TypeScript types stripped).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  displayImagePath,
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
        isArchived: false, rating: null,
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

  it("rounds to the step's precision", () => {
    const result = parseRecipeUpdate({ dose: 18.04 }, template, 0);
    assert.deepEqual(result, { ok: true, update: { beanAmount: 18 } });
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
