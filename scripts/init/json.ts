/** JSON files are edited as data: they have no comments to hold a marker. */

export type JsonPath = readonly string[];

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseObject(path: string, text: string): JsonObject {
  const value: unknown = JSON.parse(text);

  if (!isObject(value)) throw new Error(`${path}: expected a JSON object`);

  return value;
}

/** The same layout Prettier gives package.json. */
export const printJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Whether `key` is `pattern`, where a `*` at the end matches any rest. */
const matches = (key: string, pattern: string) =>
  pattern.endsWith('*') ? key.startsWith(pattern.slice(0, -1)) : key === pattern;

function without(value: unknown, [head = '', ...rest]: JsonPath): unknown {
  if (Array.isArray(value)) {
    const left = value.filter((item) => item !== head);

    return rest.length === 0 && left.length < value.length ? left : undefined;
  }

  if (!isObject(value)) return undefined;

  if (rest.length === 0) {
    const left = Object.entries(value).filter(([key]) => !matches(key, head));

    return left.length < Object.keys(value).length ? Object.fromEntries(left) : undefined;
  }

  const child = without(value[head], rest);

  if (child === undefined) return undefined;

  // A dependency object left empty goes too. A list stays: an empty one says "none".
  const empty = isObject(child) && Object.keys(child).length === 0;

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, old]) => {
      if (key !== head) return [[key, old]];

      return empty ? [] : [[key, child]];
    }),
  );
}

/**
 * Removes one key, or one item of a list, and returns the new value. Returns
 * undefined when there is nothing at that path.
 */
export function removeAt(value: JsonObject, path: JsonPath): JsonObject | undefined {
  const left = without(value, path);

  return isObject(left) ? left : undefined;
}
