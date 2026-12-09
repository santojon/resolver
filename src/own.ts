// A name is looked up among a table's own members, so `constructor` or `toString` is a name like
// any other and never finds what every record inherits.
export function own<T>(
  table: Readonly<Record<string, T>> | undefined,
  name: string,
): T | undefined {
  return table && Object.hasOwn(table, name) ? table[name] : undefined;
}
