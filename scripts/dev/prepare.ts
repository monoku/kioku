/**
 * Point a demo's code repository at this checkout, so a Claude Code session opened there, in the terminal or in the
 * desktop app, runs the plugin's hooks against the bundle of this working tree and the demo's own brains, and never
 * touches `~/.kioku`: builds `lib/kioku.mjs`, writes a `kioku` launcher for it under `<out>/bin`, sets `KIOKU_HOME`,
 * `KIOKU_BIN` and `CLAUDE_CODE_PLUGIN_DIRS` (this checkout's plugin, loaded in place of an installed one) in the
 * `.claude/settings.local.json` of `<out>/app`, with a `SessionStart` hook that puts `<out>/bin` first on the `PATH` of
 * the session's shell, leaving any other key there as it was, and
 * writes a `.mise.toml` in `<out>` so that a terminal anywhere under it (the code repository, a demo brain, the remotes)
 * has the same `KIOKU_HOME` and this launcher first on its `PATH`: `kioku` there is this checkout's, never the installed
 * one against `~/.kioku`. Both say to git that the person is sam, `github.user` (§2.3) and the name and address, added to the
 * person's own git configuration through git's variables, so the demo's story stays sam's whatever that says.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { codexInstall } from "../../src/harness/codex-integration.ts";

/** Who the demo is about: the name git gives the person (§2.3), through the variables that add to git's configuration. */
export const DEMO_USER = "sam";
const GIT_USER = {
  GIT_CONFIG_COUNT: "4",
  GIT_CONFIG_KEY_0: "github.user",
  GIT_CONFIG_VALUE_0: DEMO_USER,
  // The name and address too: an agent that reads the person's own in git takes `sam/brain` for someone else's.
  GIT_CONFIG_KEY_1: "user.name",
  GIT_CONFIG_VALUE_1: "Sam",
  GIT_CONFIG_KEY_2: "user.email",
  GIT_CONFIG_VALUE_2: "sam@northwind.example",
  // Sam has no key: a machine set to sign its commits would sign the demo's with its person's, and a save would wait
  // on that person's signing agent and fail where it does not answer.
  GIT_CONFIG_KEY_3: "commit.gpgsign",
  GIT_CONFIG_VALUE_3: "false",
};

export function prepareSession(root: string, out: string): void {
  const app = join(out, "app");
  // The plugin compares its version with the tool's, so the launcher runs the bundle (which carries package.json's), not the source.
  if (spawnSync("node", [join(root, "scripts/build.mjs")], { stdio: "inherit" }).status !== 0)
    throw new Error("the bundle did not build");
  const launcher = join(out, "bin", "kioku");
  mkdirSync(join(out, "bin"), { recursive: true });
  writeFileSync(launcher, `#!/bin/sh\nexec node "${join(root, "lib/kioku.mjs")}" "$@"\n`);
  chmodSync(launcher, 0o755);

  const settingsPath = join(app, ".claude", "settings.local.json");
  type Hook = { matcher?: string; hooks: { type: string; command: string }[] };
  let settings: { env?: Record<string, string>; hooks?: Record<string, Hook[]> } = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    } catch {
      throw new Error(`${settingsPath} is not JSON; fix or remove it, and run this again`);
    }
  }
  // The plugin too is this checkout's: Claude Code loads the folder for the session, in place of an installed
  // plugin of the same name.
  settings.env = {
    ...settings.env,
    KIOKU_HOME: join(out, ".home"),
    KIOKU_BIN: launcher,
    CLAUDE_CODE_PLUGIN_DIRS: join(root, "plugins", "claude-code"),
    ...GIT_USER,
  };
  // The hooks find the tool by KIOKU_BIN; the agent's own commands, by the PATH, which mise does not set in a session's
  // shell. Claude Code reads the file CLAUDE_ENV_FILE names before each command, so `kioku` there is this checkout's.
  const ENV_HOOK = "# kioku demo";
  const putOnPath: Hook = {
    hooks: [
      {
        type: "command",
        command: `echo 'export PATH="${join(out, "bin")}:$PATH"' >> "$CLAUDE_ENV_FILE" ${ENV_HOOK}`,
      },
    ],
  };
  const others = (settings.hooks?.SessionStart ?? []).filter((h) => !h.hooks.some((c) => c.command.endsWith(ENV_HOOK)));
  settings.hooks = { ...settings.hooks, SessionStart: [...others, putOnPath] };
  mkdirSync(join(app, ".claude"), { recursive: true });
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);

  // mise reads the folders above the one a terminal is in, so one file here covers every folder of the demo.
  const MISE_HEADER = "# Written by pnpm demo:";
  // An earlier demo wrote it in the code repository; `pnpm dev:claude` keeps the folder, so take that one away.
  const old = join(app, ".mise.toml");
  if (existsSync(old) && readFileSync(old, "utf8").startsWith(MISE_HEADER)) rmSync(old);
  writeFileSync(
    join(out, ".mise.toml"),
    [
      `${MISE_HEADER} a terminal under this folder runs this checkout's kioku against the demo's brains (mise trust once).`,
      "[env]",
      `KIOKU_HOME = "${join(out, ".home")}"`,
      `_.path = ["${join(out, "bin")}"]`,
      ...Object.entries(GIT_USER).map(([k, v]) => `${k} = "${v}"`),
      "",
    ].join("\n"),
  );
}

/** What `codex` takes, beside what a call gives it, to run in the demo's code repository as `prepareCodex` left it. */
export interface CodexSession {
  args: string[];
  env: NodeJS.ProcessEnv;
}

/**
 * The same for Codex, after `prepareSession`: writes into `<out>/app` what `kioku plugin codex install` writes into a
 * person's own folders (§6.2), by the same code, the hooks and the rules under `.codex` and the skill's link under
 * `.agents/skills`, to this checkout's `plugins/codex`, and keeps the three out of the repository's `git status`.
 * Nothing of the person's own Codex is written: Codex reads a project's `.codex` only where it trusts the project, and
 * runs a hook only once reviewed, so what is returned gives both for one call, with the environment the hooks and the
 * agent's own commands find this checkout's `kioku` and the demo's home by. The hooks call `kioku` by name: the
 * launcher goes first on the `PATH`, and `KIOKU_BIN` sends an installed `kioku` to it where a shell's profile puts
 * that one first. Whatever says the call comes from Claude Code is taken out, since the eval is run from there too.
 */
export function prepareCodex(root: string, out: string): CodexSession {
  const app = realpathSync(join(out, "app"));
  for (const change of codexInstall({
    configDir: join(app, ".codex"),
    person: app,
    pluginFolder: join(root, "plugins"),
  }))
    change.apply();
  const exclude = join(app, ".git", "info", "exclude");
  const had = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
  const missing = ["/.codex/", "/.agents/"].filter((l) => !had.split("\n").includes(l));
  if (missing.length > 0) {
    mkdirSync(join(app, ".git", "info"), { recursive: true });
    writeFileSync(exclude, `${had}${had === "" || had.endsWith("\n") ? "" : "\n"}${missing.join("\n")}\n`);
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    KIOKU_HOME: join(out, ".home"),
    KIOKU_BIN: join(out, "bin", "kioku"),
    PATH: `${join(out, "bin")}:${process.env.PATH ?? ""}`,
    ...GIT_USER,
  };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return {
    // A `-c` key is cut at every dot, and a path holds some: the table whole, which Codex merges into the person's.
    args: ["--dangerously-bypass-hook-trust", "-c", `projects={${JSON.stringify(app)}={trust_level="trusted"}}`],
    env,
  };
}
