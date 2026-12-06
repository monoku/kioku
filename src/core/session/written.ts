import type { JournalWhat, NewEntry } from "./journal.ts";
import { dim, HISTORY_WORD_WIDTH, wrote, type Message } from "./message.ts";

/** What the journal holds that is a write (§4.6). */
type Written = Exclude<
  JournalWhat,
  "summary" | "recalled" | "skill" | "opened" | "searched" | "listed" | "log" | "stats" | "lint"
>;

/** A write's word, as the history's row has it (§1.2): a test holds each to the mod's, and a new kind will not compile without. */
export const WRITTEN_WORDS: Record<Written, string> = {
  saved: "saved",
  instinct: "instinct",
  updated: "updated",
  "instinct again": "again",
  replaced: "replaced",
  forgot: "forgot",
  retired: "retired",
  confirmed: "confirmed",
  renamed: "renamed",
  moved: "moved",
  linked: "linked",
  promoted: "promoted",
  evolved: "evolved",
  merged: "merged",
  restored: "restored",
};

const BECAME = { skill: "Skill", rule: "Rule", playbook: "playbook" } as const;

/**
 * A write the session made, said as the history's row on the brand's line (§1.2), for a host with no mod to draw it
 * (§6.2): the arrow, the word padded, the page's title and its brain, as Kioku names it. Undefined for a read.
 */
export function writtenRow(e: NewEntry): Message | undefined {
  const word = e.arrow === "write" ? WRITTEN_WORDS[e.what as Written] : undefined;
  if (word === undefined) return undefined;
  const gone = e.what === "forgot" || e.what === "retired";
  const title = e.title ?? (e.path ?? "").split("/").pop()?.replace(/\.md$/, "") ?? "";
  const more =
    e.what === "evolved" ? ` → ${BECAME[e.became ?? "skill"]}` : e.candidate === true ? " · ready for a Skill" : "";
  const brain = e.label ?? e.brain;
  return {
    row: true,
    head: [
      gone ? dim("−") : wrote("↑"),
      " ",
      dim(`${word.padEnd(HISTORY_WORD_WIDTH)} `),
      `${title}${more}`,
      ...(brain === undefined ? [] : [dim(` (${brain})`)]),
    ],
  };
}
