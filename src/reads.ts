// What a request or a condition reads: fields, provider orders, filter types, sort definitions and
// the clock, with each filter condition read through its definition. Nothing here reads a cell,
// and a part that is not shaped as the types state reads nothing.
import type { FilterCondition } from "./condition-types";
import { readFilter } from "./definitions";
import type { Definitions } from "./definition-types";
import { clockOf, descriptorOf, inUse } from "./operator-table";
import { own } from "./own";
import { type Choices, choicesOf, keyConditions, keyFields } from "./policies";
import type { Clock, FieldType } from "./snapshot-types";
import { MAX_DEPTH } from "./tree";

type Members = Readonly<Record<string, unknown>>;

export interface Reads {
  readonly fields: Set<string>;
  readonly orders: Set<string>;
  readonly filters: Set<string>;
  readonly sorts: Set<string>;
  now: boolean;
  /** Reads `now` otherwise than through the hour and the weekday, which repeat every week. */
  drifts: boolean;
  offset: boolean;
}

/** What the reading of a request needs to tell a field, a definition and a role apart. */
export interface Reading {
  readonly reads: Reads;
  readonly fields: Members;
  readonly roles: Members;
  readonly definitions: Definitions;
  readonly families: Members;
  readonly orders: Members;
  readonly rankings: Members;
  readonly clock: Clock;
}

const ORDER_ONLY = new Set(["manual", "random", "source_order"]);
const WEEKLY = new Set(["hour", "weekday"]);

const isRecord = (v: unknown): v is Members => !!v && typeof v === "object" && !Array.isArray(v);
const listOf = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);

export const noReads = (): Reads => ({
  fields: new Set(),
  orders: new Set(),
  filters: new Set(),
  sorts: new Set(),
  now: false,
  drifts: false,
  offset: false,
});

function readsNow(reads: Reads, drifts: boolean): void {
  reads.now = true;
  reads.drifts ||= drifts;
}

// The offset is read where the operator's descriptor on the field's type states it; `now` by any
// operator whose descriptor on some type does.
function readsOffset(c: Members, r: Reading): boolean {
  const type = own(r.fields, c.field as string);
  if (!isRecord(type)) return false;
  return clockOf(descriptorOf(type as FieldType, c.operator as string)).includes("offsetMinutes");
}

function holdsSecondsAgo(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(holdsSecondsAgo);
  return isRecord(v) && "secondsAgo" in v;
}

function readField(c: Members, r: Reading): void {
  if (typeof c.field !== "string") return;
  r.reads.fields.add(c.field);
  if (inUse().now.has(c.operator as string) || holdsSecondsAgo(c.value)) readsNow(r.reads, true);
  if (readsOffset(c, r)) r.reads.offset = true;
}

function readClock(c: Members, r: Reading): void {
  readsNow(r.reads, !WEEKLY.has(c.clock as string));
  r.reads.offset = true;
}

interface Place {
  readonly depth: number;
  /** The groups and filter conditions the reading is inside of. */
  readonly open: object[];
  /** On a composite's joined filter. */
  readonly joined: boolean;
}

const top = (joined = false): Place => ({ depth: 0, open: [], joined });
const deeper = (at: Place): Place => ({ ...at, depth: at.depth + 1 });

// A definition is read whole: every branch of a choice, the template of each stored member, and
// the conditions stored under an option.
function readStored(listed: unknown, options: Members, r: Reading, at: Place): void {
  if (!isRecord(listed)) return;
  if ("each" in listed) readDefinition(listed.each, options, r, at);
  else for (const c of listOf(own(options, listed.option as string))) readCondition(c, r, at);
}

function readDefinedGroup(d: Members, options: Members, r: Reading, at: Place): void {
  if (Array.isArray(d.conditions)) {
    for (const x of d.conditions) readDefinition(x, options, r, deeper(at));
  } else readStored(d.conditions, options, r, deeper(at));
  if ([d.threshold, d.atLeast, d.atMost].some(holdsSecondsAgo)) readsNow(r.reads, true);
}

function readChoice(d: Members, options: Members, r: Reading, at: Place): void {
  const cases = isRecord(d.cases) ? Object.values(d.cases) : [];
  for (const x of [...cases, d.ifMissing, d.ifEmpty, d.otherwise]) {
    readDefinition(x, options, r, deeper(at));
  }
}

type Reader = (d: Members, options: Members, r: Reading, at: Place) => void;

// The kinds of a definition, each by the member that marks it; one with none of them is a choice.
const DEFINED: readonly [string, Reader][] = [
  ["match", readDefinedGroup],
  ["field", (d, _, r) => readField(d, r)],
  ["clock", (d, _, r) => readClock(d, r)],
];

function readDefinition(d: unknown, options: Members, r: Reading, at: Place): void {
  if (!isRecord(d) || at.depth > MAX_DEPTH) return;
  const [, read] = DEFINED.find(([marker]) => marker in d) ?? ["", readChoice];
  read(d, options, r, at);
}

// A filter condition that stays unread names its type and nothing its definition would read.
function readable(c: Members, r: Reading, joined: boolean): boolean {
  try {
    return !!readFilter(c as unknown as FilterCondition, r.definitions, r.clock, joined).read;
  } catch {
    return false;
  }
}

// A filter condition stored in its own options is read once.
function readFilterCondition(c: Members, r: Reading, at: Place): void {
  if (typeof c.filter !== "string") return;
  r.reads.filters.add(c.filter);
  if (at.open.includes(c) || !readable(c, r, at.joined)) return;
  const definition = own(r.definitions.filters, c.filter);
  at.open.push(c);
  readDefinition(definition?.condition, isRecord(c.options) ? c.options : {}, r, at);
  at.open.pop();
}

