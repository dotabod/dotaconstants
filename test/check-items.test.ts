import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { applyItemRecipes } from "../tasks/items.ts";

const command = join(import.meta.dirname, "../tasks/check-items.ts");

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(import.meta.dirname, "item-check-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "build"));
  const write = (file: string, data: unknown) =>
    writeFileSync(join(cwd, file), JSON.stringify(data));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [command, ...args], { cwd, encoding: "utf8" });
  return { cwd, write, run };
}

test("checks both generated files by default and accepts a standalone snapshot", (t) => {
  const { write, run } = fixture(t);
  const items = {
    pers: { id: 69, created: false, components: null },
    ultimate_orb: { id: 24, created: false, components: null },
    sphere: { id: 123, created: false, components: null },
  };
  applyItemRecipes(items, {
    item_recipe_sphere: {
      ItemResult: "item_sphere",
      ItemRequirements: { "01": "item_pers;item_ultimate_orb;" },
    },
  });
  write("build/items.json", items);
  write("build/item_ids.json", { 69: "pers", 24: "ultimate_orb", 123: "sphere" });
  const valid = run();
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /passed/);

  write("build/item_ids.json", { 69: "pers", 24: "ultimate_orb", 123: "other" });
  const mismatch = run();
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /item_ids\[123\].*sphere/);
  assert.equal(run("build/items.json").status, 0);
  write("alternate.json", { 69: "pers", 24: "ultimate_orb", 123: "sphere" });
  assert.equal(run("build/items.json", "alternate.json").status, 0);
});

test("reports all broken references and the cycle in one failed run", (t) => {
  const { write, run } = fixture(t);
  write("broken.json", {
    sphere: { created: true, components: ["pers", "ultimate_orb", ""] },
    pers: { created: true, components: ["sphere"] },
  });
  const result = run("broken.json");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /broken\.json/);
  assert.match(result.stderr, /sphere\.components\[1\].*unknown.*ultimate_orb/);
  assert.match(result.stderr, /sphere\.components\[2\].*non-empty/);
  assert.match(result.stderr, /sphere -> pers -> sphere/);
});

test("rejects an explicitly empty path in either position", (t) => {
  const { write, run } = fixture(t);
  write("valid.json", { gem: { id: 7, created: false, components: null } });
  for (const args of [["valid.json", ""], [""], ["", "ids.json"]]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Usage/);
    assert.equal(result.stdout, "");
  }
});

test("distinguishes input and usage errors from failed validation", (t) => {
  const { cwd, run } = fixture(t);
  writeFileSync(join(cwd, "broken.json"), "{");
  for (const [arg, expected] of [
    ["broken.json", /broken\.json.*invalid JSON/],
    ["missing.json", /missing\.json/],
    ["--unknown", /Usage/],
  ] as const) {
    const result = run(arg);
    assert.equal(result.status, 2);
    assert.match(result.stderr, expected);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  }
});
