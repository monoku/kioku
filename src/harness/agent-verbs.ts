/**
 * The verbs an agent runs without the person being asked (§6.2): what the skill, the summary and the ingest tell it to
 * use, to read the memory and to write it, and no other. What sets a machine up, updates the tool, trusts or clones a
 * brain or changes the person's configuration is the person's to run or to approve, and so is a call written any
 * other way than `kioku <verb> …`, which no entry here matches: the host asks, as it does for any command.
 *
 * One list, read by what tells each host: the skill's and the ingest command's `allowed-tools` in Claude Code, the
 * rules of Codex.
 */
export const AGENT_VERBS: readonly (readonly string[])[] = [
  ["page"],
  ["namespace"],
  ["handoff"],
  ["brain", "log"],
  ["brain", "stats"],
  ["brain", "lint"],
  ["brain", "sources"],
  ["brain", "describe"],
  ["brain", "conflicts"],
  ["brain", "validate"],
];

/**
 * How `kioku namespace add` may be written (§3.2): `--json` is the tool's own wherever it goes, so the person is asked
 * for each of these, and a host that matches a command by its first words is told all three.
 */
export const NAMESPACE_ADD: readonly (readonly string[])[] = [
  ["kioku", "namespace", "add"],
  ["kioku", "--json", "namespace", "add"],
  ["kioku", "namespace", "--json", "add"],
];

/** The list as Claude Code's `allowed-tools` writes it: a verb with whatever follows it, or alone. */
export const CLAUDE_ALLOWED_TOOLS: string = AGENT_VERBS.map((v) =>
  // A group of verbs is followed by one; a verb may be the whole call.
  v.length === 1 ? `Bash(kioku ${v[0]} *)` : `Bash(kioku ${v.join(" ")}*)`,
).join(", ");
