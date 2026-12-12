import assert from "node:assert/strict";
import test from "node:test";

import { applyItemRecipes, buildItemIds, validateItems } from "../tasks/items.ts";

const basic = { created: false, components: null };
const crafted = (...components: string[]) => ({ created: true, components });

test("imports numbered upgrades without flattening alternative recipes", () => {
  const items = {
    crown: { ...basic },
    point_booster: { ...basic },
    recipe_dagon: { ...basic },
    dagon: { ...basic },
    dagon_2: { ...basic },
    dagon_3: { ...basic },
    dagon_4: { ...basic },
  };
  const scripts = {
    Version: "1",
    item_crown: { ItemRequirements: "" },
    item_recipe_dagon: {
      ItemResult: "item_dagon",
      ItemRequirements: {
        "02": "item_other",
        "01": "item_crown;item_point_booster;item_crown;",
      },
    },
    item_recipe_dagon_2: {
      ItemResult: "item_dagon_2",
      ItemRequirements: {
        "10": "item_other",
        "02": "item_dagon*;item_recipe_dagon",
      },
    },
    item_recipe_dagon_3: {
      ItemResult: "item_dagon_3",
      ItemRequirements: {
        "01": " ; ",
        "03": "item_dagon_2*;item_recipe_dagon;",
      },
    },
    item_recipe_dagon_4: {
      ItemResult: "item_dagon_4",
      ItemRequirements: ["item_dagon_3*;item_recipe_dagon"],
    },
  };
  applyItemRecipes(items, scripts);
  assert.deepEqual(items.dagon, crafted("crown", "point_booster", "crown"));
  assert.deepEqual(items.dagon_2, crafted("dagon", "recipe_dagon"));
  assert.deepEqual(items.dagon_3, crafted("dagon_2", "recipe_dagon"));
  assert.deepEqual(items.dagon_4, crafted("dagon_3", "recipe_dagon"));
  assert.deepEqual(validateItems(items), []);
});

test("ignores only retired unpurchasable placeholders, not active recipes", () => {
  const items = { poor_mans_shield: { ...basic } };
  const retired = {
    IsObsolete: "1",
    ItemPurchasable: "0",
    ItemResult: "item_poor_mans_shield",
    ItemRequirements: "",
  };
  applyItemRecipes(items, { item_recipe_poor_mans_shield: retired });
  assert.deepEqual(items.poor_mans_shield, basic);
  for (const override of [{ IsObsolete: "0" }, { ItemPurchasable: "1" }]) {
    assert.throws(
      () => applyItemRecipes(items, { recipe: { ...retired, ...override } }),
      /ItemRequirements/,
    );
  }
});

test("rejects unusable requirements before marking the result as crafted", () => {
  for (const ItemRequirements of [
    undefined,
    "",
    {},
    { bad: "item_crown" },
    { "01": " ; ; " },
    { "01": "item_crown;item_" },
    { "01": "item_cr*own" },
    { "01": 42 },
  ]) {
    const items = { wand: { ...basic } };
    assert.throws(
      () =>
        applyItemRecipes(items, {
          item_recipe_wand: { ItemResult: "item_wand", ItemRequirements },
        }),
      /item_recipe_wand\.ItemRequirements/,
    );
    assert.deepEqual(items.wand, basic);
  }
});

test("reports the source recipe when its result is absent or unknown", () => {
  for (const ItemResult of [undefined, "item_missing", "item_constructor"]) {
    assert.throws(
      () =>
        applyItemRecipes({}, {
          item_recipe_wand: { ItemResult, ItemRequirements: { "01": "item_gem" } },
        }),
      /item_recipe_wand\.ItemResult/,
    );
  }
});

