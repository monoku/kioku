// Writes Codex's skill from Claude Code's (§6.2), held to it by a test: plugins/codex/skills/kioku/SKILL.md is
// plugins/claude-code/skills/kioku/SKILL.md but for what Codex has no way to. The skill is edited in Claude Code's
// file, and what differs is said here, once.
//
//   node scripts/codex-skill.mjs     (`pnpm plugin:skill`)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const root = new URL("..", import.meta.url).pathname;
export const CLAUDE_SKILL = `${root}plugins/claude-code/skills/kioku/SKILL.md`;
export const CODEX_SKILL = `${root}plugins/codex/skills/kioku/SKILL.md`;

/**
 * How the tool is called in Codex: its rule lets a command out of the sandbox, where no brain can be written, only
 * when it is plain words, so a body goes in `--body` and never on standard input.
 */
const CALLING = `Run \`kioku\` by name, as the first word of the shell command, with nothing but plain words after it: no path to it, no heredoc, pipe or redirection on that line, one writing verb per call. Put each value in single quotes; a value that holds an apostrophe goes in double quotes instead, with no \`$\` and no backtick in it. A command written any other way is kept in the sandbox and cannot write. A body goes in \`--body\`, in single quotes, over as many lines as it takes; an apostrophe inside it is written \`'\\''\`:

\`\`\`bash
kioku page save --brain project --kind knowledge --sub decision --title 'Run migrations before the deploy' --summary 'Migrations run before the deploy, never after.' --source 'Session 2026-10-07 in acme-api' --evidence 'no, before the deploy, not after' --body '## Decision

Run the migrations before the deploy.

## Why

A deploy broke once.

## Consequences

The pipeline waits.'
\`\`\`

`;

/** `text` with the one `from` in it made `to`; a skill that no longer holds it stops the build, so the difference is looked at again. */
function once(text, from, to, what) {
  const at = text.indexOf(from);
  if (at < 0 || text.indexOf(from, at + from.length) >= 0)
    throw new Error(`Codex's skill: Claude Code's skill should hold ${what} once`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

/** Codex's skill, from the text of Claude Code's. */
export function codexSkill(claude) {
  // What Claude Code's front matter asks of Claude Code: its leave for the tool, and its menu.
  const lines = /^allowed-tools: .*\nuser-invocable: false\n/m.exec(claude)?.[0];
  if (lines === undefined) throw new Error("Codex's skill: Claude Code's skill should hold its two front matter lines");
  let text = once(claude, lines, "", "its two front matter lines");
  const from = text.indexOf("Run `kioku` by name");
  const to = text.indexOf("The answer is JSON:");
  if (from < 0 || to < from) throw new Error("Codex's skill: Claude Code's skill should say how the tool is called");
  text = text.slice(0, from) + CALLING + text.slice(to);
  if (!text.includes(" on stdin"))
    throw new Error("Codex's skill: no verb of Claude Code's skill takes a body on stdin");
  text = text.replaceAll(" on stdin", " in `--body`");
  // No mod gives a command, and no brain carries one for Codex.
  text = once(text, "When the person sends `/kioku-evolve` or asks:", "When the person asks:", "`/kioku-evolve`");
  text = once(text, " `/ingest` fills it from a source.", "", "`/ingest`");
  return text;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(dirname(CODEX_SKILL), { recursive: true });
  writeFileSync(CODEX_SKILL, codexSkill(readFileSync(CLAUDE_SKILL, "utf8")));
  console.log(`wrote ${CODEX_SKILL}`);
}
