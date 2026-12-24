import { AGENT_VERBS, NAMESPACE_ADD } from "./agent-verbs.ts";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { userError } from "../core/errors.ts";
import { newerThan, whichOnPath } from "../core/setup/install.ts";

/**
 * How Codex holds Kioku (§6.2): no plugin, which would be a copy that does not follow the tool, but three things in
 * the person's configuration: hooks added to Codex's hooks file, a rules file of Kioku's own, and the skill as a link
 * to the one beside the tool. Everything here reads and writes those files and nothing else of Codex's.
 */

/** Where Codex keeps its configuration: `CODEX_HOME`, else `~/.codex`. */
export const codexConfigDir = (home: string, env: NodeJS.ProcessEnv): string =>
  env.CODEX_HOME?.trim() || join(home, ".codex");

/** The file Codex reads the person's hooks from. */
export const codexHooksPath = (configDir: string): string => join(configDir, "hooks.json");
/** Kioku's own file among Codex's rules. */
export const codexRulesPath = (configDir: string): string => join(configDir, "rules", "kioku.rules");
/** Where Codex looks for the person's skills, whatever its configuration folder is. */
export const codexSkillLink = (person: string): string => join(person, ".agents", "skills", "kioku");
/** Codex's skill in the folder beside the tool, where the release's archive lays it (`scripts/plugin-archive.mjs`). */
export const codexSkillFolder = (pluginFolder: string): string => join(pluginFolder, "codex", "skills", "kioku");

/** The Codex whose hooks are the ones Kioku's answers were written for (§6.3): an older one's are not. */
export const CODEX_MIN_VERSION = "0.174.0";

/**
 * The version of the `codex` on the `PATH`, as `codex --version` says it; undefined where there is none, it does not
 * answer in a few seconds, or what it says holds no version.
 */
export function codexVersion(env: NodeJS.ProcessEnv): string | undefined {
  const codex = whichOnPath("codex", env);
  if (codex === undefined) return undefined;
  const said = spawnSync(codex, ["--version"], { env, encoding: "utf8", timeout: 5_000 });
  return said.status === 0 ? /\b\d+\.\d+\.\d+\S*/.exec(said.stdout)?.[0] : undefined;
}

/** Whether a Codex of `version` is older than the hooks need. */
export const codexTooOld = (version: string): boolean => newerThan(CODEX_MIN_VERSION, version);

/** What a hook of Kioku's is known by in Codex's hooks file: the host it names to the tool. */
export const CODEX_HOST_FLAG = "--host codex";

interface Handler {
  type: "command";
  command: string;
  timeout: number;
  additionalContextLimit?: number;
}
interface Group {
  matcher?: string;
  hooks: Handler[];
}

/**
 * The room a hook's context is given, in Codex's count, tokens (§4.1): Codex keeps what is past its own, lower, in a
 * file, and a part of the summary is `SUMMARY_CAP` characters at most, which are never more tokens than that. A test
 * holds the two together.
 */
export const CONTEXT_ROOM = 10_000;
/** A hook that takes longer than this, in seconds, is left behind by Codex: the session goes on. */
const TIMEOUT = 30;

const calls = (verb: string, context: boolean, matcher?: string): Group => ({
  ...(matcher !== undefined && { matcher }),
  hooks: [
    {
      type: "command",
      // By name: the launcher follows the tool, so a hook does not change when the tool does, and Codex has the
      // person review a hook again only when it changes.
      command: `kioku hook ${verb} ${CODEX_HOST_FLAG}`,
      timeout: TIMEOUT,
      ...(context && { additionalContextLimit: CONTEXT_ROOM }),
    },
  ],
});

/**
 * The hooks Kioku adds to Codex's file, by event, in order. None before a compaction, where a hook has no word, and
 * none before the shell tool: a hook cannot ask, and Codex's rule does (§6.2).
 */
export function codexHooks(): Record<string, Group[]> {
  return {
    SessionStart: [
      calls("session-start", true),
      calls("session-start-holds", true),
      calls("session-start-handoff", true),
    ],
    UserPromptSubmit: [calls("user-prompt-submit", true)],
    SubagentStart: [calls("subagent-start", true)],
    PreToolUse: [calls("pre-tool-path", true, "apply_patch")],
    PostToolUse: [calls("post-tool-use", false, "Bash")],
  };
}