test("checks ID round trips but permits locked-only IDs and legacy recipes", () => {
  const items = {
    diffusal_blade: { id: 174, ...basic },
    recipe_diffusal_blade: { id: 173, ...basic },
    diffusal_blade_2: {
      id: 196,
      ...crafted("diffusal_blade", "recipe_diffusal_blade"),
    },
    recipe_iron_talon: { id: 238, ...basic },
  };
  const ids = buildItemIds({
    item_diffusal_blade: "174",
    item_recipe_diffusal_blade: 173,
    item_recipe_phase_boots: 49,
    ability_base: 0,
  });
  assert.equal(ids[196], "diffusal_blade_2");
  assert.equal(ids[238], "recipe_iron_talon");
  assert.deepEqual(validateItems(items, ids), []);
  assert.match(
    validateItems(items, { ...ids, 174: "wrong" }).join("\n"),
    /items\.diffusal_blade\.id.*item_ids\[174\]/,
  );
  assert.match(
    validateItems({ bad: { ...basic, id: null } }, ids).join("\n"),
    /items\.bad\.id/,
  );
});

test("accepts matching historical IDs whether present or omitted upstream", () => {
  const expected = { 196: "diffusal_blade_2", 238: "recipe_iron_talon" };
  assert.deepEqual(buildItemIds({}), expected);
  assert.deepEqual(
    buildItemIds({ item_diffusal_blade_2: "196", item_recipe_iron_talon: 238 }),
    expected,
  );
});

test("rejects conflicting source IDs before a locked-only name is lost", () => {
  for (const locked of [
    { item_retired: 7, item_gem: 7 },
    { item_gem: "7", item_retired: 7 },
  ]) {
    assert.throws(
      () => buildItemIds(locked),
      /item_ids\[7\].*(retired.*gem|gem.*retired)/,
    );
  }
});

test("rejects conflicts with either historical ID", () => {
  assert.throws(
    () => buildItemIds({ item_other: 196 }),
    /item_ids\[196\].*diffusal_blade_2.*other/,
  );
  assert.throws(
    () => buildItemIds({ item_other: "238" }),
    /item_ids\[238\].*recipe_iron_talon.*other/,
  );
});

test("reports malformed ID maps without requiring every locked item to be exported", () => {
  const items = { gem: { ...basic, id: 1 } };
  const problems = validateItems(items, { 1: "gem", 7: "gem", bad: null });
  assert.match(problems.join("\n"), /item_ids\[7\].*item_ids\[1\].*gem/);
  assert.match(problems.join("\n"), /item_ids\[bad\].*integer key/);
  assert.match(problems.join("\n"), /item_ids\[bad\].*item name/);
  for (const ids of [{}, null, []]) {
    const errors = validateItems(items, ids);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /item_ids: expected/);
  }
});

test("reports invalid containers, flags and component lists without throwing", () => {
  for (const items of [null, [], {}, "invalid"]) {
    assert.match(validateItems(items).join("\n"), /items: expected/);
  }
  for (const item of [
    null,
    { created: "false", components: null },
    { created: false, components: ["basic"] },
    { created: true },
    { created: true, components: null },
    { created: true, components: "basic" },
    crafted(),
  ]) {
    assert.match(validateItems({ basic, bad: item }).join("\n"), /items\.bad/);
  }
  assert.deepEqual(validateItems({ gem: { created: false } }), [
    "items.gem.components: expected null for created=false",
  ]);
});

test("identifies bad slots even when the recipe contains valid ingredients", () => {
  const problems = validateItems({
    basic,
    wand: {
      created: true,
      components: ["basic", "", "  ", null, 12, " basic", "missing", "toString"],
    },
  });
  assert.equal(problems.length, 7);
  for (let i = 1; i <= 7; i++) {
    assert.ok(problems[i - 1].includes(`items.wand.components[${i}]`));
  }
  assert.match(problems[5], /unknown item "missing"/);
});

test("reports closed cycle paths and permits subrecipes shared across branches", () => {
  const items = {
    top: crafted("left", "right"),
    left: crafted("base", "base"),
    right: crafted("base"),
    base: basic,
  };
  assert.deepEqual(validateItems(items), []);
  const problems = validateItems({
    ...items,
    base: crafted("left"),
    loop: crafted("loop"),
  });
  assert.deepEqual(problems, [
    "recipe cycle: left -> base -> left",
    "recipe cycle: loop -> loop",
  ]);
});
