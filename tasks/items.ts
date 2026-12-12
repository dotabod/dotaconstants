import { parseItemComponents } from "./util.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isItemName(value: unknown): value is string {
  return typeof value === "string" && /^[^\s;*]+$/.test(value);
}

function recipeComponents(recipe: string, requirements: unknown): string[] {
  // The public dataset exposes one recipe. Keep 01 when available, then
  // consider other numbered alternatives (including higher upgrade levels).
  if (isRecord(requirements) || Array.isArray(requirements)) {
    const rank = (key: string) => (key === "01" ? -1 : Number(key));
    const slots = Object.entries(requirements)
      .filter(([key]) => /^\d+$/.test(key))
      .sort(([a], [b]) => rank(a) - rank(b));
    for (const [key, value] of slots) {
      if (typeof value !== "string") {
        throw new Error(`${recipe}.ItemRequirements[${key}] must be a string`);
      }
      const parts = parseItemComponents(value);
      if (!parts?.length) continue;
      const index = parts.findIndex((name) => !isItemName(name));
      if (index !== -1) {
        throw new Error(
          `${recipe}.ItemRequirements[${key}] has an invalid component at index ${index}`,
        );
      }
      return parts;
    }
  }
  throw new Error(
    `${recipe}.ItemRequirements needs a non-empty numbered recipe`,
  );
}

type Item = { created: boolean; components: string[] | null };

// The generator includes these items for matches predating patch 7.07.
export const legacyItemIds = {
  diffusal_blade_2: 196,
  recipe_iron_talon: 238,
} as const;

export function buildItemIds(locked: Record<string, number | string>) {
  const ids: Record<string, string> = {};
  for (const [name, id] of Object.entries(legacyItemIds)) {
    ids[id] = name;
  }
  for (const [key, id] of Object.entries(locked)) {
    const name = key.replace(/^item_/, "");
    if (Object.hasOwn(ids, id) && ids[id] !== name) {
      throw new Error(
        `item_ids[${id}] is claimed by both "${ids[id]}" and "${name}"`,
      );
    }
    ids[id] = name;
  }
  return ids;
}

export function applyItemRecipes(
  items: Record<string, Item>,
  scripts: Record<string, unknown>,
): void {
  for (const [key, script] of Object.entries(scripts)) {
    if (!isRecord(script)) continue;
    const { ItemResult, ItemRequirements } = script;
    // Valve leaves an empty placeholder for retired, unpurchasable recipes.
    // Do not mark their results as crafted or discard historical components.
    if (
      script.IsObsolete === "1" &&
      script.ItemPurchasable === "0" &&
      ItemRequirements === ""
    ) continue;
    // Non-recipes may have an empty ItemRequirements placeholder.
    if (!ItemResult && !ItemRequirements) continue;
    if (typeof ItemResult !== "string" || !ItemResult.trim()) {
      throw new Error(`${key}.ItemResult needs an item name`);
    }
    const result = ItemResult.trim().replace(/^item_/, "");
    if (!Object.hasOwn(items, result)) {
      throw new Error(`${key}.ItemResult references unknown item "${result}"`);
    }
    items[result].components = recipeComponents(key, ItemRequirements);
    items[result].created = true;
  }
}

function findCycles(graph: Map<string, string[]>): string[] {
  const problems: string[] = [];
  const finished = new Set<string>();
  const active = new Map<string, number>();
  const stack: { name: string; next: number }[] = [];

  // Only an edge back into the current path is a cycle. Shared ingredients
  // and repeated copies of the same ingredient are both valid.
  function enter(name: string) {
    active.set(name, stack.length);
    stack.push({ name, next: 0 });
  }
  for (const root of graph.keys()) {
    if (finished.has(root)) continue;
    enter(root);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const child = graph.get(frame.name)?.[frame.next];
      frame.next++;
      if (child === undefined) {
        stack.pop();
        active.delete(frame.name);
        finished.add(frame.name);
      } else if (active.has(child)) {
        const cycle = stack.slice(active.get(child)).map(({ name }) => name);
        problems.push(`recipe cycle: ${[...cycle, child].join(" -> ")}`);
      } else if (!finished.has(child)) {
        enter(child);
      }
    }
  }
  return problems;
}

function validateIdMap(ids: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const [id, name] of Object.entries(ids)) {
    if (!/^(0|[1-9]\d*)$/.test(id) || !Number.isSafeInteger(Number(id))) {
      problems.push(`item_ids[${id}]: expected a non-negative integer key`);
    }
    if (!isItemName(name)) {
      problems.push(`item_ids[${id}]: expected an item name`);
    } else if (seen.has(name)) {
      problems.push(
        `item_ids[${id}] and item_ids[${seen.get(name)}] both map to "${name}"`,
      );
    } else {
      seen.set(name, id);
    }
  }
  return problems;
}

export function validateItems(items: unknown, itemIds?: unknown): string[] {
  if (!isRecord(items) || !Object.keys(items).length) {
    return ["items: expected a non-empty object keyed by item name"];
  }
  const graph = new Map<string, string[]>();
  const ids =
    isRecord(itemIds) && Object.keys(itemIds).length ? itemIds : undefined;
  const problems = ids ? validateIdMap(ids) : [];
  if (itemIds !== undefined && !ids) {
    problems.push("item_ids: expected a non-empty object keyed by item ID");
  }

  for (const [name, item] of Object.entries(items)) {
    const path = `items.${name}`;
    if (!isItemName(name)) problems.push(`items: invalid item name "${name}"`);
    if (!isRecord(item)) {
      problems.push(`${path}: expected an item object`);
      continue;
    }

    // Locked IDs include unavailable items and filtered zero-cost recipes.
    // Only require the items we actually export to round-trip through the map.
    const { id, created, components } = item;
    if (ids) {
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
        problems.push(`${path}.id: expected a positive integer`);
      } else if (ids[id] !== name) {
        problems.push(`${path}.id: item_ids[${id}] must map to "${name}"`);
      }
    }
    if (typeof created !== "boolean") {
      problems.push(`${path}.created: expected a boolean`);
    }
    if (created === false && components !== null) {
      problems.push(`${path}.components: expected null for created=false`);
    }
    if (!Array.isArray(components) || !components.length) {
      if (created === true) {
        problems.push(
          `${path}.components: expected a non-empty array for created=true`,
        );
      }
      continue;
    }

    const edges = new Set<string>();
    for (const [index, component] of components.entries()) {
      const slot = `${path}.components[${index}]`;
      if (!isItemName(component)) {
        problems.push(`${slot}: expected a non-empty, normalized item name`);
      } else if (!Object.hasOwn(items, component)) {
        problems.push(`${slot}: unknown item "${component}"`);
      } else {
        edges.add(component);
      }
    }
    graph.set(name, [...edges]);
  }
  return problems.concat(findCycles(graph));
}