/** Whether a group of a hooks file is one of Kioku's: a handler of it calls `kioku hook … --host codex`. */
function ours(group: unknown): boolean {
  const handlers = (group as { hooks?: unknown } | null)?.hooks;
  return (
    Array.isArray(handlers) &&
    handlers.some((h) => {
      const command = (h as { command?: unknown } | null)?.command;
      return typeof command === "string" && /\bhook \S+/.test(command) && command.includes(CODEX_HOST_FLAG);
    })
  );
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const unreadable = (path: string, why: string) =>
  userError(
    `${path} is not a hooks file Kioku can add to (${why}); nothing was changed. Put it right, or move it away, and run this again`,
    "codex_hooks_unreadable",
  );

/** What a hooks file becomes, and what of Kioku's it held before. */
export interface HooksMerge {
  /** The file's new text; undefined when it would hold nothing, and is removed. */
  text: string | undefined;
  changed: boolean;
  /** How many hooks of Kioku's the file held. */
  held: number;
}

/**
 * Codex's hooks file with `wanted` as Kioku's hooks in it, and none of them for `{}` (§6.2). Codex keeps the person's
 * review of a hook by its place in the file, so nothing that is not Kioku's moves: a hook of Kioku's that is there
 * stays where it is, one that changed is replaced in its place, and a new one goes after what the event holds. Only a
 * hook of Kioku's no longer wanted is taken out. The rest of the file is kept as it was, in its order and its
 * indentation.
 */
export function mergeCodexHooks(path: string, raw: string | undefined, wanted: Record<string, Group[]>): HooksMerge {
  let root: Record<string, unknown> = {};
  if (raw !== undefined && raw.trim() !== "") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw unreadable(path, "it is not JSON");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
      throw unreadable(path, "it is not an object");
    root = parsed as Record<string, unknown>;
  }
  const before = JSON.stringify(root);
  if (root.hooks !== undefined && (root.hooks === null || typeof root.hooks !== "object" || Array.isArray(root.hooks)))
    throw unreadable(path, "its `hooks` is not an object");
  const hooks = { ...((root.hooks as Record<string, unknown> | undefined) ?? {}) };
  let held = 0;
  for (const event of new Set([...Object.keys(hooks), ...Object.keys(wanted)])) {
    const there = hooks[event] ?? [];
    if (!Array.isArray(there)) throw unreadable(path, `its hooks for ${event} are not a list`);
    const want = wanted[event] ?? [];
    let next = 0;
    const kept: unknown[] = [];
    for (const group of there) {
      if (!ours(group)) kept.push(group);
      else {
        held++;
        // In its place, as it is when it did not change; past what is wanted, gone.
        const now = want[next++];
        if (now !== undefined) kept.push(same(group, now) ? group : now);
      }
    }
    kept.push(...want.slice(next));
    if (kept.length > 0) hooks[event] = kept;
    else if (there.length > 0) delete hooks[event];
  }
  if (Object.keys(hooks).length > 0 || root.hooks !== undefined) root.hooks = hooks;
  const changed = JSON.stringify(root) !== before;
  // A file that held Kioku's hooks alone is Kioku's to remove.
  const empty = changed && Object.keys(hooks).length === 0 && Object.keys(root).every((k) => k === "hooks");
  const indent = /\n([ \t]+)"/.exec(raw ?? "")?.[1] ?? "  ";
  return { text: empty ? undefined : `${JSON.stringify(root, null, indent)}\n`, changed, held };
}

/**
 * Codex's rules for Kioku (§6.2). A brain is outside the folder Codex's sandbox lets a command write, so a command
 * that begins with `kioku` and one of the verbs an agent uses (`AGENT_VERBS`) runs outside it without asking: all that
 * saving without a yes needs (§1.1). Any other call of the tool stays in the sandbox, where Codex asks. A namespace is
 * the person's to confirm (§3.2), and a hook of Codex's cannot ask: the last rule has Codex ask.
 */
export const CODEX_RULES = `# Written by Kioku: \`kioku plugin codex install\` writes this file and \`uninstall\` removes it.
# A command that begins with kioku and a verb that reads or writes the memory runs outside Codex's sandbox, which no
# brain is inside, without asking; Codex asks before a namespace is made, which is the person's to confirm.
${AGENT_VERBS.map(
  (v) =>
    `prefix_rule(pattern=[${["kioku", ...v].map((w) => `"${w}"`).join(", ")}], decision="allow", justification="Kioku memory: every read and write goes through the tool")`,
).join("\n")}
${NAMESPACE_ADD.map(
  (words) =>
    `prefix_rule(pattern=[${words.map((w) => `"${w}"`).join(", ")}], decision="prompt", justification="A namespace of the memory is the person's to confirm")`,
).join("\n")}
`;

const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/** Where a link at `path` points, resolved; `"other"` for what is there and is no link; undefined for nothing. */
function linkAt(path: string): string | "other" | undefined {
  try {
    if (!lstatSync(path).isSymbolicLink()) return "other";
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return undefined;
  }
}

/** A link at `path` that is to a skill of Kioku's for Codex, wherever the tool was when it was made. */
const kiokuLink = (path: string): boolean => {
  const to = linkAt(path);
  return to !== undefined && to !== "other" && to.endsWith(join("codex", "skills", "kioku"));
};

/** Write `text` at `path`, whole or not at all, into the file a link there names: a person's dotfiles keep their link. */
function writeWhole(path: string, text: string): void {
  const target = existsSync(path) ? realpathSync(path) : path;
  mkdirSync(dirname(target), { recursive: true });
  const scratch = `${target}.kioku-${process.pid}`;
  writeFileSync(scratch, text);
  renameSync(scratch, target);
}

/** Where the three things are on a machine. */
export interface CodexPlaces {
  /** Codex's configuration folder in effect. */
  configDir: string;
  /** The person's home, where Codex looks for their skills. */
  person: string;
  /** The folder beside the tool that holds what the hosts read (§6.2); undefined for a tool that carries none. */
  pluginFolder: string | undefined;
}