function readMembers(c: Members, members: readonly unknown[], r: Reading, at: Place): void {
  if (at.open.includes(c)) return;
  at.open.push(c);
  for (const x of members) readCondition(x, r, deeper(at));
  at.open.pop();
}

const readGroup = (c: Members, r: Reading, at: Place) =>
  readMembers(c, listOf(c.conditions), r, at);
const readRequirements = (c: Members, r: Reading, at: Place) =>
  readMembers(c, [...listOf(c.required), ...listOf(c.excluded)], r, at);

type ConditionReader = (c: Members, r: Reading, at: Place) => void;

// The kinds in the order the engine tells them apart; one with none of them is a field
// condition.
const KINDS: readonly [string, ConditionReader][] = [
  ["filter", readFilterCondition],
  ["clock", (c, r) => readClock(c, r)],
  ["match", readGroup],
  ["required", readRequirements],
  ["excluded", readRequirements],
];

/** Adds what a condition reads; one more than `MAX_DEPTH` groups deep reads nothing. */
export function readCondition(c: unknown, r: Reading, at: Place = top()): void {
  if (!isRecord(c) || at.depth > MAX_DEPTH) return;
  const [, read] = KINDS.find(([marker]) => marker in c) ?? ["", readField];
  read(c, r, at);
}

function readPart(part: unknown, r: Reading): void {
  if (!isRecord(part)) return;
  if ("condition" in part) readDefinition(part.condition, {}, r, top());
  else if (typeof part.field === "string") r.reads.fields.add(part.field);
}

// A key is read as the engine holds it: a sort definition, an order-only key, a field of the
// schema, a provider's order, a ranking, and else the provider's order it needs.
function readKey(key: unknown, r: Reading): void {
  if (typeof key !== "string" || ORDER_ONLY.has(key)) return;
  const definition: unknown = own(r.definitions.sorts, key);
  if (definition !== undefined) readDefinedSort(key, definition, r);
  else if (Object.hasOwn(r.fields, key)) r.reads.fields.add(key);
  else readOrderOrRanking(key, r);
}

function readOrderOrRanking(key: string, r: Reading): void {
  const ranking: unknown = own(r.orders, key) === undefined ? own(r.rankings, key) : undefined;
  if (ranking === undefined) r.reads.orders.add(key);
  const preferred = isRecord(ranking) ? listOf(ranking.preferred) : [];
  for (const p of preferred.filter(isRecord)) readCondition(p.condition, r);
}

function readDefinedSort(key: string, definition: unknown, r: Reading): void {
  r.reads.sorts.add(key);
  for (const part of listOf(isRecord(definition) && definition.parts)) readPart(part, r);
}

export function readSort(sort: unknown, r: Reading): void {
  const keys = isRecord(sort) ? sort.keys : undefined;
  for (const key of Array.isArray(keys) ? keys : [keys]) readKey(key, r);
}

function readRoleFields(fields: readonly unknown[], r: Reading): void {
  for (const field of fields) if (typeof field === "string") r.reads.fields.add(field);
}

// The roles each rule reads, by the same members the engine reads them by.
export const readNameDedupe = (r: Reading) => readRoleFields([r.roles.name, r.roles.added], r);
const readAddedDedupe = (r: Reading) =>
  readRoleFields([r.roles.name, r.roles.added, r.roles.group], r);

function readDedupe(dedupe: Choices["dedupe"], r: Reading): void {
  if (dedupe === "added") readAddedDedupe(r);
  if (typeof dedupe !== "object") return;
  readRoleFields(keyFields(dedupe.by) ?? [], r);
  for (const c of keyConditions({ dedupe })) readCondition(c, r);
}

// Without the snapshot, only a source that says it keeps hidden items is known to ask for them.
const leavesHiddenOut = (s: Members, hidden: Choices["hidden"]): boolean =>
  hidden === "leaveOut" || (hidden === "leaveOutUnlessAsked" && s.keepsHidden !== true);

// The roles and fields a source's choices read: its dedupe, and the hidden role when it leaves
// hidden items out.
function readChoices(s: Members, r: Reading): void {
  const choices = choicesOf(s, r.families);
  readDedupe(choices.dedupe, r);
  if (leavesHiddenOut(s, choices.hidden)) readRoleFields([r.roles.hidden], r);
}

function readProvided(s: Members, r: Reading): void {
  readCondition(s.childFilter, r);
  readCondition(s.condition, r);
  readChoices(s, r);
}

function readFiltered(s: Members, r: Reading): void {
  readCondition(s.condition, r);
  readSort(s.sort, r);
  readChoices(s, r);
}

// A composite past the depth gives an error, but what it names still counts toward what is
// absent, so it is read like any other.
function readComposite(s: Members, r: Reading, seen: Set<object>): void {
  readCondition(s.childFilter, r);
  readCondition(s.joinedFilter, r, top(true));
  for (const child of listOf(s.children)) {
    if (!isRecord(child)) continue;
    readSource(child.source, r, seen);
    readSort(child.sort, r);
  }
}

/** Adds what a source reads, and what every source below it reads. */
export function readSource(source: unknown, r: Reading, seen = new Set<object>()) {
  if (!isRecord(source) || seen.has(source)) return;
  seen.add(source);
  if (source.kind === "provided") readProvided(source, r);
  else if (source.kind === "filter") readFiltered(source, r);
  else if (source.kind === "composite") readComposite(source, r, seen);
}
