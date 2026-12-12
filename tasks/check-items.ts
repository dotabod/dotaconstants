import { readFileSync } from "node:fs";
import { validateItems } from "./items.ts";

const usage = "Usage: npm run check:items -- [items.json [item_ids.json]]";

function readJson(path: string): unknown {
  const source = readFileSync(path, "utf8");
  try {
    return JSON.parse(source);
  } catch {
    throw new Error(`${path}: invalid JSON`);
  }
}

function main(args: string[]): number {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return 0;
  }
  if (args.length > 2 || args.some((arg) => !arg || arg.startsWith("-"))) {
    console.error(usage);
    return 2;
  }
  const [itemsPath, idsPath] = args.length
    ? args
    : ["build/items.json", "build/item_ids.json"];
  const items = readJson(itemsPath);
  const ids = idsPath === undefined ? undefined : readJson(idsPath);
  const problems = validateItems(items, ids);
  const files = [itemsPath, idsPath].filter(Boolean).join(", ");
  if (problems.length) {
    console.error(`Item validation failed (${files})`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  console.log(`Item validation passed (${files})`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
