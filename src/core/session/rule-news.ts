import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { kindOf, parseBrainFile } from "../brain/file.ts";
import { readInsideIfAny } from "../brain/inside.ts";
import { isRetired } from "../brain/lifecycle.ts";
import { writeAtomic } from "../fs/atomic.ts";
import { acquireLock } from "../fs/lock.ts";
import { gitQuiet, type GitOptions } from "../git.ts";
import { rulesOwnPath, rulesSeenPath } from "../state.ts";
import { ruleSaid } from "./summary.ts";
import { readJson } from "../util.ts";

/**
 * The Rules of a shared brain that changed since this machine was last told (§1.2, §4.1): a Rule goes whole into every
 * session, and any teammate who can push writes one, so the person is told of each change, once. The machine keeps,
 * per brain, the commit it has told up to; it is not the view the summary's news is read from, which a cut summary
 * holds and a resumed session leaves alone.
 */

export interface RuleChange {
  change: "added" | "changed" | "retired" | "removed";
  path: string;
  title: string;
  /** Who made the last change, as its commit names them: a label, not a proof. */
  author: string;
}

/** What a Rule says to a session, from its page's text; undefined for what the summary does not load as a Rule (§4.1). */
function read(text: string | undefined): { id?: string; title?: string; retired: boolean; says: string } | undefined {
  if (text === undefined) return undefined;
  const parsed = parseBrainFile(text);
  // The summary's own test (§4.1): a page that says it is a Rule, wherever its file is.
  if (!parsed.ok || kindOf(parsed.file) !== "rule") return undefined;
  const id = parsed.file.front.getString("id");
  const title = parsed.file.front.getString("title");
  return {
    ...(id !== undefined && { id }),
    ...(title !== undefined && { title }),
    retired: isRetired(parsed.file.front),
    // What a session is given of it: its name, its Rule and its Why, and the files it is about.
    says: JSON.stringify([title ?? "", ruleSaid(parsed.file.body), parsed.file.front.getList("applies_to") ?? []]),
  };
}

/** What this machine last left a Rule saying, by its own write: a mark of the text, or of its absence. */
const markOf = (r: ReturnType<typeof read>): string =>
  r === undefined || r.retired ? "none" : createHash("sha256").update(r.says).digest("hex");

/**
 * The Rules that changed in a brain between a commit and its files as they stand, one entry a Rule, the last touched
 * first: added, changed, retired, or removed, whatever verb or plain commit did it. What is told is decided by what
 * the Rules say and by nothing a commit says of itself, which whoever pushes writes: a page is a Rule by the test the
 * summary loads it with, wherever its file is, and a change is one in what a session is given. A Rule this machine's
 * own write left as it now is (`own`) is no news to it. A Rule renamed is one change, not a removal and an addition.
 */
export function rulesChanged(root: string, from: string, to: string, own: Record<string, string> = {}): RuleChange[] {
  const plain: GitOptions = { config: { "core.quotePath": "false" } };
  const diff = gitQuiet(root, ["diff", "--name-only", "--no-renames", "-z", from, to], plain);
  if (diff === undefined) return [];
  const paths = diff.split("\0").filter((p) => p.endsWith(".md"));
  // Who touched each last, and in what order: a label beside the change, never what decides it.
  const log = gitQuiet(root, ["log", "--no-renames", "--name-only", "--format=%x1e%an", `${from}..${to}`], plain);
  const authors = new Map<string, string>();
  for (const record of (log ?? "").split("\x1e").slice(1)) {
    const [name, ...touched] = record.trim().split("\n");
    for (const path of touched) if (path !== "" && !authors.has(path)) authors.set(path, name ?? "");
  }
  const order = [...authors.keys()];
  const at = (path: string): number => (order.includes(path) ? order.indexOf(path) : order.length);
  const changes: (RuleChange & { id?: string })[] = [];
  for (const path of paths.sort((x, y) => at(x) - at(y))) {
    const before = read(gitQuiet(root, ["show", `${from}:${path}`]));
    const now = read(readInsideIfAny(root, path));
    if (before === undefined && (now === undefined || now.retired)) continue;
    // A Rule that says what it said, or stays retired, is the Rule a session had.
    if (before !== undefined && now !== undefined && before.retired === now.retired)
      if (now.retired || before.says === now.says) continue;
    if (own[path] === markOf(now)) continue;
    const change = now === undefined ? "removed" : before === undefined ? "added" : now.retired ? "retired" : "changed";
    const id = (now ?? before)!.id;
    changes.push({
      change,
      path,
      title: (now ?? before)!.title ?? path,
      author: authors.get(path) || "someone",
      ...(id !== undefined && { id }),
    });
  }
  // A rename deletes one path and adds another with the same `id`: said once, as a change, at the path it has now.
  const removed = new Set(changes.filter((c) => c.change === "removed" && c.id !== undefined).map((c) => c.id));
  return changes
    .filter((c) => !(c.change === "removed" && changes.some((o) => o !== c && o.id !== undefined && o.id === c.id)))
    .map(({ id, ...c }) => (c.change === "added" && removed.has(id) ? { ...c, change: "changed" as const } : c));
}

