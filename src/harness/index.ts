import type { OwnedFile } from "../core/brains/owned.ts";
import { userError } from "../core/errors.ts";
import { claudeCode } from "./claude-code.ts";
import { CLAUDE_MD, claudeCodeBrainFiles } from "./claude-code-files.ts";
import { codex } from "./codex.ts";
import type { Harness } from "./harness.ts";
import { newerThan } from "../core/setup/install.ts";

export type {
  Harness,
  HookAnswer,
  HostCheck,
  Integration,
  MarketplaceSource,
  SessionStartInput,
  ToolResult,
} from "./harness.ts";

/** The agent hosts the tool knows, by the id `kioku hook --host` takes: this adapter is the one place that names them (design.md). */
export const HARNESS_IDS = ["claude-code", "codex"] as const;
export type HarnessId = (typeof HARNESS_IDS)[number];

export const DEFAULT_HARNESS = "claude-code";

/** The adapters, one per id. */
const adapters: Record<HarnessId, (home: string, env: NodeJS.ProcessEnv) => Harness> = {
  "claude-code": claudeCode,
  codex,
};

/** What each agent host needs in a brain's folder (§2.7), by the same ids; `AGENTS.md` itself is the core's. */
const brainFiles: Record<HarnessId, (name: string) => OwnedFile[]> = {
  "claude-code": claudeCodeBrainFiles,
  // Codex reads `AGENTS.md`, the core's, and needs nothing beside it.
  codex: () => [],
};

/** The files an agent host keeps at a brain's root (§2.7): Markdown there that is not a page. */
export const hostRootFiles = (): string[] => [CLAUDE_MD];

/**
 * The hosts `kioku plugin <host>` puts the integration into, which `doctor` and `setup` speak of (§6.2): Codex's files
 * are not put in place by the tool yet.
 */
export const PLUGIN_HOSTS = ["claude-code"] as const satisfies readonly HarnessId[];
export type PluginHost = (typeof PLUGIN_HOSTS)[number];

/** `word` as a host id, or the one refusal for a word that is none. */
function knownId<Id extends HarnessId>(word: string, hosts: readonly Id[]): Id {
  if (!(hosts as readonly string[]).includes(word)) {
    throw userError(
      `unknown host "${word}" (the tool knows ${hosts.join(", ")}; \`claude\` means claude-code)`,
      "unknown_host",
    );
  }
  return word as Id;
}

/** A host of `kioku plugin` as a person types it: its id, or `claude` for Claude Code; anything else is refused. */
export const pluginHostOf = (word: string): PluginHost =>
  knownId(word === "claude" ? "claude-code" : word, PLUGIN_HOSTS);

export const harnessFor = (id: string, home: string, env: NodeJS.ProcessEnv): Harness =>
  adapters[knownId(id, HARNESS_IDS)](home, env);

export const allHarnesses = (home: string, env: NodeJS.ProcessEnv): Harness[] =>
  Object.values(adapters).map((make) => make(home, env));

/** The adapters of the hosts `kioku plugin` installs into. */
export const pluginHarnesses = (home: string, env: NodeJS.ProcessEnv): Harness[] =>
  PLUGIN_HOSTS.map((id) => adapters[id](home, env));

/** The files every known agent host needs in a brain's folder, relative to it. */
export const harnessBrainFiles = (name: string): OwnedFile[] =>
  Object.values(brainFiles).flatMap((files) => files(name));

/**
 * The version of the host's Kioku plugin when it is installed and older than `version`, the tool's (§6.2); undefined
 * when there is none, or it is current or newer.
 */
export function pluginBehind(h: Harness, version: string): string | undefined {
  if (!h.integration.plugin.installed()) return undefined;
  const v = h.integration.plugin.version();
  return v !== undefined && newerThan(version, v) ? v : undefined;
}
