import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli/run.ts";
import { VERBS } from "../src/cli/verbs.ts";
import { runDoctor } from "../src/core/doctor.ts";
import { ensureLauncher, installDirs } from "../src/core/setup/install.ts";
import { codex } from "../src/harness/codex.ts";
import { CODEX_RULES, CONTEXT_ROOM, codexHooks, mergeCodexHooks } from "../src/harness/codex-integration.ts";
import { SUMMARY_CAP } from "../src/core/session/summary.ts";
// @ts-expect-error a script of the build, with no types of its own
import { CLAUDE_SKILL, CODEX_SKILL, codexSkill } from "../scripts/codex-skill.mjs";
// @ts-expect-error a script of the build, with no types of its own
import { pluginEntries } from "../scripts/plugin-archive.mjs";
import { ctx } from "./fixtures.ts";
import { isolateGit } from "./remotes.ts";

isolateGit();

/** Hooks another tool keeps in the person's Codex, as a file with its own indentation and a key besides `hooks`. */
const THEIRS = {
  description: "Another tool's hooks.",
  hooks: {
    SessionStart: [{ hooks: [{ type: "command", command: "other start" }] }],
    PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "other after", timeout: 5 }] }],
    Stop: [{ hooks: [{ type: "command", command: "other stop" }] }],
  },
};
const theirs = (): string => `${JSON.stringify(THEIRS, null, 4)}\n`;

interface Box {
  dir: string;
  person: string;
  /** Codex's configuration folder. */
  config: string;
  /** Codex's skill beside the tool. */
  skill: string;
  env: NodeJS.ProcessEnv;
  kioku: (
    argv: string[],
    o?: { interactive?: boolean; yes?: boolean; bundle?: string; path?: string },
  ) => Promise<{ code: number; out: any; raw: string }>;
}

