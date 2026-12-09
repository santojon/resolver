// Families a caller declares, one for each mix of choices the tests read.
import type { SourcePolicy } from "../src";

export const FAMILIES = {
  album: {
    membership: "libraryIfFiltered",
    hidden: "leaveOutUnlessAsked",
    condition: "skip",
    dedupe: "added",
    total: "counted",
  },
  page: {
    membership: "libraryIfFiltered",
    hidden: "leaveOutUnlessAsked",
    condition: "skip",
    dedupe: "added",
  },
  stock: { membership: "library" },
  imported: { dedupe: "added" },
  ranked: { order: "givenIfManual" },
  remote: { slack: { ofLimit: 0.5, atLeast: 10 } },
} as const satisfies Readonly<Record<string, SourcePolicy>>;

export type Family = keyof typeof FAMILIES;
