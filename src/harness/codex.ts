import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { installDirs, onPath, whichOnPath } from "../core/setup/install.ts";
import type { Harness, HookAnswer, ToolPath } from "./harness.ts";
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

/** Where Codex keeps its configuration: `CODEX_HOME`, else `~/.codex`. */
export const codexConfigDir = (home: string, env: NodeJS.ProcessEnv): string =>
  env.CODEX_HOME?.trim() || join(home, ".codex");

/** The file Codex reads the person's hooks from (§6.2). */
export const codexHooksPath = (home: string, env: NodeJS.ProcessEnv): string =>
  join(codexConfigDir(home, env), "hooks.json");

/** What a hook of Kioku's is known by in Codex's hooks file: the host it names to the tool. */
export const CODEX_HOST_FLAG = "--host codex";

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

/** Whether Codex's hooks file holds hooks of Kioku's. */
function hooksInstalled(home: string, env: NodeJS.ProcessEnv): boolean {
  try {
    return readFileSync(codexHooksPath(home, env), "utf8").includes(CODEX_HOST_FLAG);
  } catch {
    return false;
  }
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
        installed: () => hooksInstalled(home, env),
        // The hooks call the tool and the skill is a link to the tool's: no version apart from the tool's (§6.2).
        version: () => undefined,
        marketplace: () => undefined,
      },
    },
    checks: () => [],
  };
}