async function box<T>(fn: (b: Box) => Promise<T>): Promise<T> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "kioku-codex-")));
  try {
    const person = join(dir, "person");
    const config = join(person, ".codex");
    mkdirSync(config, { recursive: true });
    const installEnv = { KIOKU_INSTALL_DIR: join(dir, "install"), KIOKU_BIN_DIR: join(dir, "bin") };
    ensureLauncher(installDirs(person, installEnv));
    // Installed as the installer installs: the bundle and what the hosts read under versions/1.0.0, current there.
    const version = join(dir, "install", "versions", "1.0.0");
    const skill = join(dir, "install", "current", "plugin", "codex", "skills", "kioku");
    mkdirSync(join(version, "plugin", "codex", "skills", "kioku"), { recursive: true });
    writeFileSync(join(version, "kioku.mjs"), "");
    writeFileSync(join(version, "plugin", "codex", "skills", "kioku", "SKILL.md"), "---\nname: kioku\n---\n");
    symlinkSync(join("versions", "1.0.0"), join(dir, "install", "current"));
    const env = { ...installEnv, PATH: `${join(dir, "bin")}:/usr/bin:/bin` };
    const kioku: Box["kioku"] = async (argv, o = {}) => {
      let raw = "";
      const code = await run(
        argv,
        { stdout: (t) => (raw += t), isTty: false },
        ctx({
          home: join(dir, "kiokuhome"),
          hostHome: person,
          cwd: dir,
          env: { ...env, ...(o.path !== undefined && { PATH: o.path }) },
          version: "1.0.0",
          interactive: o.interactive ?? true,
          ask: async () => o.yes ?? true,
          bundle: o.bundle ?? join(version, "kioku.mjs"),
        }),
      );
      return { code, raw, out: raw.trim() === "" ? raw : JSON.parse(raw) };
    };
    return await fn({ dir, person, config, skill, env, kioku });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const hooksOf = (b: Box) => JSON.parse(readFileSync(join(b.config, "hooks.json"), "utf8"));
const commandsOf = (groups: { hooks: { command: string }[] }[]): string[] =>
  groups.flatMap((g) => g.hooks.map((h) => h.command));

test("Kioku's hooks for Codex call the tool by name with the host, ask for a part's room, and are none of what Codex cannot use (§4.1, §6.2)", () => {
  const hooks = codexHooks();
  assert.equal(CONTEXT_ROOM, SUMMARY_CAP, "a part of the summary fits, whole");
  assert.deepEqual(Object.keys(hooks), [
    "SessionStart",
    "UserPromptSubmit",
    "SubagentStart",
    "PreToolUse",
    "PostToolUse",
  ]);
  const handlers = Object.values(hooks).flatMap((groups) => groups.flatMap((g) => g.hooks));
  for (const h of handlers) {
    const verb = /^kioku hook (\S+) --host codex$/.exec(h.command)?.[1];
    assert.ok(
      verb !== undefined && (VERBS.hook.positional as { choices: readonly string[] }).choices.includes(verb),
      h.command,
    );
    assert.equal(h.type, "command");
  }
  assert.deepEqual(
    handlers.map((h) => [h.command.split(" ")[2], h.additionalContextLimit]),
    [
      ["session-start", 10_000],
      ["session-start-holds", 10_000],
      ["session-start-handoff", 10_000],
      ["user-prompt-submit", 10_000],
      ["subagent-start", 10_000],
      ["pre-tool-path", 10_000],
      ["post-tool-use", undefined],
    ],
  );
  assert.equal(hooks.PreToolUse![0]!.matcher, "apply_patch");
  assert.equal(hooks.PostToolUse![0]!.matcher, "Bash");
});

test("Kioku's hooks go after what Codex's file holds and move nothing of it; one that changed is replaced in its place (§6.2)", () => {
  const added = mergeCodexHooks("hooks.json", theirs(), codexHooks());
  assert.equal(added.changed, true);
  assert.equal(added.held, 0);
  const file = JSON.parse(added.text!);
  assert.deepEqual(Object.keys(file), ["description", "hooks"]);
  assert.deepEqual(
    Object.keys(file.hooks),
    ["SessionStart", "PostToolUse", "Stop", "UserPromptSubmit", "SubagentStart", "PreToolUse"],
    "the events that were there keep their order",
  );
  assert.deepEqual(file.hooks.SessionStart[0], THEIRS.hooks.SessionStart[0], "theirs stays first");
  assert.deepEqual(file.hooks.SessionStart.slice(1), codexHooks().SessionStart);
  assert.deepEqual(file.hooks.PostToolUse, [...THEIRS.hooks.PostToolUse, ...codexHooks().PostToolUse!]);
  assert.deepEqual(file.hooks.Stop, THEIRS.hooks.Stop);
  assert.match(added.text!, /^{\n {4}"description"/, "in the file's own indentation");

  // Again, nothing changes; and a file that does not exist is made.
  assert.deepEqual(
    [
      mergeCodexHooks("hooks.json", added.text, codexHooks()).changed,
      mergeCodexHooks("hooks.json", added.text, codexHooks()).held,
    ],
    [false, 7],
  );
  assert.deepEqual(JSON.parse(mergeCodexHooks("hooks.json", undefined, codexHooks()).text!), { hooks: codexHooks() });

  // A hook of an older Kioku, between two of another tool: replaced where it is, so the one after it keeps its place.
  const older = structuredClone(THEIRS) as any;
  older.hooks.SessionStart = [
    THEIRS.hooks.SessionStart[0],
    { hooks: [{ type: "command", command: "kioku hook session-start --host codex" }] },
    { hooks: [{ type: "command", command: "after ours" }] },
  ];
  const brought = JSON.parse(mergeCodexHooks("hooks.json", JSON.stringify(older), codexHooks()).text!);
  assert.deepEqual(commandsOf(brought.hooks.SessionStart), [
    "other start",
    "kioku hook session-start --host codex",
    "after ours",
    "kioku hook session-start-holds --host codex",
    "kioku hook session-start-handoff --host codex",
  ]);
  assert.equal(brought.hooks.SessionStart[1].hooks[0].timeout, 30, "this version's");

  // Taken out, the file is as it was; one that held Kioku's alone is removed.
  const out = mergeCodexHooks("hooks.json", added.text, {});
  assert.equal(out.text, theirs());
  assert.equal(mergeCodexHooks("hooks.json", JSON.stringify({ hooks: codexHooks() }), {}).text, undefined);
  assert.equal(mergeCodexHooks("hooks.json", theirs(), {}).changed, false);

  for (const bad of ["{not json", "[]", '{"hooks": []}', '{"hooks": {"SessionStart": {}}}'])
    assert.throws(() => mergeCodexHooks("hooks.json", bad, codexHooks()), /not a hooks file Kioku can add to/, bad);
});

test("plugin codex install puts the hooks, the rules file and the skill's link in place, says each first, and is idempotent (§6.2)", () =>
  box(async (b) => {
    writeFileSync(join(b.config, "hooks.json"), theirs());
    writeFileSync(join(b.config, "config.toml"), 'model = "x"\n');
    const link = join(b.person, ".agents/skills/kioku");

    const planned = await b.kioku(["plugin", "codex", "install", "--dry-run"], { interactive: false });
    assert.deepEqual([planned.code, planned.out.status, planned.out.changes.length], [0, "planned", 3], planned.raw);
    assert.match(planned.out.changes[0], /add Kioku's hooks to .*hooks\.json, after what it holds/);
    assert.match(planned.out.changes[1], /write .*rules\/kioku\.rules/);
    assert.match(planned.out.changes[2], /link .*\.agents\/skills\/kioku to the skill beside the tool/);
    assert.equal(readFileSync(join(b.config, "hooks.json"), "utf8"), theirs(), "a dry run changes nothing");
    assert.equal(
      (await b.kioku(["plugin", "codex", "install"], { interactive: false })).out.error.code,
      "needs_terminal",
    );
    const no = await b.kioku(["plugin", "codex", "install"], { yes: false });
    assert.deepEqual([no.code, no.out.status], [1, "cancelled"]);
    assert.equal(existsSync(link), false);

    const r = await b.kioku(["plugin", "codex", "install"]);
    assert.deepEqual([r.code, r.out.host, r.out.status, r.out.changes.length], [0, "codex", "done", 3], r.raw);
    assert.deepEqual(commandsOf(hooksOf(b).hooks.SessionStart)[0], "other start");
    assert.equal(commandsOf(hooksOf(b).hooks.SessionStart).length, 4);
    assert.equal(readFileSync(join(b.config, "rules/kioku.rules"), "utf8"), CODEX_RULES);
    assert.doesNotMatch(
      CODEX_RULES,
      /pattern=\["kioku"\]/,
      "never the tool whole: what sets a machine up is the person's",
    );
    assert.match(CODEX_RULES, /^prefix_rule\(pattern=\["kioku", "page"\], decision="allow"/m);
    assert.match(CODEX_RULES, /^prefix_rule\(pattern=\["kioku", "brain", "log"\], decision="allow"/m);
    assert.doesNotMatch(CODEX_RULES, /"update"|"setup"|"config"|"init"|"plugin"/);
    assert.match(CODEX_RULES, /^prefix_rule\(pattern=\["kioku", "namespace", "add"\], decision="prompt"/m);
    assert.match(CODEX_RULES, /^prefix_rule\(pattern=\["kioku", "--json", "namespace", "add"\], decision="prompt"/m);
    assert.match(CODEX_RULES, /^prefix_rule\(pattern=\["kioku", "namespace", "--json", "add"\], decision="prompt"/m);
    assert.equal(readlinkSync(link), b.skill, "through current, so it follows the tool");
    assert.ok(existsSync(join(link, "SKILL.md")));
    assert.equal(
      readFileSync(join(b.config, "config.toml"), "utf8"),
      'model = "x"\n',
      "Codex's own file is not written",
    );
    const h = codex(b.person, b.env);
    assert.equal(h.integration.plugin.installed(), true);

    const again = await b.kioku(["plugin", "codex", "install"]);
    assert.deepEqual([again.code, again.out.status, again.out.changes], [0, "unchanged", []]);

    // What went missing, or is another version's, is put right alone.
    rmSync(join(b.config, "rules/kioku.rules"));
    rmSync(link);
    symlinkSync(join(b.dir, "elsewhere/codex/skills/kioku"), link);
    const part = await b.kioku(["plugin", "codex", "install", "--dry-run"]);
    assert.equal(part.out.changes.length, 2, part.raw);
    assert.equal((await b.kioku(["plugin", "codex", "install"])).out.status, "done");
    assert.equal(readlinkSync(link), b.skill);
  }));

test("plugin codex install says how the person reviews the hooks, and that kioku is not on the PATH when it is not (§6.2)", () =>
  box(async (b) => {
    const say = async (path?: string): Promise<string> => {
      let text = "";
      await run(
        ["plugin", "codex", "install"],
        { stdout: (t) => (text += t), isTty: true },
        ctx({
          home: join(b.dir, "kiokuhome"),
          hostHome: b.person,
          cwd: b.dir,
          env: { ...b.env, ...(path !== undefined && { PATH: path }) },
          interactive: true,
          ask: async () => true,
          bundle: join(b.dir, "install/versions/1.0.0/kioku.mjs"),
        }),
      );
      return text;
    };
    const on = await say();
    assert.match(on, /kioku plugin codex install will:\n\n {2}add Kioku's hooks to /);
    assert.match(on, /asks you to review Kioku's hooks when it next starts, and runs none until you do/);
    assert.doesNotMatch(on, /not on the PATH/);
    assert.equal((await b.kioku(["plugin", "codex", "uninstall"])).out.status, "done");
    assert.match(
      await say("/usr/bin:/bin"),
      /kioku is not on the PATH, and the hooks call it by name: run kioku setup/,
    );
  }));

test("plugin codex install touches nothing where the hooks file cannot be read, something else stands where the skill goes, or no skill travels with the tool (§6.2)", () =>
  box(async (b) => {
    const link = join(b.person, ".agents/skills/kioku");
    writeFileSync(join(b.config, "hooks.json"), "{not json");
    const unreadable = await b.kioku(["plugin", "codex", "install"]);
    assert.equal(unreadable.out.error.code, "codex_hooks_unreadable");
    assert.equal(existsSync(join(b.config, "rules")), false);
    assert.equal(existsSync(link), false);

    writeFileSync(join(b.config, "hooks.json"), theirs());
    mkdirSync(link, { recursive: true });
    assert.equal((await b.kioku(["plugin", "codex", "install"])).out.error.code, "codex_skill_exists");
    assert.equal(readFileSync(join(b.config, "hooks.json"), "utf8"), theirs());
    rmSync(link, { recursive: true });

    const checkout = await b.kioku(["plugin", "codex", "install"], { bundle: join(b.dir, "elsewhere/kioku.mjs") });
    assert.equal(checkout.out.error.code, "plugin_missing");
    rmSync(join(b.dir, "install/versions/1.0.0/plugin/codex"), { recursive: true });
    const before = await b.kioku(["plugin", "codex", "install"]);
    assert.equal(before.out.error.code, "plugin_missing", "a tool from before Codex's skill travelled with it");
    assert.equal(readFileSync(join(b.config, "hooks.json"), "utf8"), theirs());
  }));

test("plugin codex uninstall takes Kioku's three out and leaves the rest as it was; a hooks file that is a link keeps its link (§6.2)", () =>
  box(async (b) => {
    const link = join(b.person, ".agents/skills/kioku");
    // The person's dotfiles hold the hooks file, and Codex's folder links to it.
    const dotfiles = join(b.dir, "dotfiles");
    mkdirSync(dotfiles);
    writeFileSync(join(dotfiles, "hooks.json"), theirs());
    symlinkSync(join(dotfiles, "hooks.json"), join(b.config, "hooks.json"));
    assert.equal((await b.kioku(["plugin", "codex", "install"])).out.status, "done");
    assert.ok(lstatSync(join(b.config, "hooks.json")).isSymbolicLink(), "written through the link");
    assert.equal(
      commandsOf(JSON.parse(readFileSync(join(dotfiles, "hooks.json"), "utf8")).hooks.SessionStart).length,
      4,
    );

    const planned = await b.kioku(["plugin", "codex", "uninstall", "--dry-run"]);
    assert.deepEqual([planned.out.status, planned.out.changes.length], ["planned", 3]);
    const r = await b.kioku(["plugin", "codex", "uninstall"]);
    assert.deepEqual([r.code, r.out.status], [0, "done"], r.raw);
    assert.equal(readFileSync(join(dotfiles, "hooks.json"), "utf8"), theirs());
    assert.ok(lstatSync(join(b.config, "hooks.json")).isSymbolicLink());
    assert.equal(existsSync(join(b.config, "rules")), false, "the folder the install made goes with its one file");
    assert.throws(() => lstatSync(link));
    assert.equal((await b.kioku(["plugin", "codex", "uninstall"])).out.status, "unchanged");

    // A file that held Kioku's hooks alone goes with them; a skill of the person's own named kioku stays.
    rmSync(join(b.config, "hooks.json"));
    await b.kioku(["plugin", "codex", "install"]);
    rmSync(link);
    mkdirSync(link);
    writeFileSync(join(b.config, "rules/other.rules"), "");
    assert.equal((await b.kioku(["plugin", "codex", "uninstall"])).out.changes.length, 2);
    assert.equal(existsSync(join(b.config, "hooks.json")), false);
    assert.ok(existsSync(join(b.config, "rules/other.rules")), "another tool's rules stay");
    assert.ok(existsSync(link));
  }));

test("doctor says what Codex holds of Kioku: nothing, all three, or which is missing or another version's (§6.2)", () =>
  box(async (b) => {
    const folder = join(b.dir, "install/current/plugin");
    const line = () => {
      const report = runDoctor({
        home: join(b.dir, "kiokuhome"),
        node: "26.5.0",
        pathVar: b.env.PATH,
        gitVersion: () => "2.50.0",
        remoteAnswers: () => true,
        hostHome: b.person,
        env: b.env,
        harnesses: [codex(b.person, b.env)],
        pluginFolder: folder,
      });
      return report.checks.find((c) => c.name === "Codex integration")!;
    };
    assert.match(line().detail, /Codex is on this machine and does not use Kioku/);
    assert.match(line().fix ?? "", /kioku plugin codex install/);
    await b.kioku(["plugin", "codex", "install"]);
    assert.equal(line().state, "ok", JSON.stringify(line()));
    assert.match(line().detail, /hooks, rules file and skill are in place/);
    rmSync(join(b.config, "rules/kioku.rules"));
    const file = hooksOf(b);
    file.hooks.SessionStart[0].hooks[0].timeout = 5;
    writeFileSync(join(b.config, "hooks.json"), JSON.stringify(file));
    assert.notEqual(line().state, "ok");
    assert.match(line().detail, /the rules file of Kioku's is not in place, and the hooks is not this version's/);
  }));

test("doctor and the install say a Codex older than the hooks need, and nothing where no codex answers (§6.3)", () =>
  box(async (b) => {
    const bin = join(b.dir, "fakebin");
    mkdirSync(bin);
    const env = { ...b.env, PATH: `${bin}:${b.env.PATH}` };
    const codexSays = (text: string | undefined) => {
      rmSync(join(bin, "codex"), { force: true });
      if (text !== undefined) writeFileSync(join(bin, "codex"), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    };
    const line = () =>
      runDoctor({
        home: join(b.dir, "kiokuhome"),
        node: "26.5.0",
        pathVar: env.PATH,
        gitVersion: () => "2.50.0",
        remoteAnswers: () => true,
        hostHome: b.person,
        env,
        harnesses: [codex(b.person, env)],
      }).checks.find((c) => c.name === "Codex version");

    assert.equal(line(), undefined, "found by its folder alone: there is no codex to ask");
    codexSays("echo codex-cli 0.166.0");
    assert.equal(line()?.state, "warn");
    assert.match(line()?.detail ?? "", /Codex is 0\.166\.0, and Kioku's hooks are for 0\.174 or later/);
    assert.match(line()?.fix ?? "", /update Codex/);
    for (const fine of ["0.174.0", "0.180.2", "1.0.0"]) {
      codexSays(`echo codex-cli ${fine}`);
      assert.deepEqual([line()?.state, line()?.detail], ["ok", fine]);
    }
    for (const mute of ["echo codex", "exit 3"]) {
      codexSays(mute);
      assert.equal(line(), undefined, mute);
    }

    // The install goes on, and says it after.
    const install = async (): Promise<string> => {
      let text = "";
      await run(
        ["plugin", "codex", "install"],
        { stdout: (t) => (text += t), isTty: true },
        ctx({
          home: join(b.dir, "kiokuhome"),
          hostHome: b.person,
          cwd: b.dir,
          env,
          interactive: true,
          ask: async () => true,
          bundle: join(b.dir, "install/versions/1.0.0/kioku.mjs"),
        }),
      );
      return text;
    };
    codexSays("echo codex-cli 0.166.0");
    assert.match(
      await install(),
      /Installed\..*\nCodex here is 0\.166\.0, and Kioku's hooks are for 0\.174 or later: update Codex\./,
    );
    assert.ok(existsSync(join(b.config, "hooks.json")));
    await b.kioku(["plugin", "codex", "uninstall"]);
    codexSays("echo codex-cli 0.174.0");
    assert.doesNotMatch(await install(), /update Codex/);
  }));

test("Codex's skill is Claude Code's but for how the tool is called there, and travels beside the tool (§6.2)", () => {
  const claude = readFileSync(CLAUDE_SKILL, "utf8");
  const skill = readFileSync(CODEX_SKILL, "utf8");
  assert.equal(skill, codexSkill(claude), "run `pnpm plugin:skill`");
  const body = skill.slice(skill.indexOf("\n---\n") + 5);
  assert.match(skill, /^---\nname: kioku\ndescription: [^\n]{1,1024}\n---\n/, "a name and a description Codex takes");
  assert.ok(body.split(/\s+/).filter(Boolean).length < 2000);
  assert.doesNotMatch(body, /\bids?\b|\.md\b|~\/|\.kioku\//i);
  assert.doesNotMatch(skill, /stdin|heredoc as|<<|allowed-tools|\/kioku-evolve|\/ingest|Bash/);
  assert.match(body, /no heredoc, pipe or redirection/);
  for (const block of body.matchAll(/```bash\n([\s\S]*?)```/g))
    assert.match(block[1]!, /^kioku page save [^\n<|>$`]* --body '[^']*'\n$/, "plain words, the body in --body");
  assert.match(body, /`update <path>[^\n]*in `--body`;/);
  const entries = pluginEntries().map((e: { name: string }) => e.name);
  assert.ok(entries.includes("codex/skills/kioku/SKILL.md"));
  assert.ok(entries.includes("skills/kioku/SKILL.md"));
});
