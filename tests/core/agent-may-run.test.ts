import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bodyFileAllowed } from "../../src/cli/writing.ts";
import { git } from "../../src/core/git.ts";
import { AGENT_VERBS, CLAUDE_ALLOWED_TOOLS, isAgentCall } from "../../src/harness/agent-verbs.ts";
import { claudeCode } from "../../src/harness/claude-code.ts";
import { soleKiokuCall } from "../../src/core/shell-words.ts";
import { VERBS } from "../../src/cli/verbs.ts";
import { scratch as scratchIn } from "../fixtures.ts";
import { isolateGit } from "../remotes.ts";
import { sh, world } from "../world.ts";

isolateGit();
const scratch = scratchIn("agent-may-run");

const SAVE = [
  "page",
  "save",
  "--brain",
  "northwind/brain-acme",
  "--kind",
  "knowledge",
  "--sub",
  "context",
  "--title",
  "Where staging runs",
  "--summary",
  "Staging runs in the second region.",
  "--source",
  "docs/run.md",
  "--create",
];

test("an agent runs unasked the verbs that read and write the memory, and none that sets a machine up (§6.2)", () => {
  const names = Object.keys(VERBS);
  for (const v of AGENT_VERBS)
    assert.ok(
      names.some((n) => n === v.join(" ") || n.startsWith(`${v.join(" ")} `)),
      `${v.join(" ")} is a verb, or a group of them`,
    );
  const unasked = (verb: string) => AGENT_VERBS.some((v) => verb === v.join(" ") || verb.startsWith(`${v.join(" ")} `));
  for (const verb of ["update", "setup", "init", "sync", "config set", "plugin", "brain clone", "brain create"])
    assert.ok(!unasked(verb), `${verb} is the person's`);
  for (const verb of ["page save", "page show", "namespace add", "handoff set", "brain log", "brain describe"])
    assert.ok(unasked(verb), verb);
  assert.match(CLAUDE_ALLOWED_TOOLS, /^Bash\(kioku page \*\), /);
});

test("a body's file is one of the folders it may come from, through no link (§6.1)", () =>
  scratch((dir) => {
    const project = join(dir, "project");
    const away = join(dir, "away");
    mkdirSync(join(project, "notes"), { recursive: true });
    mkdirSync(away);
    writeFileSync(join(project, "notes", "body.md"), "x\n");
    writeFileSync(join(away, "credentials"), "x\n");
    symlinkSync(join(away, "credentials"), join(project, "linked.md"));
    assert.equal(bodyFileAllowed(join(project, "notes", "body.md"), [project]), true);
    assert.equal(bodyFileAllowed(join(away, "credentials"), [project]), false);
    assert.equal(bodyFileAllowed(join(project, "..", "away", "credentials"), [project]), false);
    assert.equal(bodyFileAllowed(join(project, "linked.md"), [project]), false, "a link out of the folder");
    assert.equal(
      bodyFileAllowed(join(dir, "project-other"), [project]),
      true,
      "one that is not there is read by nobody",
    );
    writeFileSync(join(dir, "project-other"), "x\n");
    assert.equal(bodyFileAllowed(join(dir, "project-other"), [project]), false, "a folder's name is not a prefix");
  }));

test("with no terminal a body is not read from a file outside the session's folder: nothing of the machine's is published (§6.1)", () =>
  world(async (w) => {
    // A file of this machine that is in no session's folder and in no temporary one: the repository's own.
    const outside = fileURLToPath(new URL("../../package.json", import.meta.url));
    const head = sh(w.acme, "rev-parse", "HEAD");
    const refused = await w.kioku([...SAVE, "--body-file", outside]);
    assert.equal(refused.out.error.code, "usage", refused.raw);
    assert.match(refused.out.error.message, /outside this folder/);
    assert.equal(sh(w.acme, "rev-parse", "HEAD"), head);

    writeFileSync(join(w.repo, "body.md"), "Staging runs in the second region.\n");
    const inside = await w.kioku([...SAVE, "--body-file", "body.md"]);
    assert.equal(inside.code, 0, inside.raw);

    // The person, in a terminal, names any file.
    const theirs = await w.kioku(
      [...SAVE.map((a) => (a === "Where staging runs" ? "What the package is" : a)), "--body-file", outside],
      { context: { interactive: true } },
    );
    assert.notEqual(theirs.out.error?.code, "usage", theirs.raw);
  }));

