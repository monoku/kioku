/**
 * What differs between the agents Kioku works with (§6.2, §6.3): the shape of the JSON a hook receives and
 * answers with, how `kioku` gets onto the agent's PATH, and where its plugin is kept. The core works with the
 * neutral data below; an adapter turns it into one agent's format.
 */

/** What a session-start hook is told. */
export interface SessionStartInput {
  cwd?: string;
  /** How the session began: `startup`, `resume`, `clear` or `compact`. */
  source?: string;
  /** The session, for its journal (§4.6). */
  sessionId?: string;
}

/** A namespace the agent is about to make (§3.2): its path, its description and the brain named, as the command gives them. */
export interface NamespaceAdd {
  path: string;
  summary?: string;
  brain?: string;
}

/** What a hook before a compaction is told. */
export interface PreCompactInput {
  cwd?: string;
  sessionId?: string;
}

/** A file one of the host's tools is about to read or change. */
export interface ToolPath {
  file: string;
  cwd?: string;
  sessionId?: string;
  /** The subagent the call is made in, when it is made in one: its context is its own (§4.7). */
  agentId?: string;
}

/** What a prompt-submit hook is told. */
export interface UserPromptInput {
  prompt: string;
  cwd?: string;
  sessionId?: string;
}

/** What a post-tool hook is told about a shell command. Either part is absent when the agent did not send it. */
export interface ToolResult {
  command?: string;
  output: string;
  /** The folder the session runs in, whose chain names the brains (§1.2). */
  cwd?: string;
  /** The session the command ran in, for its count (§1.2). */
  sessionId?: string;
  /** The id the host gave the call, which the journal's entries hold (§4.6). */
  callId?: string;
  /** The subagent the command ran in, when it ran in one: what it read, the session did not (§4.7). */
  agentId?: string;
  /** Where the host kept the whole output when it cut `output` short; read only by the adapter that knows the place. */
  persistedPath?: string;
}

/** A hook's answer: the data for `--json`, and the words printed when stdout is the agent's. */
export interface HookAnswer {
  data: unknown;
  text: string;
}

/** The host's plugin (§6.2): what its own files say is added. */
export interface Integration {
  /** Whether the host is on this machine: its command on the PATH, or its configuration folder. */
  found: () => boolean;
  /** The host's Kioku plugin (§6.2): whether it is installed, the version the host loads, and where it has it from. */
  plugin: {
    installed: () => boolean;
    version: () => string | undefined;
    /** Where the host has the plugin's marketplace from; undefined when it has none. */
    marketplace: () => MarketplaceSource | undefined;
  };
  /**
   * Where the host holds the integration as files of its configuration and no plugin (§6.2): whether each is in place
   * and this tool's, given the folder beside the tool, as one line of `doctor`.
   */
  held?: (pluginFolder: string | undefined) => HostCheck;
}

/** Where a host has the plugin's marketplace from: a folder, read in place (§6.2), a GitHub repository, or else. */
export type MarketplaceSource =
  { kind: "directory"; path: string } | { kind: "github"; repo: string } | { kind: "other"; what: string };

export interface Harness {
  id: string;
  /** Whether a process runs inside this host, from its environment: how the tool tells the agent's writes from a person's (§1.6). */
  runsIn: (env: NodeJS.ProcessEnv) => boolean;
  /**
   * Whether a process runs inside the host's sandbox, where a brain cannot be written (§6.2); absent where the host
   * keeps no command of the agent's in one of its own.
   */
  sandboxed?: (env: NodeJS.ProcessEnv) => boolean;
  /** The host's name for a person. */
  name: string;
  /** The configuration folder this adapter reads and writes (§6.2). */
  configDir: string;
  /** Read the session-start hook's input; anything unreadable counts as nothing. */
  parseSessionStart: (raw: string) => SessionStartInput;
  /** The answer to a session start: the summary as context for the agent, the messages for the person. */
  sessionStartAnswer: (summary: string | undefined, messages: string[]) => HookAnswer | undefined;
  /** Read a shell command's result out of the post-tool hook's input; undefined when it is unreadable. */
  parseToolResult: (raw: string) => ToolResult | undefined;
  /** Read the prompt-submit hook's input; undefined when it is unreadable or holds no prompt. */
  parseUserPrompt: (raw: string) => UserPromptInput | undefined;
  /** The answer to a prompt: `context` added to it for the agent, and what the person is told of it (§4.7, §1.2). */
  promptContextAnswer: (context: string, said?: string) => HookAnswer;
  /** Read the input of the hook that runs before the host compacts a session (§1.1). */
  parsePreCompact: (raw: string) => PreCompactInput;
  /**
   * The answer that asks the host's compaction to keep `instructions` in mind for its summary (§1.1); absent where a
   * hook has no word in it.
   */
  compactInstructionsAnswer?: (instructions: string) => HookAnswer & { raw: true };
  /** Read the folder a subagent starts in, from the hook that runs at its start (§4.1). */
  parseSubagentStart: (raw: string) => { cwd?: string };
  /** The answer that adds `context` to a subagent's context before its first prompt (§4.1). */
  subagentContextAnswer: (context: string) => HookAnswer;
  /** Read the files a pre-tool hook is told a tool is about to read or change: one, or each a patch names; none for any other call. */
  parseToolPaths: (raw: string) => ToolPath[];
  /** The answer that adds `context` beside a tool's result for the agent, and tells the person (§4.7, §1.2); it decides nothing about the call. */
  toolContextAnswer: (context: string, said?: string) => HookAnswer;
  /** Read which skill a skill-load hook is told about; undefined when it is unreadable. Absent where a skill loads through no tool. */
  parseSkillUse?: (raw: string) => string | undefined;
  /** Read the session a hook runs in, for its journal (§4.6); undefined when the input names none. */
  parseSessionId: (raw: string) => string | undefined;
  /** The answer that lets the host load a skill without asking; absent with `parseSkillUse`. */
  allowSkillAnswer?: () => HookAnswer;
  /**
   * The shell command a pre-tool hook is told is about to run, and the answer that lets a verb of the memory run
   * without asking (§6.2); both absent where the host's own rules let it (§6.2).
   */
  parseShellCommand?: (raw: string) => string | undefined;
  allowVerbAnswer?: () => HookAnswer;
  /** Read the `kioku namespace add` a pre-tool hook is told the shell is about to run; undefined for any other command. */
  parseNamespaceAdd: (raw: string) => NamespaceAdd | undefined;
  /**
   * The answer that has the host ask the person before the tool runs, with `reason` as the question (§3.2); absent
   * where a hook cannot ask, and the host's own rules do (§6.2).
   */
  askAnswer?: (reason: string) => HookAnswer;
  /**
   * The answer that tells the person what a call wrote, where no mod draws its rows (§1.2, §6.2): `said`, a line a
   * write. Absent where the mod draws them.
   */
  writesSaidAnswer?: (said: string) => HookAnswer;
  /** Make `kioku` resolve in the agent's shell where the agent has a way to ask for it, given the person's home; a sentence for the person when it cannot and `kioku` is not found. */
  persistPath: (person: string, env: NodeJS.ProcessEnv) => string | undefined;
  integration: Integration;
  /** What else `doctor` checks for this agent, such as whether its own memory is on. */
  checks: () => HostCheck[];
}

/** One more line of `doctor` for an agent: fine, or a warning with what to do. */
export interface HostCheck {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
}
