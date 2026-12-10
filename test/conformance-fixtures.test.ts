// What the fixture files hold apart from their answers: names that say a behaviour, and sorted
// texts whose order no locale changes.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FOLDER = join(import.meta.dirname, "conformance");
const worlds = readdirSync(FOLDER, { withFileTypes: true })
  .filter((found) => found.isDirectory())
  .map((found) => found.name);

type Json = Record<string, unknown>;
const parsed = (...path: string[]): Json => JSON.parse(readFileSync(join(FOLDER, ...path), "utf8"));
const topicsOf = (world: string): string[] =>
  readdirSync(join(FOLDER, world)).filter((name) => name !== "world.json");
const casesOf = (world: string): Json[] =>
  topicsOf(world).flatMap((topic) => parsed(world, topic).cases as Json[]);

const isRecord = (value: unknown): value is Json => value !== null && typeof value === "object";
const texts = (values: readonly unknown[]): string[] =>
  values.filter((value): value is string => typeof value === "string");
const partFields = (parts: unknown): unknown[] =>
  Array.isArray(parts) ? parts.map((part: Json) => part.field) : [];

// Every sort key and every field of a sort part named anywhere in a file, apart from the sorts of
// a case or a request that states its collation.
function sortedBy(value: unknown, found = new Set<string>()): Set<string> {
  if (!isRecord(value) || "collation" in value) return found;
  for (const name of texts([value.keys, partFields(value.parts)].flat())) found.add(name);
  for (const inner of Object.values(value)) sortedBy(inner, found);
  return found;
}

const knownOf = (written: unknown): unknown => (isRecord(written) ? written.value : written);

function textsOf(world: Json, field: string): string[] {
  const items = world.items as { values: Json }[];
  return [...new Set(texts(items.map((item) => knownOf(item.values[field]))))];
}

function sortedTexts(name: string): string[][] {
  const world = parsed(name, "world.json");
  const fields = world.fields as Record<string, { kind: string }>;
  const sorted = sortedBy(topicsOf(name).map((topic) => parsed(name, topic)));
  return [...sorted]
    .filter((field) => fields[field]?.kind === "string")
    .map((field) => textsOf(world, field));
}

interface World {
  readonly fields: Record<string, { kind: string }>;
  readonly roles?: Record<string, string>;
  readonly items: readonly { id: unknown; values: Json }[];
}

const TOPICS = [
  "analysis",
  "clock",
  "composites",
  "conditions",
  "definitions",
  "explain",
  "results",
  "sorting",
  "sources",
  "validation",
];
const written = worlds.map((name) => parsed(name, "world.json") as unknown as World);
const cells = written.flatMap((world) => world.items.flatMap((item) => Object.values(item.values)));
const stateOf = (cell: unknown): unknown =>
  isRecord(cell) && !Array.isArray(cell) ? cell.state : "known";
const lacksCell = ({ fields, items }: World): boolean =>
  items.some((item) => Object.keys(fields).some((field) => !(field in item.values)));
const SCRIPTS = [/\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Han}/u];
const textIn = ({ items }: World): string =>
  texts(items.flatMap((item) => Object.values(item.values).map(knownOf))).join(" ");

describe("the fixture folder", () => {
  it("holds the three worlds, each with its world file and the ten topics", () => {
    expect(worlds).toEqual(["books", "products", "tasks"]);
    const files = [...TOPICS.map((topic) => `${topic}.json`), "world.json"];
    for (const world of worlds) expect(readdirSync(join(FOLDER, world)).sort()).toEqual(files);
  });

  it("holds only files of format 1", () => {
    for (const world of worlds) {
      for (const file of readdirSync(join(FOLDER, world)))
        expect(parsed(world, file).format).toBe(1);
    }
  });

  it("keeps each world small enough to check an answer by hand", () => {
    for (const world of written) expect(world.items.length).toBeLessThanOrEqual(40);
  });

  it("holds a field of every type between the worlds", () => {
    const kinds = written.flatMap((world) => Object.values(world.fields).map(({ kind }) => kind));
    expect([...new Set(kinds)].sort()).toEqual([
      "boolean",
      "date",
      "datetime",
      "duration",
      "enum",
      "number",
      "percentage",
      "set",
      "string",
    ]);
  });

  it("holds a cell in every state, and an item that lacks one", () => {
    expect([...new Set(cells.map(stateOf))].sort()).toEqual([
      "absent",
      "error",
      "known",
      "loading",
      "offline",
      "stale",
      "unknown",
    ]);
    expect(written.some(lacksCell)).toBe(true);
  });

  it("holds a text in Cyrillic, Greek and CJK in every world", () => {
    for (const world of written) {
      for (const script of SCRIPTS) expect(textIn(world)).toMatch(script);
    }
  });

  it("names every role between the worlds, and none in one of them", () => {
    const roles = written.flatMap((world) => Object.keys(world.roles ?? {}));
    expect([...new Set(roles)].sort()).toEqual(["added", "group", "hidden", "name"]);
    expect(written.some((world) => world.roles === undefined)).toBe(true);
  });

  it("names the items of one world by text, and each world's by one kind", () => {
    const kinds = written.map((world) => [...new Set(world.items.map(({ id }) => typeof id))]);
    expect(kinds).toEqual([["number"], ["number"], ["string"]]);
  });
});

describe.each(worlds)("the fixtures of %s", (world) => {
  it("name each case by its behaviour, with no row or version number", () => {
    for (const { name } of casesOf(world)) {
      expect(name).not.toMatch(/\b[RU]\d+\b|\d+\.\d+/);
    }
  });

  it("sort only texts that start with a consonant every locale orders alike", () => {
    for (const fieldTexts of sortedTexts(world)) {
      for (const text of fieldTexts) expect(text).toMatch(/^[bcdfghjklmnprstv][aeiou][a-z ]*$/);
      expect(new Set(fieldTexts.map((text) => text[0])).size).toBe(fieldTexts.length);
    }
  });
});
