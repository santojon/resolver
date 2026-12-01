# @santojon/resolver

Picks and orders the items of a collection by rules. It reads a snapshot of the items' fields that
the caller gathered beforehand, never storage or the network, so the same request over the same
snapshot always gives the same answer.

It was written for [Deck Shelves](https://github.com/santojon/Deck-Shelves), where it fills each
shelf of games, and works for any library whose items have fields: books, tracks, photos, games.

- **Conditions:** field conditions with three-valued logic (a value that is not known neither
  passes nor fails), clock conditions on the local hour, weekday, month and day, and groups of
  them, all, any or weighted. A filter condition is read through the definition of its type that
  the caller passes: data over fields and the clock, with the stored options as values.
  `nextChange` gives the next hour at which a condition's answer changes.
- **Sorting:** fields, keys a definition gives as parts, orders a provider worked out, chains, a
  manual order over a base sort, the source's own order and a random order fixed by a seed.
- **Sources:** a provider's answer, the library filtered by a condition, and composites
  (interleaved, in source order or intersected, each child with its own pick), at most four
  levels deep.
- **Roles:** the snapshot may name the fields a few rules read: the item's name, a hidden flag, and
  a flag with a group for items added by hand, which are kept once per name and group.
- **Results:** at most the limit, the total apart from the page, a state, a revision and where each
  item came from. A filter type or sort key nothing defines, or a source nothing holds, gives no
  item and the state `absent`, never a wider result.

```ts
import { resolve, type Snapshot } from "@santojon/resolver";

const known = (value: string | number) => ({ state: "known", value }) as const;

const snapshot: Snapshot = {
  items: [1, 2, 3],
  fields: { title: { kind: "string" }, pages: { kind: "number" } },
  cells: new Map([
    ["title", new Map([[1, known("Dune")], [2, known("Emma")], [3, known("Beloved")]])],
    ["pages", new Map([[1, known(612)], [2, known(474)], [3, known(324)]])],
  ]),
  roles: { name: "title" },
};

const result = resolve(
  {
    source: { kind: "filter", condition: { field: "pages", operator: "lessThan", value: 500 } },
    sort: { keys: "title" },
    limit: 20,
    viewId: "short-reads",
    seed: 1,
    clock: { now: Date.now(), offsetMinutes: 0 },
  },
  snapshot,
);

result.ids; // [3, 2]
```

## Development

```sh
pnpm install
pnpm check        # format, types (the source compiles without DOM or Node types), lint, tests
pnpm build
```

MIT licensed. See [PROVENANCE.md](PROVENANCE.md).
