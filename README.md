# @santojon/resolver

The Engine behind Deck Shelves: pure functions that choose and order a shelf's apps. It reads a
snapshot of the apps' data that the caller gathered beforehand, and never the client, storage or the
network.

- **Conditions:** field conditions with three-valued logic (a value that is not known neither
  passes nor fails), clock conditions on the local hour, weekday, month and day, and groups of
  them, all, any or weighted. A filter condition is read through the definition of its type that
  the caller passes: data over fields and the clock, with the stored options as values, which says
  where a value not known reads as something else. `nextChange` gives the next hour at which a
  condition's answer changes.
- **Sorting:** keys a definition gives as parts over fields, sorts on fields, orders that a provider
  resolved, chains, a manual order over a base sort, the source's own order and a random order that
  depends only on its seed.
- **Sources:** a provider's answer, the library filtered by a condition, and composites (interleaved,
  in source order or intersected, with each source's own pick), at most four levels deep.
- **Results:** at most the limit, the total apart from the page, a state, a revision and where each
  app came from. A filter type or sort key nothing defines, or a source nothing holds, gives no app
  and the state `absent`, never a wider shelf.

```ts
import { resolve } from "@santojon/resolver";

const result = resolve(
  {
    source: { kind: "filter", condition: { field: "game.playtime", operator: "lessThan", value: 600 } },
    limit: 20,
    shelfId: "short-games",
    seed: 1,
    clock: { now: Date.now(), offsetMinutes: 0 },
  },
  snapshot,
);
```

## Development

```sh
pnpm install
pnpm check        # format, types (the source compiles without DOM or Node types), lint, tests
pnpm build
```

MIT licensed. See [PROVENANCE.md](PROVENANCE.md).
