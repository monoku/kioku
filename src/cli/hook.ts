import { resolve } from "node:path";
import { machineReader, mutes, type MachineConfig } from "../core/config/machine.ts";
import { loadedRow, startHandoff, startHolds, startSession, startSubagent } from "../core/session/start.ts";
import { currentVersion, installDirs, installOrigin, managerCommand, newerThan } from "../core/setup/install.ts";
import { dueForCheck, recordCheck, takeAvailable } from "../core/setup/update.ts";
import { entriesFor, labelled, nextTurn, ownTurn, readJournal, record } from "../core/session/journal.ts";
import { compactInstructions, savedTitles } from "../core/session/compact.ts";
import { followedIn } from "../core/session/followed.ts";
import { attachPages, pagesOfJournal } from "../core/handoff.ts";
import { kiokuCall, soleKiokuCall } from "../core/shell-words.ts";
import { isAgentCall } from "../harness/agent-verbs.ts";
import { jsonLines } from "../core/util.ts";
import { resolveChain } from "../core/config/chain.ts";
import { labelsFor } from "../core/session/labels.ts";
import { recordFollowed, recordSurfaced } from "../core/reads.ts";
import { newVersionPair } from "../core/session/versions.ts";
import { writtenRow } from "../core/session/written.ts";
import type { Recalled } from "../core/session/recall.ts";
import { VERSION } from "../version.ts";
import {
  cmd,
  dim,
  layoutFor,
  messageColor,
  render,
  unmuted,
  type Layout,
  type Message,
} from "../core/session/message.ts";
import { PLUGIN_SKILL } from "../harness/claude-code-integration.ts";
import { DEFAULT_HARNESS, harnessFor, type Harness } from "../harness/index.ts";
import type { NamespaceAdd } from "../harness/harness.ts";
import type { Context, Handler, Outcome } from "./run.ts";
import { personHome } from "./home.ts";
import { parseVerb } from "./args.ts";

/** The adapter the hook speaks to: `--host <id>`, Claude Code when it is not given. */
function harnessOf(args: string[], ctx: Context): Harness {
  return harnessFor(flagsOf(args).host ?? DEFAULT_HARNESS, personHome(ctx), ctx.env);
}

/**
 * What a hook is given besides its verb, as the table declares it: the host it runs in. Read once; a flag it does not
 * know is refused as it comes, before any hook runs, as a usage error.
 */
const flagsOf = (args: string[]) => parseVerb("hook", args, { positionals: false }).values;

/** The machine configuration for one hook, read at most once. */
const machineOf = (ctx: Context): (() => MachineConfig | undefined) => ctx.machine ?? machineReader(ctx.home);

/**
 * A hook never fails a session (§6.2): whatever it did not foresee in what the host gave it ends in no answer, never
 * in an error printed. A call the tool cannot take, an unknown flag or host, is refused before this.
 */
const guarded =
  (hook: (harness: Harness, ctx: Context) => Outcome | undefined | Promise<Outcome | undefined>): Handler =>
  async (args, ctx) => {
    const harness = harnessOf(args, ctx);
    try {
      return await hook(harness, ctx);
    } catch {
      return undefined;
    }
  };

/**
 * The `SessionStart` hook (§4.1, §6.2): one sentence when the machine was never set up; otherwise start `sync` and, once a day, `update` in the background (§6.4), and inject the
 * summary of the chain. Never fails the session: a problem becomes one sentence for the person.
 */