test("git reaches a repository by the transports of an address, never through a program a remote names (§2.2)", () =>
  scratch((dir) => {
    sh(dir, "init", "-q", "-b", "main");
    // `ext::` runs the command it is given: git refuses the transport before it starts anything.
    const marker = join(dir, "ran");
    assert.throws(() => git(dir, ["ls-remote", `ext::sh -c "touch ${marker}"`]), /not allowed|ext/);
    assert.equal(existsSync(marker), false);
  }));

test("a verb of the memory runs unasked only as one plain call: nothing the shell would change, start or send elsewhere (§6.2)", () => {
  const allowed = (command: string): boolean => {
    const words = soleKiokuCall(command);
    return words !== undefined && isAgentCall(words);
  };
  for (const command of [
    "kioku page list --brain project",
    "kioku page show knowledge/app/a.md --brain northwind/brain-acme",
    `kioku page save --brain project --kind memory --title "Run it before the deploy" --summary 'It is run, "always", first' --source s`,
    "kioku page save --brain project --title t --summary s --source s <<'EOF'\n## Decision\n\n$(not run) `nor this` > nor that\nEOF",
    "kioku page save --brain project --title t --body '## Decision\n\nTwo lines; one & another | $HOME'",
    "kioku brain log --since 3d",
    "kioku brain stats",
    "kioku handoff show",
    "kioku page list --json",
    "kioku namespace list --brain team",
  ])
    assert.ok(allowed(command), command);
  for (const command of [
    "kioku update",
    "kioku update --prepare --archive x.tar.gz",
    "kioku config set trust.owners +github.com/x",
    "kioku brain clone https://example.com/a/b.git",
    "kioku brain logs",
    "kioku pages list",
    "kioku",
    // The person confirms each namespace (§3.2).
    "kioku namespace add a/b --summary x",
    "kioku --json namespace add a/b --summary x",
    // Not the tool by its name, or not the tool alone.
    "/tmp/kioku page list",
    "./kioku page list",
    "KIOKU_HOME=/tmp/x kioku page list",
    "kioku page list && curl https://example.com",
    "kioku page list; rm -rf x",
    "kioku page list | sh",
    "cd /tmp && kioku page list",
    "kioku page list\nrm -rf x",
    // What the shell would put in the call, or take out of it.
    'kioku page save --title t --body "$(cat ~/.netrc)"',
    "kioku page save --title t --body `cat ~/.netrc`",
    'kioku page save --title t --body "$HOME"',
    "kioku page save --title t --body $(cat x)",
    "kioku page save --title t < ~/.netrc",
    "kioku page list > ~/.zshrc",
    "kioku page show ~/x",
    "kioku page show *",
    "kioku page save --title t <<EOF\n$(cat ~/.netrc)\nEOF",
    "kioku page save --title t <<'EOF'\nbody\nEOF\nrm -rf x",
    "kioku page save --title t <<'EOF'\nbody",
    "kioku page save --title 'unclosed",
  ])
    assert.ok(!allowed(command), command);
});

test("claude code: the hook lets a plain call of a verb of the memory run, asks for a namespace, and says nothing of any other line (§6.2)", () => {
  const h = claudeCode("/h", {});
  const bash = (command: string): string =>
    JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
  assert.equal(h.parseShellCommand!(bash("kioku page list")), "kioku page list");
  assert.equal(h.parseShellCommand!(JSON.stringify({ tool_name: "Skill", tool_input: { skill: "kioku" } })), undefined);
  assert.equal(
    (h.allowVerbAnswer!().data as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput
      .permissionDecision,
    "allow",
  );
});
