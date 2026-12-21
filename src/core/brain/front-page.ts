import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Tier } from "../config/folder-config.ts";
import { FRONT_PAGE, isFrontPageAt, listMarkdown, readBrainConfig } from "./brain.ts";
import { descriptionOf, isGenericDescription } from "./namespace-index.ts";
import { parentOf } from "./namespace-name.ts";

/** The front page `kioku brain create` writes (§3.2): a personal brain's is named by the brain, never by who the person is (§2.3). */
export const createdFrontPage = (name: string, tier: Tier): string =>
  tier === "personal"
    ? `# ${name}\n\nThe personal brain ${name}: how its person works, what they learned, the instincts that came from it.\n\n` +
      `Kioku writes here as the agent works; the pages are Markdown and the history is git.\n`
    : `# ${name}\n\nThe ${tier} brain ${name}: what it is for, the projects it serves, and who looks after it.\n`;

/** What `brain create` wrote under the title, in this version and the ones before it, whatever the brain was called. */
const AS_CREATED = [
  /^The (?:personal|project|team) brain \S+: what it is for, the projects it serves, and who looks after it\.$/,
  /^The personal brain .+: how (?:its person works|they work), what they learned, the instincts that came from it\.\n\nKioku writes here as the agent works; the pages are Markdown and the history is git\.$/,
];

/** The section of the front page the tool keeps (§3.2): the brain's top-level namespaces and what each is for. */
export const NAMESPACES_HEADING = "## Namespaces";

/**
 * A front page's lines, and where the tool's section is in them: its heading and the list under it, no further, so
 * that what a person writes after the list is theirs and stays.
 */
function sectionIn(lines: string[]): { start: number; end: number } | undefined {
  const start = lines.findIndex((l) => l.trim() === NAMESPACES_HEADING);
  if (start < 0) return undefined;
  let end = start + 1;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i]!.startsWith("- ")) end = i + 1;
    else if (lines[i]!.trim() !== "") break;
  }
  return { start, end };
}

/** A front page without the tool's section: what a person or the agent wrote. */
export function withoutNamespaces(text: string): string {
  const lines = text.split("\n");
  const at = sectionIn(lines);
  if (at === undefined) return text;
  const before = lines.slice(0, at.start).join("\n").trimEnd();
  const after = lines.slice(at.end).join("\n").trim();
  return `${[before, after].filter((part) => part !== "").join("\n\n")}\n`;
}

/** What a front page says under its title, the tool's section left out. */
export const underTitle = (text: string): string =>
  withoutNamespaces(text)
    .trim()
    .replace(/^# .*(\n|$)/, "")
    .trim();

/** The tool's section as the brain stands (§3.2): a line per top-level namespace, with what it says it is for; empty with none. */
export function namespacesSection(root: string): string {
  const lines = readBrainConfig(root)
    .namespaces.filter((n) => parentOf(n) === undefined)
    .map((namespace) => {
      const index = join(root, "knowledge", namespace, "INDEX.md");
      const summary = existsSync(index) ? descriptionOf(readFileSync(index, "utf8")) : undefined;
      return summary === undefined || isGenericDescription(summary)
        ? `- \`${namespace}\``
        : `- \`${namespace}\`: ${summary}`;
    });
  return lines.length === 0 ? "" : `${NAMESPACES_HEADING}\n\n${lines.join("\n")}`;
}

/** A front page with the tool's section as given: in the place it had, else at the end; gone when there is nothing to list. */
export function withNamespaces(text: string, section: string): string {
  const lines = text.split("\n");
  const at = sectionIn(lines);
  if (at === undefined) return section === "" ? text : `${text.trimEnd()}\n\n${section}\n`;
  if (section === "") return withoutNamespaces(text);
  const before = lines.slice(0, at.start).join("\n").trimEnd();
  const after = lines.slice(at.end).join("\n").trim();
  return `${[before, section, after].filter((part) => part !== "").join("\n\n")}\n`;
}

/**
 * The front page a write leaves (§3.2), when its section no longer says what the brain's namespaces are: the text to
 * put in place, read from the files as they stand. Undefined when it is right, or when the brain has no front page.
 */
export function frontPageKept(root: string): string | undefined {
  const path = join(root, FRONT_PAGE);
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8");
  const kept = withNamespaces(text, namespacesSection(root));
  return kept === text ? undefined : kept;
}

/** Whether a front page is still the one `brain create` wrote, or says nothing, in a brain that holds something (§4.4). */
export function frontPageAsCreated(root: string): boolean {
  const path = join(root, FRONT_PAGE);
  const text = underTitle(existsSync(path) ? readFileSync(path, "utf8") : "");
  if (text !== "" && !AS_CREATED.some((re) => re.test(text))) return false;
  // A brain that holds nothing yet has nothing to say of itself.
  return readBrainConfig(root).namespaces.length > 0 || listMarkdown(root).some((rel) => !isFrontPageAt(rel));
}
