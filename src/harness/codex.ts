import { existsSync } from "node:fs";
import { installDirs, onPath, whichOnPath } from "../core/setup/install.ts";
import {
  CODEX_MIN_VERSION,
  codexConfigDir,
  codexHeld,
  codexHooksInstalled,
  codexTooOld,
  codexVersion,
} from "./codex-integration.ts";
import type { Harness, HookAnswer, HostCheck, ToolPath } from "./harness.ts";
import {
  parseNamespaceAdd,
  parsePreCompact,
  parseSessionId,
  parseSessionStart,
  parseSubagentStart,
  parseToolResult,
  parseUserPrompt,
  promptContextAnswer,
  record,
  sessionStartAnswer,
  subagentContextAnswer,
  toolContextAnswer,
} from "./hook-json.ts";

/** The tool Codex changes files with: one patch, naming each file it adds, updates, deletes or moves. */
const PATCH_TOOL = "apply_patch";
const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/;

/**
 * The files a patch changes (§4.7): Codex has no tool that reads or changes one file, so a pre-tool hook is told the
 * whole patch, as text, in `tool_input.command`. Each file once, in the patch's order; none for any other tool.
 */
export function parsePatchPaths(raw: string): ToolPath[] {
  const r = record(raw);
  if (r === undefined || r.tool_name !== PATCH_TOOL) return [];
  const patch = (r.tool_input as { command?: unknown } | undefined)?.command;
  if (typeof patch !== "string") return [];
  const files = new Set<string>();
  for (const line of patch.split("\n")) {
    const file = PATCH_FILE.exec(line.trimEnd())?.[1]?.trim();
    if (file !== undefined && file !== "") files.add(file);
  }
  return [...files].map((file) => ({
    file,
    ...(typeof r.cwd === "string" && { cwd: r.cwd }),
    ...(typeof r.session_id === "string" && { sessionId: r.session_id }),
    ...(typeof r.agent_id === "string" && r.agent_id !== "" && { agentId: r.agent_id }),
  }));
}

/**
 * Codex draws a hook's system message after words of its own, on their line: the line Claude Code's answer opens with,
 * to stand under them, is taken out.
 */
function onItsLine<A extends HookAnswer | undefined>(answer: A): A {
  const data = answer?.data as { systemMessage?: unknown } | undefined;
  if (answer === undefined || typeof data?.systemMessage !== "string") return answer;
  return { ...answer, data: { ...data, systemMessage: data.systemMessage.replace(/^\n/, "") } };
}

/** The line of `doctor` for what Codex holds of Kioku (§6.2): its hooks, its rules file and its skill's link. */
function heldCheck(configDir: string, person: string, pluginFolder: string | undefined): HostCheck {
  const held = codexHeld({ configDir, person, pluginFolder });
  const name = "Codex integration";
  const words = { hooks: "the hooks", rules: "the rules file", skill: "the skill's link" } as const;
  const parts = Object.keys(words) as (keyof typeof words)[];
  const absent = parts.filter((p) => held[p] === "absent").map((p) => words[p]);
  const other = parts.filter((p) => held[p] === "other").map((p) => words[p]);
  if (absent.length === 0 && other.length === 0)
    return { name, ok: true, detail: `Kioku's hooks, rules file and skill are in place for Codex, in ${configDir}` };
  const list = (items: string[]): string => items.join(items.length > 2 ? ", " : " and ");
  const detail = [
    ...(absent.length > 0 ? [`${list(absent)} of Kioku's ${absent.length > 1 ? "are" : "is"} not in place`] : []),
    ...(other.length > 0 ? [`${list(other)} ${other.length > 1 ? "are" : "is"} not this version's`] : []),
  ].join(", and ");
  return {
    name,
    ok: false,
    detail: `Codex holds Kioku in part: ${detail}`,
    fix: "kioku plugin codex install puts in place what is not",
  };
}

/**
 * The adapter for Codex (§6.2, §6.3). Its hooks speak Claude Code's JSON, so most of it is shared; what Codex has no
 * way to is absent: a hook cannot ask the person, has no word in a compaction, and no tool loads a skill. `env` is the
 * process's: `CODEX_HOME` moves its configuration.
 */
export function codex(home: string, env: NodeJS.ProcessEnv): Harness {
  return {
    id: "codex",
    // What Codex gives the shell its agent runs commands in; a hook's own environment does not have it.
    runsIn: (e) => (e.CODEX_THREAD_ID ?? "") !== "",
    // Set where Codex kept the command in its sandbox, and not where a rule let it out.
    sandboxed: (e) => (e.CODEX_SANDBOX ?? "") !== "",
    name: "Codex",
    configDir: codexConfigDir(home, env),
    parseSessionStart,
    sessionStartAnswer: (summary, messages) => onItsLine(sessionStartAnswer(summary, messages)),
    parseUserPrompt,
    promptContextAnswer: (context, said) => onItsLine(promptContextAnswer(context, said)),
    remindsToSave: true,
    // The shell tool's output is the response itself, whole: Codex keeps none of it aside.
    parseToolResult,
    parsePreCompact,
    parseSubagentStart,
    subagentContextAnswer,
    parseToolPaths: parsePatchPaths,
    toolContextAnswer: (context, said) => onItsLine(toolContextAnswer(context, said)),
    parseSessionId,
    parseNamespaceAdd,
    writesSaidAnswer: (said) => ({ data: { systemMessage: said }, text: said }),
    // Codex gives a hook no way to change the shell tool's `PATH`: the person is told, with what puts it there.
    persistPath: (person, e) =>
      onPath(installDirs(person, e), e.PATH)
        ? undefined
        : "kioku is not on the PATH, so the agent cannot call it: run kioku setup in a terminal",
    integration: {
      found: () => whichOnPath("codex", env) !== undefined || existsSync(codexConfigDir(home, env)),
      plugin: {
        installed: () => codexHooksInstalled(codexConfigDir(home, env)),
        // The hooks call the tool and the skill is a link to the tool's: no version apart from the tool's (§6.2).
        version: () => undefined,
        marketplace: () => undefined,
      },
      held: (pluginFolder) => heldCheck(codexConfigDir(home, env), home, pluginFolder),
    },
    // The version of the Codex on the PATH (§6.3); none said where there is no `codex` to ask.
    checks: () => {
      const version = codexVersion(env);
      if (version === undefined) return [];
      const name = "Codex version";
      return codexTooOld(version)
        ? [
            {
              name,
              ok: false,
              detail: `Codex is ${version}, and Kioku's hooks are for ${minor(CODEX_MIN_VERSION)} or later: they may not run, or not as said`,
              fix: "update Codex the way it was installed",
            },
          ]
        : [{ name, ok: true, detail: version }];
    },
  };
}

/** A version without its last number: `0.174` of `0.174.0`. */
const minor = (version: string): string => version.split(".").slice(0, 2).join(".");