/** The Rules this machine's own writes left as they are, per brain and path: a mark of what each then said. */
function readOwn(home: string): Record<string, Record<string, string>> {
  const raw = readJson(rulesOwnPath(home));
  return typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, Record<string, string>>)
    : {};
}

/**
 * Remember what a write of this machine left each Rule saying (§1.2), so that the person is not told of their own
 * change: kept on the machine, where nobody who pushes to the brain can write. Only pages that are a Rule before or
 * after the write are kept. Never fails the write.
 */
export async function recordOwnRules(
  home: string,
  key: string,
  written: { rel: string; before: string | undefined; text: string | null }[],
): Promise<void> {
  const rules = written.flatMap((w) => {
    const now = read(w.text ?? undefined);
    return w.rel.endsWith(".md") && (now !== undefined || read(w.before) !== undefined)
      ? [[w.rel, markOf(now)] as const]
      : [];
  });
  if (rules.length === 0) return;
  try {
    mkdirSync(join(home, ".kioku"), { recursive: true });
    const lock = await acquireLock(join(home, ".kioku", "lock"));
    try {
      const all = readOwn(home);
      all[key] = { ...all[key], ...Object.fromEntries(rules) };
      writeAtomic(rulesOwnPath(home), `${JSON.stringify(all, null, 2)}\n`);
    } finally {
      lock.release();
    }
  } catch {
    /* the person is told of their own Rule once: nothing is lost */
  }
}

/**
 * The Rule changes to tell at this session's start, per brain, and never again: each brain's commit on disk becomes
 * the one told up to. A brain this machine sees for the first time tells nothing: there is no session before it.
 * Under the machine's lock, so two sessions starting at once do not both tell a change, or lose a brain's mark.
 */
export async function takeRuleNews(
  home: string,
  brains: { key: string; root: string }[],
): Promise<{ key: string; changes: RuleChange[] }[]> {
  const heads = brains.flatMap((b) => {
    const head = gitQuiet(b.root, ["rev-parse", "HEAD"]);
    return head === undefined ? [] : [{ ...b, head }];
  });
  const marks = (): Record<string, string> => {
    const raw = readJson(rulesSeenPath(home));
    return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
  };
  // Nearly every session finds each brain where the last one left it: no lock is taken to learn that.
  const before = marks();
  if (heads.every((b) => before[b.key] === b.head)) return [];
  mkdirSync(join(home, ".kioku"), { recursive: true });
  const lock = await acquireLock(join(home, ".kioku", "lock"));
  try {
    const seen = marks();
    const own = readOwn(home);
    const moved = heads.filter((b) => seen[b.key] !== b.head);
    if (moved.length === 0) return [];
    const news = moved.flatMap((b) => {
      const from = seen[b.key];
      const changes = typeof from === "string" ? rulesChanged(b.root, from, b.head, own[b.key]) : [];
      return changes.length === 0 ? [] : [{ key: b.key, changes }];
    });
    for (const b of moved) seen[b.key] = b.head;
    writeAtomic(rulesSeenPath(home), `${JSON.stringify(seen, null, 2)}\n`);
    return news;
  } finally {
    lock.release();
  }
}
