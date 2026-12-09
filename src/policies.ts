// The choices a source's items are read with: each one its policy states, else its family's, else
// the plain one. A stated choice of another kind, or outside its list, reads as left out.
import type { Condition } from "./condition-types";
import { own } from "./own";
import type { KeyDedupe, SourcePolicy } from "./policy-types";

type Members = Readonly<Record<string, unknown>>;

export interface Choices {
  readonly membership: "library" | "given" | "libraryIfFiltered";
  readonly hidden: "leaveOut" | "keep" | "leaveOutUnlessAsked";
  readonly order: "sorted" | "given" | "givenIfManual";
  readonly condition: "read" | "skip";
  readonly dedupe: "none" | "added" | KeyDedupe;
  readonly total: "counted" | "given" | "none";
  /** The items read past a limit. */
  readonly slack: (limit: number) => number;
  readonly failure: "noItems" | "items";
}

const noSlack = () => 0;

const PLAIN: Choices = {
  membership: "given",
  hidden: "keep",
  order: "sorted",
  condition: "read",
  dedupe: "none",
  total: "none",
  slack: noSlack,
  failure: "noItems",
};

const FILTERED: Choices = { ...PLAIN, membership: "library", dedupe: "added", total: "counted" };

/** The state of a provider that failed, when the source carries one. */
export const failureOf = (state: unknown): "error" | "offline" | undefined =>
  state === "error" || state === "offline" ? state : undefined;

/** The values each closed choice of a policy takes. */
export const CLOSED: Readonly<Record<string, readonly string[]>> = {
  membership: ["library", "given", "libraryIfFiltered"],
  hidden: ["leaveOut", "keep", "leaveOutUnlessAsked"],
  order: ["sorted", "given", "givenIfManual"],
  condition: ["read", "skip"],
  total: ["counted", "given", "none"],
  failure: ["noItems", "items"],
};

const PROVIDED_KEYS = [...Object.keys(CLOSED), "dedupe", "slack"];
const FILTER_KEYS = ["hidden", "dedupe", "total"];

const isRecord = (v: unknown): v is Members => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string";

/** A whole number of zero or more. */
export const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** A finite number of zero or more. */
export const isShare = (v: unknown): v is number => Number.isFinite(v) && (v as number) >= 0;

/** A key dedupe's fields: one text, or a list of at least one. */
export function keyFields(by: unknown): readonly string[] | undefined {
  if (isText(by)) return [by];
  return Array.isArray(by) && by.length > 0 && by.every(isText) ? by : undefined;
}

function dedupeOf(v: unknown): Choices["dedupe"] | undefined {
  if (v === "none" || v === "added") return v;
  return isRecord(v) && keyFields(v.by) ? (v as unknown as KeyDedupe) : undefined;
}

function shareOf(v: Members): Choices["slack"] | undefined {
  const { ofLimit, atLeast = 0 } = v;
  if (!isShare(ofLimit) || !isCount(atLeast)) return undefined;
  return (limit) => Math.max(atLeast, Math.ceil(limit * ofLimit));
}

function slackOf(v: unknown): Choices["slack"] | undefined {
  if (isCount(v)) return () => v;
  return isRecord(v) ? shareOf(v) : undefined;
}

const READERS: Readonly<Record<string, (v: unknown) => unknown>> = {
  dedupe: dedupeOf,
  slack: slackOf,
};

function readChoice(key: string, v: unknown): unknown {
  const read = READERS[key];
  if (read) return read(v);
  return CLOSED[key]?.includes(v as string) ? v : undefined;
}

/** The choices a policy states, among the keys a source reads. */
export function statedChoices(policy: unknown, keys: readonly string[]): Partial<Choices> {
  if (!isRecord(policy)) return {};
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const value = readChoice(key, policy[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** The policy of the family a source names, when the request declares it. */
export function familyPolicy(source: object, families: unknown): SourcePolicy | undefined {
  const family = (source as Members).family;
  if (!isText(family) || !isRecord(families)) return undefined;
  return own(families as Readonly<Record<string, SourcePolicy>>, family);
}

/** A provided or filter source's choices: its policy's, else its family's, else the plain ones. */
export function choicesOf(given: object, families?: unknown): Choices {
  const source = given as Members;
  if (source.kind === "filter")
    return { ...FILTERED, ...statedChoices(source.policy, FILTER_KEYS) };
  const family = statedChoices(familyPolicy(source, families), PROVIDED_KEYS);
  return { ...PLAIN, ...family, ...statedChoices(source.policy, PROVIDED_KEYS) };
}

function keyDedupeOf(policy: unknown): KeyDedupe | undefined {
  const dedupe = isRecord(policy) ? dedupeOf(policy.dedupe) : undefined;
  return typeof dedupe === "object" ? dedupe : undefined;
}

const preferOf = (keep: unknown): unknown => (isRecord(keep) ? keep.prefer : undefined);

/** The conditions a policy's key dedupe holds: its `among` and the one it prefers. */
export function keyConditions(policy: unknown): Condition[] {
  const dedupe = keyDedupeOf(policy);
  return [dedupe?.among, preferOf(dedupe?.keep)].filter(isRecord) as unknown as Condition[];
}

/** The policy with the conditions of its key dedupe each read by `read`. */
export function readKeyConditions(
  policy: SourcePolicy | undefined,
  read: (c: Condition) => Condition | undefined,
): SourcePolicy | undefined {
  const dedupe = keyDedupeOf(policy);
  if (!dedupe) return policy;
  const prefer = preferOf(dedupe.keep);
  const among = isRecord(dedupe.among) ? read(dedupe.among) : undefined;
  const keep = isRecord(prefer) ? { prefer: read(prefer as unknown as Condition) } : dedupe.keep;
  return { ...policy, dedupe: { ...dedupe, among, keep } as KeyDedupe };
}
