# @santojon/resolver

<div align="center">

<p>
  <img src="assets/logo.svg" alt="@santojon/resolver" width="352">
</p>

[![CI](https://github.com/santojon/resolver/actions/workflows/ci.yml/badge.svg)](https://github.com/santojon/resolver/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@santojon/resolver?logo=npm&color=cb3837)](https://www.npmjs.com/package/@santojon/resolver)
[![Types](https://img.shields.io/npm/types/@santojon/resolver?logo=typescript&logoColor=white)](src/index.ts)
[![License](https://img.shields.io/npm/l/@santojon/resolver?color=blue)](LICENSE)

</div>

Picks and orders the items of a collection by rules. It reads a snapshot of the items' fields that
the caller gathered beforehand, never storage or the network, so the same request over the same
snapshot always gives the same answer.

It works for any library whose items have fields: books, tracks, photos, games. Items are named by
numbers, or by texts in a `Snapshot<string>`, one kind in a snapshot.

```sh
npm install @santojon/resolver
```

It runs on Node 22, 24 and 26 and in a current browser, as an ES module or as CommonJS, and has no
dependency.

- **Conditions:** field conditions with three-valued logic (a value that is not known neither
  passes nor fails), clock conditions on the local hour, weekday, month and day, and groups of
  them: all, any, weighted, or by how many pass, from `atLeast` to `atMost`. A requirements
  condition names two roles: what an item needs to pass (`required`) and what takes it out
  (`excluded`). A filter condition is read through the definition of its type that the caller
  passes: data over fields and the clock, with the stored options as values.
- **Sorting:** fields, keys a definition gives as parts, orders a provider worked out, chains, a
  manual order over a base sort, the source's own order and a random order fixed by a seed. Text
  orders by the runtime's default collation, or by the `collation` a request states: a locale
  and the collator's options. A key can also name one of the request's `rankings`, weighted
  preferences that order items by score, best first; `scoreOf` gives an item's score, from -1000
  to 1000, as a floor and a ceiling that an unknown preference sets apart.
- **Sources:** a provider's answer, the library filtered by a condition, and composites
  (interleaved, in source order or intersected, each child with its own pick), at most four
  levels deep. How a provider's answer is read is a policy of a few choices (membership, hidden
  items, order, whether its own condition is read, dedupe, total, how far past the limit to read,
  and what a failed answer gives), each stated on its own or taken from a family: a named policy
  the request declares in `families`, shared by every source that names it. A few choices hold on
  a condition, such as keeping only the library's items when a child filter is given. A dedupe can
  keep one item per value of any fields, texts folded as asked, and prefer the item a condition is
  true for.
- **Roles:** the snapshot may name the fields a few rules read: the item's name, a hidden flag, and
  a flag with a group for items added by hand, which are kept once per name and group.
- **Results:** at most the limit, the total apart from the page (counted, or a provider's
  estimate), a state, a revision and where each item came from. Every source is read whole, so the
  limit is the only cut; a request may ask to be `bounded` instead, reading only so far past the
  limit, and the result then says whether it is complete and which stages left items out. A filter
  type or sort key nothing defines, or a source nothing holds, gives no item and the state
  `absent`, never a wider result.
- **Gradual resolution:** `resolveGradually` reads the same resolution a part at a time, each
  `next()` reading about `size` items (500 by default), so a caller on an interface thread can let
  it draw between parts. Its last part gives what `resolve` gives. Given a `signal`, it ends at the
  next part once the signal is aborted, throwing its reason.
- **Manual order:** a view sorted by hand arranges what its source gives, and pins after it the
  items the source did not give, when the library holds them.
- **Analysis:** `dependencies` lists the fields, provider orders, filter types, sort definitions
  and clock members a request reads, so a caller knows which views a change of data touches.
  `holdsUntil` tells how long a condition's answer for an item holds as time passes, and
  `nextChange` gives the hour at which it changes.
- **Explanation:** `explain` tells whether a request includes one item, and what each step did
  with it on the way. `explainCondition` gives a condition's truth tree for an item: each member's
  answer, the value it saw and the one it expected, and why it is unknown where it is.
- **Snapshots:** `snapshotFrom` builds a snapshot from plain records, one property for each field,
  and reports what it could not read. `encodeSnapshot` and `decodeSnapshot` turn a snapshot into a
  versioned JSON form and back, for a snapshot kept on disk or sent between processes.
- **Operators:** each operator of field conditions is a descriptor: the types that offer it, the
  shape of its value, the clock members it reads, examples and its test. Evaluation, validation and
  the table below read the same list, `OPERATOR_DESCRIPTORS`. `createEngine` gives an engine that
  also knows operators the caller describes, each a plain function, and offers every function that
  reads a condition; an engine's operators exist in it alone.
- **Authoring:** `authoring(schema)` gives functions that build conditions, sorts, sources and
  requests as plain data, the same a caller would write by hand. Over a schema the compiler knows,
  a field it does not declare, an operator its type does not offer or an operand of another shape
  fails to compile. `view(id)` builds a request one member at a time, each call a new builder,
  and gives it once the source, limit, seed and clock are set.
- **Validation:** `validateRequest` checks a request against the fields and roles it will read,
  and `validateSnapshot` checks a snapshot. Each gives back a list of diagnostics (a code, a
  severity, the path to the part at fault and the values involved) for the caller to word in its
  own language. A request with no error resolves without throwing.

```ts
import { authoring, resolve, snapshotFrom } from "@santojon/resolver";

const schema = {
  fields: { title: { kind: "string" }, pages: { kind: "number" } },
  roles: { name: "title" },
} as const;
const books = [
  { id: 1, title: "Dune", pages: 612 },
  { id: 2, title: "Emma", pages: 474 },
  { id: 3, title: "Beloved", pages: 324 },
];
const { snapshot, diagnostics } = snapshotFrom(books, schema);
if (!snapshot) throw new Error(`the books do not build: ${diagnostics[0]?.code}`);

const q = authoring(schema);
const result = resolve(
  q.request({
    source: q.library(q.field("pages", "lessThan", 500)),
    sort: q.sort("title"),
    limit: 20,
    viewId: "short-reads",
    seed: 1,
    clock: { now: Date.now(), offsetMinutes: 0 },
  }),
  snapshot,
);

result.ids; // [3, 2]
```

## Operators

The operators of field conditions, one row for each descriptor. Text is folded as the condition
asks: without case unless `matchCase`, and without marks or punctuation when `matchMarks` is
false.

| Operator | Types | Operand | Clock | Summary |
|---|---|---|---|---|
| `equals` | `boolean` | `flag` |  | Passes the flag the operand states. |
| `equals` | `number`, `percentage`, `duration` | `number` |  | Passes the number the operand states. |
| `lessThan` | `number`, `percentage`, `duration` | `number` |  | Passes a number less than the operand. |
| `lessThanOrEqual` | `number`, `percentage`, `duration` | `number` |  | Passes a number at most the operand. |
| `greaterThan` | `number`, `percentage`, `duration` | `number` |  | Passes a number greater than the operand. |
| `greaterThanOrEqual` | `number`, `percentage`, `duration` | `number` |  | Passes a number at least the operand. |
| `between` | `number`, `percentage`, `duration` | `numberPair` |  | Passes a number from the first of the pair to the second, both included. |
| `isAnyOf` | `number`, `percentage`, `duration` | `numberList` |  | Passes a number of the list. |
| `isAnyOf` | `enum` | `textList` |  | Passes a value that is, as written, one of the list. |
| `contains` | `string` | `text` |  | Passes a text that holds the operand, both folded. |
| `startsWith` | `string` | `text` |  | Passes a text that starts with the operand, both folded. |
| `matches` | `string` | `pattern` |  | Passes a text the regular expression matches, as stored and without case. |
| `isAnyOf` | `string` | `textList` |  | Passes a text equal to one of the list, all folded. |
| `before` | `date`, `datetime` | `day` | `offsetMinutes` | Passes a time before the day starts, or an earlier day. |
| `after` | `date`, `datetime` | `day` | `offsetMinutes` | Passes a time after the day ends, or a later day. |
| `between` | `date`, `datetime` | `dayPair` | `offsetMinutes` | Passes a time or a day from the start of the first day through the end of the second. |
| `withinLastDays` | `date`, `datetime` | `dayCount` | `now`, `offsetMinutes` | Passes a time or a day from that many days before the clock's day through that day. |
| `lessThan` | `datetime` | `number` |  | Passes a time less than the operand, in milliseconds since the epoch. |
| `lessThanOrEqual` | `datetime` | `number` |  | Passes a time at most the operand, in milliseconds since the epoch. |
| `greaterThan` | `datetime` | `number` |  | Passes a time greater than the operand, in milliseconds since the epoch. |
| `greaterThanOrEqual` | `datetime` | `number` |  | Passes a time at least the operand, in milliseconds since the epoch. |
| `has` | `set` | `member` |  | Passes a set that holds the member, folded. |
| `hasAnyOf` | `set` | `memberList` |  | Passes a set that holds a member of the list, folded; none with an empty list. |
| `hasAllOf` | `set` | `memberList` |  | Passes a set that holds every member of the list, folded; all with an empty list. |
| `isEmpty` | `set` | `none` |  | Passes a set with no member. |
| `isKnown` | every type | `none` |  | Passes an item whose cell is known. |
| `isUnknown` | every type | `none` |  | Passes an item whose cell is not known. |

## Development

```sh
pnpm install
pnpm check        # format, types (the source compiles without DOM or Node types), lint, tests
pnpm build
pnpm check:pack   # after build: the packed package alone in a folder, as a caller installs it
pnpm perf         # builds, then times the scenarios of perf/ at four sizes and prints the medians
```

`check:pack` runs the conformance fixtures and the example above against the packed package, and
compares its declarations with `api/resolver.d.ts`.

MIT licensed. See [PROVENANCE.md](PROVENANCE.md).
