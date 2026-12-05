import { spawnSync } from "node:child_process";
import { environmentError, userError } from "../core/errors.ts";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  currentVersion,
  installDirs,
  installOrigin,
  onPath,
  pluginFolder,
  whichOnPath,
} from "../core/setup/install.ts";
import { PLUGIN_MARKETPLACE, PLUGIN_SELECTOR } from "../harness/claude-code-integration.ts";
import {
  CODEX_MIN_VERSION,
  codexInstall,
  codexSkillFolder,
  codexTooOld,
  codexUninstall,
  codexVersion,
  type CodexChange,
} from "../harness/codex-integration.ts";
import { harnessFor, harnessIdOf } from "../harness/index.ts";
import { parseVerb } from "./args.ts";
import { groupHelp, unknownVerb } from "./help.ts";
import { PLAIN } from "./render.ts";
import type { Context, Handler, Outcome } from "./run.ts";
import { personHome } from "./home.ts";
import { requireTerminal } from "./terminal.ts";
import { currentSteps } from "../core/steps.ts";
import { VERSION } from "../version.ts";

/**
 * `kioku plugin <host> install|uninstall [--dry-run]` (§6.2). In Claude Code, the integration as the host's own
 * plugin, added and removed with the host's own commands (`claude plugin …`): the marketplace is the folder beside the
 * tool that holds the plugin, which the host reads in place, and holds nothing else, so `uninstall` removes it with the
 * plugin. In Codex, three things in its configuration, which the tool puts there and takes out itself. Changing the
 * host is the person's, so both ask for a terminal; `--dry-run` only says.
 */
export const runPlugin: Handler = async (args, ctx) => {
  const [host, verb, ...rest] = args;
  if (host === undefined) return groupHelp(ctx.ui ?? PLAIN, "plugin");
  const id = harnessIdOf(host);
  if (verb === undefined) return groupHelp(ctx.ui ?? PLAIN, "plugin", id);
  if (verb !== "install" && verb !== "uninstall") throw unknownVerb(verb);
  return id === "codex" ? changeCodex(verb, rest, ctx) : change(id, verb, rest, ctx);
};

function run(program: string, args: string[], ctx: Context): void {
  const done = spawnSync(program, args, { env: ctx.env, encoding: "utf8" });
  if (done.error !== undefined || done.status !== 0) {
    const why = (done.stderr || done.stdout || done.error?.message || `exit ${done.status}`)
      .trim()
      .split("\n")
      .slice(-3)
      .join(" ");
    throw environmentError(`claude ${args.join(" ")} failed: ${why}`, "plugin_command_failed");
  }
}

/** The tool's version a plugin is held to (§6.2): the one `current` runs, else this build's. */
export const toolVersion = (ctx: Context): string =>
  currentVersion(installDirs(personHome(ctx), ctx.env)) ?? ctx.version ?? VERSION;

async function change(
  id: "claude-code",
  verb: "install" | "uninstall",
  args: string[],
  ctx: Context,
): Promise<Outcome> {
  const parsed = parseVerb(`plugin ${id} ${verb}`, args);
  const dryRun = parsed.values["dry-run"] === true;
  const command = `kioku plugin ${id} ${verb}`;
  if (!dryRun) requireTerminal(ctx, command, "it changes the agent's own plugins, so the agent does not do it");

  const person = personHome(ctx);
  const h = harnessFor(id, person, ctx.env);
  const installed = h.integration.plugin.installed();
  const source = h.integration.plugin.marketplace();

  // The plugin is the folder beside the tool, read in place (§6.2): a marketplace of the same name from elsewhere,
  // an earlier version's on GitHub say, is pointed at it by the same command, and the plugin follows.
  const folder = verb === "install" ? pluginBesideTool(ctx) : undefined;
  const here = source?.kind === "directory" && folder !== undefined && resolve(source.path) === resolve(folder);
  const steps: string[][] =
    verb === "install"
      ? [
          ...(here ? [] : [["plugin", "marketplace", "add", folder!]]),
          ...(installed ? [] : [["plugin", "install", PLUGIN_SELECTOR]]),
        ]
      : [
          ...(installed ? [["plugin", "uninstall", PLUGIN_SELECTOR]] : []),
          ...(source !== undefined ? [["plugin", "marketplace", "remove", PLUGIN_MARKETPLACE]] : []),
        ];
  const commands = steps.map((s) => `claude ${s.join(" ")}`);

  if (steps.length === 0) {
    const text =
      verb === "install"
        ? `${h.name} has the Kioku plugin; nothing to change.`
        : `${h.name} has no Kioku plugin; nothing to remove.`;
    return { data: { host: id, status: "unchanged", commands: [], dryRun }, text };
  }
  const listing = commands.map((c) => `  ${c}`).join("\n");
  if (dryRun) {
    return {
      data: { host: id, status: "planned", commands, dryRun },
      text: `Nothing ${verb === "install" ? "added" : "removed"}. ${command} would:\n\n${listing}\n\nRun it without --dry-run to ${verb}; it asks first.`,
    };
  }
  const claude = whichOnPath("claude", ctx.env);
  if (claude === undefined)
    throw environmentError("`claude` is not on the PATH; Kioku does not install it", "agent_missing");
  if (!ctx.json) ctx.out?.(`${command} will:\n\n${listing}\n\n`);
  const yes = await (ctx.ask ?? (async () => true))(verb === "install" ? "Go ahead?" : "Remove these?");
  if (!yes)
    return {
      data: { host: id, status: "cancelled", commands, dryRun },
      text: verb === "install" ? "Nothing installed." : "Nothing removed.",
      exit: 1,
    };
  for (const s of steps) {
    const shown = `claude ${s.join(" ")}`;
    currentSteps().run({ doing: `Running ${shown}`, done: `Ran ${shown}`, direction: "down" }, () =>
      run(claude, s, ctx),
    );
  }
  const text =
    verb === "install"
      ? installed
        ? `${h.name} reads the Kioku plugin beside the tool from its next session, and follows the tool from then on.`
        : `Installed. ${h.name} uses Kioku from its next session, and its plugin follows the tool from then on.`
      : `Removed. ${h.name} no longer uses Kioku; the brains and the tool stay.`;
  return { data: { host: id, status: "done", commands, dryRun }, text };
}

