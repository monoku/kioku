# Use Kioku with Codex

Kioku works in Codex as it does in Claude Code, but for what is only drawn:
Codex has no mods, so there is no row, footer, history or page viewer. This
page says how to connect it and what is different. You need Codex 0.174 or
later, and Kioku installed by its installer or Homebrew.

## Connect it

```bash
kioku plugin codex install
```

It says what it will do and asks first. Codex holds no plugin of Kioku's; three
things go into its configuration instead:

| What | Where | What it does |
|---|---|---|
| hooks | `~/.codex/hooks.json`, after what the file holds | call `kioku hook … --host codex` at the start of a session, on each prompt, before a patch and after a shell command |
| a rules file | `~/.codex/rules/kioku.rules` | lets a command whose first word is `kioku` run outside Codex's sandbox without asking, and has Codex ask before `kioku namespace add` |
| the skill | `~/.agents/skills/kioku`, a link to the one beside the tool | tells the agent how to use the memory |

`CODEX_HOME` moves the first two. Nothing is written into `config.toml`, and
what other tools keep in `hooks.json` stays where it is: Codex remembers your
review of a hook by its place in the file, so Kioku only adds after it.

The next time Codex starts it says "Hooks need review" and offers to review
them, trust them all, or go on without them; it runs none until you trust
them, and what you had trusted before stays so. A new version of Kioku asks again only when its hooks changed:
the hooks call the tool by name and the skill is a link, so both follow the
tool with no command. `kioku` must be on the `PATH` Codex runs with; `kioku
setup` puts it there, and the session's start says so when it is not.

`kioku doctor` says whether the three are in place, and when the Codex on the
`PATH` is older than Kioku's hooks need.

## What is different

- **A write is a message, not a row.** After a save Codex shows
  `↳ Hook · ⬢ kioku.md ↑ saved  <title> (<brain>)`. A read is not shown; the
  summary, the notices and what a prompt recalled are, the same way.
- **The agent calls the tool in plain words.** Codex lets a command out of its
  sandbox only when it has no heredoc, pipe or redirection, so a page's body
  goes in `--body`. A call Codex kept in the sandbox cannot write a brain and
  is refused as `sandboxed`, with how to call it.
- **Codex asks before a namespace**, in its own words, showing the command.
  Where nobody approves commands, in `codex exec` say, the namespace is not
  made.
- **Pages about a file** are named when a patch changes it, not when it is
  only read: Codex reads files with shell commands.
- **How often it saves on its own moves with the model, and with how much it
  reasons.** Told a preference or a decision in passing, in a message that
  asks for one line, `gpt-6-luna` saved it in 9 of 15 sessions at the effort
  Codex came set to, and answered at once in the other six, with no command
  run; with `model_reasoning_effort = "high"` in Codex's `config.toml` it
  saved in 15 of 15. `gpt-5.6-terra` saved in 10 of 10 at the effort it came
  set to, and in none of the five where nothing is worth saving. Measured
  with `pnpm eval:memory` on the demo and Codex 0.174.0, in December 2026:
  another model or version may differ.
- **Before a compaction** nothing is asked of Codex's summary; the start after
  it tells the agent to save what the summary kept, as everywhere.
- **`/ingest` is `$ingest`.** In a session opened in a brain's folder,
  `$ingest <path or URL>` fills the brain from a source, as `/ingest` does in
  Claude Code. A brain an earlier version made gains it with `kioku brain refresh`,
  which `kioku update` runs.
- **No `/kioku-evolve`, `/kioku-history` or `/kioku-search`.** Ask in words:
  "which instincts are ready to become skills?", "what did you save today?".

## Take it out

```bash
kioku plugin codex uninstall
```

It removes Kioku's hooks from `hooks.json`, leaving the rest as it was, the
rules file and the link. The brains and the tool stay.