export const sessionStart: Handler = async (args, ctx) => {
  const harness = harnessOf(args, ctx);
  const messages: Message[] = [];
  // What the person sees, as `display` says (§1.2); a configuration that cannot be read shows every message.
  let layout: Layout = layoutOf(undefined, ctx.env);
  let config: MachineConfig | undefined;
  const answer = (summary: string | undefined, said: Message[]) =>
    harness.sessionStartAnswer(
      summary,
      unmuted(said, config?.display?.mute).map((m) => render(m, layout)),
    );
  try {
    config = machineOf(ctx)();
    layout = layoutOf(config, ctx.env);
    const unreachable = harness.persistPath(personHome(ctx), ctx.env);
    if (unreachable !== undefined) messages.push({ level: "warn", head: [unreachable] });
    // Kioku makes no configuration and no brain on its own (§2.3, §6.3): a machine never set up is told how.
    if (config === undefined) {
      return answer(undefined, [
        ...messages,
        {
          level: "warn",
          head: ["not set up on this machine"],
          details: [["run ", cmd("kioku setup"), " in a terminal"]],
          name: "not-set-up",
        },
      ]);
    }
    // Where the installer installed the tool, a newer version is looked for once a day in the background, and the next
    // session says what the look found, once (§6.4); the stamp goes first, so one session looks. Nothing installs it but
    // the person. With the notice muted nothing would use the look, so there is none; a tool installed another way is
    // updated by what installed it, and never looks.
    const dirs = installDirs(personHome(ctx), ctx.env);
    const origin = installOrigin(dirs, ctx.bundle);
    const looks = origin === "installer" && !mutes(config, "update-available");
    if (looks && dueForCheck(ctx.home, ctx.now())) {
      recordCheck(ctx.home, ctx.now());
      ctx.startBackground(["update", "--check"]);
    }
    const running = currentVersion(dirs);
    const available = looks ? takeAvailable(ctx.home) : undefined;
    if (available !== undefined && (running === undefined || newerThan(available, running))) {
      // The only place a session says a version: the newer one, and the one this machine runs (§1.2).
      messages.push({
        head: [`${available} is available`],
        details: [
          [dim(`this machine runs ${running ?? ctx.version ?? VERSION}`)],
          ["run ", cmd("kioku update"), " in a terminal"],
        ],
        name: "update-available",
      });
    }
    // A plugin of another version than the tool: everything runs, and the session says it once for each pair, with the
    // command for the side that is older (§6.2).
    const apart = newVersionPair(ctx.home, ctx.env.KIOKU_PLUGIN_VERSION?.trim() || undefined, ctx.version ?? VERSION);
    if (apart !== undefined) {
      const fix = newerThan(apart.tool, apart.plugin)
        ? `kioku plugin ${harness.id} install`
        : origin === "installer"
          ? "kioku update"
          : (managerCommand(origin) ?? "update Kioku the way it was installed");
      const what = `Kioku ${apart.tool} and its plugin ${apart.plugin} are different versions`;
      messages.push({
        level: "warn",
        head: [what],
        details: [["everything still runs; to bring them together: ", cmd(fix)]],
        name: "plugin-version",
      });
    }
    const input = harness.parseSessionStart(await ctx.stdin());
    const cwd = resolve(input.cwd ?? ctx.cwd);
    const started = await startSession(
      ctx.home,
      config,
      {
        cwd,
        ...(input.source !== undefined && { source: input.source }),
      },
      ctx.now(),
      (dir) => ctx.startBackground(["sync", "--cwd", dir, "--background"]),
    );
    // The person sees which brains the summary loaded (§1.2, §4.1), and the session's journal begins with it (§4.6).
    const labels = labelsFor(ctx.home, cwd, { machine: machineOf(ctx), ours: started.brains });
    // The summary: one row, the history's `summary` on the brand's line (§1.2); the version only when a newer one is.
    const loaded =
      started.summary !== undefined && started.loaded !== undefined
        ? [loadedRow(started.loaded, labels.label, input.source)]
        : [];
    if (started.summary !== undefined && started.loaded !== undefined) {
      // Resumed or compacted, the summary loaded again is a turn of its own, and says why (§4.6).
      if (input.source === "resume" || input.source === "compact") ownTurn(ctx.home, input.sessionId, ctx.now());
      record(
        ctx.home,
        input.sessionId,
        [
          labelled(
            {
              what: "summary",
              arrow: "read",
              brain: started.loaded.brains.join(", "),
              count: started.loaded.pages,
              ...(input.source !== undefined && { source: input.source }),
            },
            labels,
          ),
        ],
        ctx.now(),
      );
    }
    // The summary first, the notices after it (§1.2).
    return answer(started.summary, [...loaded, ...messages, ...started.messages]);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return answer(undefined, [...messages, { level: "error", head: ["could not start"], details: [[dim(why)]] }]);
  }
};

/**
 * The second `SessionStart` hook (§4.1, §6.2): the summary's second part, what the memory holds, with the news since
 * this machine's last session. It runs beside the first and says nothing to the person: the first says what they must
 * see, a machine never set up included. Never fails the session.
 */