/**
 * `kioku plugin codex install|uninstall` (§6.2): Kioku's hooks in Codex's hooks file, after what it holds and moving
 * nothing of it, a rules file of Kioku's own, and the skill as a link to the one beside the tool. It says each thing
 * it will do and asks; what is in place already is left as it is.
 */
async function changeCodex(verb: "install" | "uninstall", args: string[], ctx: Context): Promise<Outcome> {
  const id = "codex";
  const parsed = parseVerb(`plugin ${id} ${verb}`, args);
  const dryRun = parsed.values["dry-run"] === true;
  const command = `kioku plugin ${id} ${verb}`;
  if (!dryRun) requireTerminal(ctx, command, "it changes the agent's own configuration, so the agent does not do it");

  const person = personHome(ctx);
  const h = harnessFor(id, person, ctx.env);
  const places = { configDir: h.configDir, person };
  let changes: CodexChange[];
  if (verb === "install") {
    const folder = pluginBesideTool(ctx, "skill");
    if (!existsSync(join(codexSkillFolder(folder), "SKILL.md")))
      throw environmentError(
        `the skill that travels with Kioku for Codex is not in ${codexSkillFolder(folder)}; run the installer again to put it back`,
        "plugin_missing",
      );
    changes = codexInstall({ ...places, pluginFolder: folder });
  } else changes = codexUninstall(places);
  const says = changes.map((c) => c.says);

  if (changes.length === 0) {
    const text =
      verb === "install"
        ? `${h.name} has Kioku's hooks, rules file and skill; nothing to change.`
        : `${h.name} holds nothing of Kioku's; nothing to remove.`;
    return { data: { host: id, status: "unchanged", changes: [], dryRun }, text };
  }
  const listing = says.map((s) => `  ${s}`).join("\n");
  if (dryRun) {
    return {
      data: { host: id, status: "planned", changes: says, dryRun },
      text: `Nothing ${verb === "install" ? "added" : "removed"}. ${command} would:\n\n${listing}\n\nRun it without --dry-run to ${verb}; it asks first.`,
    };
  }
  if (!ctx.json) ctx.out?.(`${command} will:\n\n${listing}\n\n`);
  const yes = await (ctx.ask ?? (async () => true))(verb === "install" ? "Go ahead?" : "Remove these?");
  if (!yes)
    return {
      data: { host: id, status: "cancelled", changes: says, dryRun },
      text: verb === "install" ? "Nothing installed." : "Nothing removed.",
      exit: 1,
    };
  for (const c of changes) c.apply();
  // The hooks call the tool by name (§6.2): where it is not on the PATH, they find nothing to call.
  const reachable = onPath(installDirs(person, ctx.env), ctx.env.PATH);
  // An older Codex is told, and installed into all the same (§6.3): the person may be about to update it.
  const version = verb === "install" ? codexVersion(ctx.env) : undefined;
  const text =
    verb === "install"
      ? [
          `Installed. ${h.name} asks you to review Kioku's hooks when it next starts, and runs none until you do; it uses Kioku from then on, and follows the tool with no command.`,
          ...(reachable
            ? []
            : ["kioku is not on the PATH, and the hooks call it by name: run kioku setup, which puts it there."]),
          ...(version !== undefined && codexTooOld(version)
            ? [
                `Codex here is ${version}, and Kioku's hooks are for ${CODEX_MIN_VERSION.replace(/\.\d+$/, "")} or later: update Codex.`,
              ]
            : []),
        ].join("\n")
      : `Removed. ${h.name} no longer uses Kioku; the brains and the tool stay.`;
  return { data: { host: id, status: "done", changes: says, dryRun }, text };
}

/**
 * The folder that holds the plugin beside the tool that runs (§6.2), when it is there; refused for a tool that carries
 * none, a build a person runs from where they put it, and for one whose folder is missing. For Codex it is where the
 * `skill` is, and there is no plugin to load another way.
 */
function pluginBesideTool(ctx: Context, what: "plugin" | "skill" = "plugin"): string {
  const dirs = installDirs(personHome(ctx), ctx.env);
  const origin = installOrigin(dirs, ctx.bundle);
  const folder = pluginFolder(dirs, origin, ctx.bundle);
  if (folder === undefined)
    throw userError(
      what === "skill"
        ? "this Kioku was not installed by its installer or Homebrew, so no skill travels with it for Codex to be linked to; install Kioku with one of them"
        : "this Kioku was not installed by its installer or Homebrew, so no plugin travels with it; install Kioku with one of them, or load plugins/claude-code from a checkout with claude --plugin-dir",
      "plugin_missing",
    );
  if (what === "plugin" && !existsSync(join(folder, ".claude-plugin", "marketplace.json")))
    throw environmentError(
      `the plugin that travels with Kioku is not in ${folder}; run the installer again to put it back`,
      "plugin_missing",
    );
  return folder;
}
