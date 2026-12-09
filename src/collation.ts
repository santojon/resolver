// The order of text a request states: a locale and the options of the runtime's collator.
import { isRecord } from "./diagnostics";

/** How text orders: a locale and the runtime collator's options, read as it reads them. */
export interface Collation {
  /** A BCP 47 tag, such as `sv` or `pt-BR`. */
  readonly locale: string;
  /** Which differences between letters count. */
  readonly sensitivity?: "base" | "accent" | "case" | "variant";
  /** Orders runs of digits by their value, so `2` comes before `10`. */
  readonly numeric?: boolean;
  /** Which case comes first among letters that differ only by it. */
  readonly caseFirst?: "upper" | "lower" | "false";
  /** Compares text as if it had no punctuation. */
  readonly ignorePunctuation?: boolean;
}

export type TextCompare = (x: string, y: string) => number;

export const CHOICES = {
  sensitivity: ["base", "accent", "case", "variant"],
  caseFirst: ["upper", "lower", "false"],
} as const;
export const FLAGS = ["numeric", "ignorePunctuation"] as const;

const byDefault: TextCompare = (x, y) => x.localeCompare(y);

type Members = Readonly<Record<string, unknown>>;

const kept = (c: Members, key: string, fits: (v: unknown) => boolean) =>
  fits(c[key]) ? [[key, c[key]] as const] : [];

// An option of another kind, or with a value its list lacks, is left out.
function optionsOf(c: Members): Intl.CollatorOptions {
  const chosen = Object.entries(CHOICES).flatMap(([key, values]) =>
    kept(c, key, (v) => (values as readonly unknown[]).includes(v)),
  );
  const flags = FLAGS.flatMap((key) => kept(c, key, (v) => typeof v === "boolean"));
  return Object.fromEntries([...chosen, ...flags]);
}

/** The locale a collation states, when it states one as a text. */
export const localeOf = (c: unknown): string | undefined =>
  isRecord(c) && typeof c.locale === "string" ? c.locale : undefined;

/** The runtime's collator for a collation, or `null` when it cannot build one. */
export function collatorOf(c: unknown): Intl.Collator | null | undefined {
  const locale = localeOf(c);
  if (locale === undefined) return undefined;
  try {
    return new Intl.Collator(locale, optionsOf(c as Members));
  } catch {
    return null;
  }
}

/** How text orders under a collation: the runtime's default without one it can build. */
export function textCompare(c: unknown): TextCompare {
  return collatorOf(c)?.compare ?? byDefault;
}

/** The locale of a collation the runtime cannot build, as the absent list names it. */
export function unbuildable(c: unknown): string | undefined {
  if (collatorOf(c) !== null) return undefined;
  return localeOf(c) || "(empty)";
}