export const sessionStartHolds: Handler = guarded(async (harness, ctx) => {
  const config = machineOf(ctx)();
  if (config === undefined) return undefined;
  const input = harness.parseSessionStart(await ctx.stdin());
  const holds = await startHolds(
    ctx.home,
    config,
    { cwd: resolve(input.cwd ?? ctx.cwd), ...(input.source !== undefined && { source: input.source }) },
    ctx.now(),
  );
  return holds === undefined ? undefined : harness.sessionStartAnswer(holds, []);
});

/**
 * The `PreCompact` hook (§1.1, §6.2): asks the host's compaction to keep, under a heading of its own, what the person
 * said that is worth saving and the session did not save, naming what it did save from the journal. The session's next
 * start, compacted, tells the agent to save it (§4.1). Nothing where no brain is loaded, or where the host gives a hook
 * no word in its compaction (§6.2); it never stops a compaction.
 */
export const preCompact: Handler = guarded(async (harness, ctx) => {
  if (harness.compactInstructionsAnswer === undefined) return undefined;
  const config = machineOf(ctx)();
  if (config === undefined) return undefined;
  const input = harness.parsePreCompact(await ctx.stdin());
  const chain = resolveChain(resolve(input.cwd ?? ctx.cwd), config, ctx.home);
  if (!chain.links.some((l) => l.cloned)) return undefined;
  const saved = input.sessionId === undefined ? [] : savedTitles(readJournal(ctx.home, input.sessionId));
  return harness.compactInstructionsAnswer(compactInstructions(saved));
});

/**
 * The `SubagentStart` hook (§4.1, §6.2): a subagent runs no session start, so the Rules of the session's brains, always
 * on, are added to its context here, with how the memory is read and that saving is the session's. Nothing where the
 * brains hold no Rule; no entry of the journal, since it is the session's summary said again.
 */
export const subagentStart: Handler = guarded(async (harness, ctx) => {
  const config = machineOf(ctx)();
  if (config === undefined) return undefined;
  const input = harness.parseSubagentStart(await ctx.stdin());
  const rules = startSubagent(ctx.home, config, resolve(input.cwd ?? ctx.cwd));
  return rules === undefined ? undefined : harness.subagentContextAnswer(rules);
});

/**
 * The third `SessionStart` hook (§4.8, §6.2): the handoff of the session's place, for a session that starts anew, in a
 * part of its own, so that it is given whole and takes no room of the summary's. It says nothing to the person and
 * never fails the session.
 */
export const sessionStartHandoff: Handler = guarded(async (harness, ctx) => {
  const config = machineOf(ctx)();
  if (config === undefined) return undefined;
  const input = harness.parseSessionStart(await ctx.stdin());
  const handoff = startHandoff(
    ctx.home,
    config,
    { cwd: resolve(input.cwd ?? ctx.cwd), ...(input.source !== undefined && { source: input.source }) },
    ctx.now(),
  );
  return handoff === undefined ? undefined : harness.sessionStartAnswer(handoff, []);
});

/** How messages are laid out, as the configuration's `display` and the terminal say (§1.2). */
const layoutOf = (config: MachineConfig | undefined, env: NodeJS.ProcessEnv): Layout =>
  layoutFor(messageColor(config?.display?.color, env));

/**
 * The `PostToolUse` hook (§1.2, §4.6, §6.2): writes what the tool's reading and writing verbs did into the session's
 * journal, from their own answers in the shell tool's output, and answers nothing where the mod draws the call's rows
 * from those entries; where there is no mod, it says each write as its row (§6.2). Unreadable input writes nothing.
 */
