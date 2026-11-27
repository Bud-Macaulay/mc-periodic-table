import * as pt from "matsci-parse/periodictable";

/**
 * Element data arrays indexed by atomic number (index 0 = placeholder),
 * built from matsci-parse (the source of truth). Every symbol-keyed export
 * becomes an array under its matsci-parse name, so new upstream data shows up
 * automatically on the next build.
 */

// symbol-keyed, but values are whole element records (covered by names/masses)
const SKIP = new Set(["elementBySymbol"]);

const Z = Array.from({ length: 118 }, (_, i) => i + 1);

function zArray<T>(get: (z: number) => T, placeholder: T) {
  return [placeholder, ...Z.map(get)];
}

export const elements: Record<string, unknown[]> = {
  symbols: zArray((z) => pt.AtomicNumberToSymbol.get(z) ?? "", ""),
  names: zArray((z) => pt.PeriodicTable[z]?.name ?? "", ""),
  masses: zArray((z) => pt.PeriodicTable[z]?.mass ?? 0, 0),
};

for (const [key, map] of Object.entries(pt)) {
  // symbol-keyed maps only: skips functions, Maps and PeriodicTable (keyed by Z)
  if (SKIP.has(key) || typeof map !== "object" || map instanceof Map || !("H" in map)) continue;

  const bySymbol = map as Record<string, unknown>;
  elements[key] = zArray((z) => bySymbol[elements.symbols[z] as string] ?? null, null);
}