/** What Codex holds of Kioku: each of the three in place and as this tool wants it, there but another's version, or absent. */
export interface CodexHeld {
  hooks: "current" | "other" | "absent";
  rules: "current" | "other" | "absent";
  skill: "current" | "other" | "absent";
}

export function codexHeld(p: CodexPlaces): CodexHeld {
  const hooksPath = codexHooksPath(p.configDir);
  const state = (): CodexHeld["hooks"] => {
    try {
      const merge = mergeCodexHooks(hooksPath, read(hooksPath), codexHooks());
      return merge.held === 0 ? "absent" : merge.changed ? "other" : "current";
    } catch {
      return "absent";
    }
  };
  const rules = read(codexRulesPath(p.configDir));
  const link = linkAt(codexSkillLink(p.person));
  // A tool that carries no folder cannot say where the link should point: a link of Kioku's is taken as it is.
  const linked =
    link === undefined || link === "other"
      ? false
      : p.pluginFolder === undefined
        ? kiokuLink(codexSkillLink(p.person))
        : link === resolve(codexSkillFolder(p.pluginFolder));
  return {
    hooks: state(),
    rules: rules === undefined ? "absent" : rules === CODEX_RULES ? "current" : "other",
    skill: linked ? "current" : link === undefined ? "absent" : "other",
  };
}

/** Whether Codex's hooks file holds hooks of Kioku's: what `installed` means there. */
export function codexHooksInstalled(configDir: string): boolean {
  return read(codexHooksPath(configDir))?.includes(CODEX_HOST_FLAG) === true;
}

/** One thing `install` or `uninstall` does: what it says before, and the doing. */
export interface CodexChange {
  says: string;
  apply: () => void;
}

/**
 * What `kioku plugin codex install` does that is not done (§6.2), in order; refused, before anything changes, where
 * the hooks file cannot be read or something that is not Kioku's stands where the skill goes.
 */
export function codexInstall(p: CodexPlaces & { pluginFolder: string }): CodexChange[] {
  const changes: CodexChange[] = [];
  const hooksPath = codexHooksPath(p.configDir);
  const merge = mergeCodexHooks(hooksPath, read(hooksPath), codexHooks());
  const link = codexSkillLink(p.person);
  const skill = codexSkillFolder(p.pluginFolder);
  const there = linkAt(link);
  if (there === "other")
    throw userError(
      `${link} is there and is not a link of Kioku's; nothing was changed. Move it away and run this again`,
      "codex_skill_exists",
    );
  if (merge.changed && merge.text !== undefined) {
    const text = merge.text;
    changes.push({
      says:
        merge.held === 0
          ? `add Kioku's hooks to ${hooksPath}, after what it holds`
          : `bring Kioku's hooks in ${hooksPath} to this version's, each in its place`,
      apply: () => writeWhole(hooksPath, text),
    });
  }
  const rulesPath = codexRulesPath(p.configDir);
  if (read(rulesPath) !== CODEX_RULES)
    changes.push({
      says: `write ${rulesPath}: the verbs that read and write the memory run outside Codex's sandbox without asking, and Codex asks before kioku namespace add`,
      apply: () => writeWhole(rulesPath, CODEX_RULES),
    });
  if (there !== resolve(skill))
    changes.push({
      says: `link ${link} to the skill beside the tool, ${skill}`,
      apply: () => {
        mkdirSync(dirname(link), { recursive: true });
        rmSync(link, { force: true });
        symlinkSync(skill, link);
      },
    });
  return changes;
}

/** What `kioku plugin codex uninstall` takes out, of what is there (§6.2): Kioku's hooks, its rules file and its link. */
export function codexUninstall(p: Omit<CodexPlaces, "pluginFolder">): CodexChange[] {
  const changes: CodexChange[] = [];
  const hooksPath = codexHooksPath(p.configDir);
  const merge = mergeCodexHooks(hooksPath, read(hooksPath), {});
  if (merge.changed) {
    const text = merge.text;
    // A file that is a link is someone's to keep, a person's dotfiles say: it is emptied, not removed.
    const linked = linkAt(hooksPath) !== "other";
    changes.push({
      says:
        text === undefined && !linked
          ? `remove ${hooksPath}, which holds Kioku's hooks and nothing else`
          : `take Kioku's hooks out of ${hooksPath}, and leave the rest as it is`,
      apply: () => (text === undefined && !linked ? rmSync(hooksPath) : writeWhole(hooksPath, text ?? "{}\n")),
    });
  }
  const rulesPath = codexRulesPath(p.configDir);
  if (existsSync(rulesPath))
    changes.push({
      says: `remove ${rulesPath}`,
      apply: () => {
        rmSync(rulesPath);
        // The folder too, when the install made it and nothing else is in it.
        try {
          rmdirSync(dirname(rulesPath));
        } catch {
          /* it holds another tool's rules */
        }
      },
    });
  const link = codexSkillLink(p.person);
  if (kiokuLink(link)) changes.push({ says: `remove the link ${link}`, apply: () => rmSync(link) });
  return changes;
}