export const postToolUse: Handler = guarded(async (harness, ctx) => {
  const result = harness.parseToolResult(await ctx.stdin());
  if (result === undefined) return undefined;
  // Every read and write is an entry of the session's journal (§4.6). It keeps each brain by its key and, beside it,
  // as the person is shown it (§1.2).
  const labels = labelsFor(ctx.home, result.cwd ?? ctx.cwd, { machine: machineOf(ctx) });
  // What a subagent read or wrote says so: its context is its own, and what it opened the session did not (§4.7).
  const entries = entriesFor(result.command, result.output, labels).map((e) => ({
    ...e,
    ...(result.callId !== undefined && { call: result.callId }),
    ...(result.agentId !== undefined && { agent: result.agentId }),
  }));
  // A page opened that a recall named to this session before is that recall followed (§4.5): counted before this
  // opening is in the journal, so that a second opening is not counted again.
  const opened = entries.flatMap((e) =>
    e.what === "opened" && e.brain !== undefined && e.path !== undefined ? [{ brain: e.brain, path: e.path }] : [],
  );
  if (opened.length > 0 && result.sessionId !== undefined) {
    try {
      recordFollowed(ctx.home, ctx.now(), followedIn(readJournal(ctx.home, result.sessionId), opened));
    } catch {
      /* a count is only a count */
    }
  }
  record(ctx.home, result.sessionId, entries, ctx.now());
  // A handoff just left takes the pages its session wrote and opened (§4.8): the tool that left it does not know the
  // session, and this hook does.
  if (result.sessionId !== undefined && kiokuCall(result.command ?? "", "handoff", ["set"]) !== undefined) {
    const left = jsonLines(result.output).find(
      (r) => r.status === "done" && typeof r.folder === "string" && typeof r.at === "string",
    ) as { folder: string; branch?: string | null; at: string } | undefined;
    if (left !== undefined)
      attachPages(
        ctx.home,
        { folder: left.folder, ...(typeof left.branch === "string" && { branch: left.branch }) },
        left.at,
        pagesOfJournal(readJournal(ctx.home, result.sessionId)),
        ctx.now(),
      );
  }
  if (harness.writesSaidAnswer === undefined) return undefined;
  const rows = entries.flatMap((e) => writtenRow(e) ?? []);
  if (rows.length === 0) return undefined;
  const layout = layoutOf(machineOf(ctx)(), ctx.env);
  return harness.writesSaidAnswer(rows.map((row) => render(row, layout)).join("\n"));
});

/**
 * The `PreToolUse` hooks (§6.2). On the skill tool: lets Claude Code load Kioku's own skill without asking, for that
 * skill and no other; a plugin cannot ship allow rules. On the shell, before a verb an agent uses (`AGENT_VERBS`)
 * written as one plain call: lets it run, since the skill's own allowance holds only in the turn that loaded it, and
 * a save comes in any turn. Before `kioku namespace add`: has the host ask the person, with the path and the description, since a namespace is
 * structure and the person confirms each one (§3.2), whatever `display.mute` holds. A host whose hooks can do neither
 * has its own rules ask, and loads a skill through no tool (§6.2): nothing is answered there.
 */
export const preToolUse: Handler = guarded(async (harness, ctx) => {
  const raw = await ctx.stdin();
  const added = harness.parseNamespaceAdd(raw);
  if (added !== undefined) return harness.askAnswer?.(render(namespaceQuestion(added), { color: false }));
  // A verb of the memory, written as one plain call, runs without the person being asked, the skill loaded or not
  // (§6.2): a save in a later turn asks nothing. Any other line is the host's to decide on.
  const command = harness.parseShellCommand?.(raw);
  if (command !== undefined) {
    const words = soleKiokuCall(command);
    return words !== undefined && isAgentCall(words) ? harness.allowVerbAnswer?.() : undefined;
  }
  if (harness.parseSkillUse?.(raw) !== PLUGIN_SKILL) return undefined;
  // Kioku's skill loaded is a read of the session's journal (§4.6).
  record(ctx.home, harness.parseSessionId(raw), [{ what: "skill", arrow: "read" }], ctx.now());
  return harness.allowSkillAnswer?.();
});

/**
 * The `PreToolUse` hook on the host's file tools (§4.7, §6.2): the pages of the project brain that say they are about
 * the file the agent is about to read or change, or about each file a patch changes, are named beside the tool's
 * result, one line each, once a session, as an entry of the journal. It decides nothing about the call, and never
 * fails it.
 */
