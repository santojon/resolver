// Regular expressions built from the patterns of conditions.

// A condition tests every item with one pattern, so each is built once for its pattern and case.
// Past this many the map starts over, so rules from outside cannot grow it without end.
const KEPT = 256;
const BUILT = new Map<string, RegExp | undefined>();

function build(pattern: string, flags: string): RegExp | undefined {
  try {
    return new RegExp(pattern, flags);
  } catch {
    return undefined;
  }
}

/** The pattern as an expression, without case unless `matchCase`; none when it does not compile. */
export function patternOf(pattern: string, matchCase: boolean): RegExp | undefined {
  const flags = matchCase ? "" : "i";
  const key = `${flags}/${pattern}`;
  if (BUILT.has(key)) return BUILT.get(key);
  if (BUILT.size >= KEPT) BUILT.clear();
  const built = build(pattern, flags);
  BUILT.set(key, built);
  return built;
}