export const preToolPath: Handler = guarded(async (harness, ctx) => {
  const inputs = harness.parseToolPaths(await ctx.stdin());
  const input = inputs[0];
  if (input === undefined) return undefined;
  const config = machineOf(ctx)();
  if (config === undefined) return undefined;
  const cwd = resolve(input.cwd ?? ctx.cwd);
  // Imported here, as the prompt's recall is: no other hook reaches the index.
  const { recallForPath, recallText, recalledRow } = await import("../core/session/recall.ts");
  // Each file's pages, a page once: the journal that keeps a page from being named twice is written after them all.
  const pages: Recalled[] = [];
  for (const { file } of inputs) {
    const found = await recallForPath(ctx.home, config, {
      cwd,
      file,
      now: ctx.now(),
      ...(input.agentId !== undefined && { agent: input.agentId }),
      ...(input.sessionId !== undefined && { sessionId: input.sessionId }),
    });
    for (const page of found) if (!pages.some((p) => p.brain === page.brain && p.path === page.path)) pages.push(page);
  }
  if (pages.length === 0) return undefined;
  const labels = labelsFor(ctx.home, cwd, { machine: machineOf(ctx) });
  record(
    ctx.home,
    input.sessionId,
    [
      labelled(
        {
          what: "recalled",
          arrow: "read",
          brain: [...new Set(pages.map((p) => p.brain))].join(", "),
          count: pages.length,
          // With each page's id, which the count of §4.5 is kept by: what tells, later, that the session opened it.
          hits: pages.map(({ brain, path, title, id }) => ({ brain, path, title, ...(id !== null && { id }) })),
          by: "path",
          ...(input.agentId !== undefined && { agent: input.agentId }),
        },
        labels,
      ),
    ],
    ctx.now(),
  );
  try {
    recordSurfaced(
      ctx.home,
      ctx.now(),
      pages.map((p) => ({ brain: p.brain, id: p.id })),
      true,
    );
  } catch {
    /* a count is only a count */
  }
  const said = render(recalledRow(pages, labels.label, "path"), layoutOf(config, ctx.env));
  return harness.toolContextAnswer(recallText(pages, "path"), said);
});

/** The question before a namespace is made (§3.2): its path and brain, and its description under it. */
function namespaceQuestion(n: NamespaceAdd): Message {
  const where = n.brain === undefined ? "" : ` in ${n.brain}`;
  return {
    level: "warn",
    head: [`create the namespace ${n.path}${where}?`],
    details: [[n.summary ?? "no description given"]],
  };
}

/**
 * The `UserPromptSubmit` hook (§4.6, §4.7): each prompt is the session's next turn in its journal, and the pages that
 * stand out for it, by meaning or by its words where meaning cannot run, are added to its context, one line each, and are an entry of the journal. It never
 * fails the prompt, and adds nothing past its budget.
 */
export const userPromptSubmit: Handler = guarded(async (harness, ctx) => {
  const input = harness.parseUserPrompt(await ctx.stdin());
  if (input === undefined) return undefined;
  nextTurn(ctx.home, input.sessionId, ctx.now());
  const config = machineOf(ctx)();
  if (config === undefined) return undefined;
  const cwd = resolve(input.cwd ?? ctx.cwd);
  // Imported here, not above: the prompt's hook alone reaches the index and the model (§4.7); the session's start never does.
  const { recallFor, recallText, recalledRow, RECALL_TUNING } = await import("../core/session/recall.ts");
  const { pages, by } = await recallFor(
    ctx.home,
    config,
    { cwd, prompt: input.prompt, now: ctx.now(), ...(input.sessionId !== undefined && { sessionId: input.sessionId }) },
    ctx.semantic,
    ctx.recall ?? RECALL_TUNING,
  );
  if (pages.length === 0) return undefined;
  // What a prompt recalled is a read of the journal, with the pages and never the prompt (§4.6), and counts as surfaced (§4.5).
  const labels = labelsFor(ctx.home, cwd, { machine: machineOf(ctx) });
  const brains = [...new Set(pages.map((p) => p.brain))].join(", ");
  record(
    ctx.home,
    input.sessionId,
    [
      labelled(
        {
          what: "recalled",
          arrow: "read",
          brain: brains,
          count: pages.length,
          // With each page's id, which the count of §4.5 is kept by: what tells, later, that the session opened it.
          hits: pages.map(({ brain, path, title, id }) => ({ brain, path, title, ...(id !== null && { id }) })),
          ...(by !== "meaning" && { by }),
        },
        labels,
      ),
    ],
    ctx.now(),
  );
  try {
    recordSurfaced(
      ctx.home,
      ctx.now(),
      pages.map((p) => ({ brain: p.brain, id: p.id })),
      true,
    );
  } catch {
    /* a count is only a count */
  }
  // The person sees what the agent was given, under their message (§1.2): never muted, as the summary is not.
  const said = render(recalledRow(pages, labels.label, by), layoutOf(config, ctx.env));
  return harness.promptContextAnswer(recallText(pages, by), said);
});
