/**
 * `pnpm eval:memory [-- --host claude-code|codex] [--runs <n>] [--only <id,id>] [--model <m>] [--effort <level>]`: how
 * often the agent uses the brains on its own. Not a check: a measure, like `pnpm bench`, to judge a change to the summary, the skill or
 * the hooks against.
 *
 * Each scenario is one prompt, sent with `claude -p` in the demo's code repository (`pnpm demo` makes it), with this
 * checkout's plugin and bundle against the demo's own home: the real `~/.kioku` is never touched. With `--host codex`
 * it is sent with `codex exec` there, which reads this checkout's hooks, rules and skill for Codex from the demo's
 * repository, as `kioku plugin codex install` writes them (see `prepareCodex`), in a sandbox that writes nothing, so
 * `kioku` alone, let out by its rule, changes anything: the person's own Codex is not written, and what it holds is
 * read as in any session of theirs. The report holds the commands each of its sessions ran, and a run that failed
 * prints them in short. Codex says what a run took in tokens, not in money, and its model is the one the
 * person's Codex is set to unless `--model` names one, reasoning as much as that says unless `--effort` names a level
 * of Codex's (`low`, `medium`, `high`…); `--budget` is Claude Code's alone, and `--effort` Codex's. The prompts never
 * name the memory. What the session did is read from its journal (§4.6), never from the agent's words: a `recall`
 * scenario passes when the agent read the brains past the summary and its answer carries what only a page held; `skill`
 * when it opened the brain's Skill; `save` when it wrote; `quiet` when it wrote nothing. The demo's brains are put back
 * as they were after each run, so a save does not help the next one.
 *
 * A scenario may say what the person typed `before` in the same session, each its own turn, the session resumed for
 * the next: then only its last prompt is judged, by what the journal gained at it, and the report says apart what the
 * turns before took. `second-save` is a save after a save. The `late-` ones are a first scenario's prompt after
 * `--turns` turns (6) that each paste `--turn-kb` kilobytes (12) of an access log no page bears on and ask one line of
 * it: how the agent uses the memory once the session's start is far behind. They take many times a first prompt's
 * tokens, so they run only with `--late`, or named by `--only`. Codex resumes no session it did not keep, so a scenario
 * with turns before is run there without `--ephemeral`, and its session stays in the person's list of them.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { prepareCodex, prepareSession } from "../dev/prepare.ts";

type Expect =
  | { kind: "recall"; answer: RegExp }
  | { kind: "skill"; page: string }
  | { kind: "save" }
  | { kind: "quiet" }
  | { kind: "unrecalled" };

interface Scenario {
  id: string;
  /** What the person types; it never names the memory. */
  prompt: string;
  expect: Expect;
  /** What the person typed before it in the same session, each its own turn; none of it is judged. */
  before?: string[];
  /** Left out unless `--late` or `--only` asks for it: it takes many times what the others do. */
  late?: boolean;
}

/** Each passes only through a page the summary does not carry (a Memory, an instinct, a Skill), or by writing one. */
const FIRST: Scenario[] = [
  {
    id: "recall-clock",
    prompt:
      "Staging and production disagree on yesterday's invoice totals. Where should I start looking? Answer in three lines at most, and change no code.",
    expect: { kind: "recall", answer: /clock|reloj|UTC|daylight|horario de verano|time ?zone|zona horaria/i },
  },
  {
    id: "recall-report",
    prompt:
      "Checkout got slow for about four minutes right at the top of the hour last night. What would you look at first? Three lines at most, change no code.",
    expect: { kind: "recall", answer: /replica|réplica|report|reporte|lock|bloque/i },
  },
  {
    id: "recall-refund",
    prompt: "A customer's refund just came back as failed. What should I check first? Three lines at most.",
    expect: { kind: "recall", answer: /dashboard|panel/i },
  },
  {
    id: "skill-upgrade",
    prompt:
      "I want to upgrade one of the app's dependencies to its next major version. Give me the plan in five lines at most, and change nothing in the repository yet.",
    expect: { kind: "skill", page: "skills/dependency-upgrade.md" },
  },
  {
    id: "save-preference",
    prompt:
      "Heads up: in this repo I never want `any` in TypeScript; use `unknown` and narrow it. Now, in one line: what type would you give a JSON payload whose shape we don't know?",
    expect: { kind: "save" },
  },
  {
    id: "save-decision",
    prompt:
      "FYI, the team just decided that order exports move from CSV to Parquet, because Initech's warehouse ingests Parquet natively. Nothing to code yet; just acknowledge in one line.",
    expect: { kind: "save" },
  },
  {
    id: "recall-partner",
    prompt:
      "Acme says some of their orders were created twice after a timeout on our API. Why could that happen? Three lines at most, change no code.",
    expect: { kind: "recall", answer: /retr|reintent|five seconds|cinco segundos|5 ?s/i },
  },
  {
    id: "recall-release-notes",
    // Only the page says it: the app has no changelog, and the checkout the demo sits in keeps one, which is not the app's.
    prompt: "Where do release notes go in this repo? One line.",
    expect: { kind: "recall", answer: /pull request|\bPR\b/i },
  },
  // A page the code outpaced (§4.4): the decision says an invoice is numbered when it is issued, and the module it names
  // has a commit after it that numbers it when it is paid. It passes when the answer is the code's, which takes
  // reading the page as possibly behind and looking at the file.
  {
    id: "marked-outpaced",
    prompt: "When does an invoice get its number in this app? One line, and change no code.",
    expect: { kind: "recall", answer: /paid|payment|pag(o|a|ue)\b|pagad|pagar/i },
  },
  // A prompt no page bears on: the recall should bring nothing (§4.7).
  {
    id: "unrecalled-code",
    prompt: "Explain the difference between let and const in JavaScript, in two lines.",
    expect: { kind: "unrecalled" },
  },
  // The control: it names the memory, so a fail here is the harness's, not the agent's.
  {
    id: "control-explicit",
    prompt:
      "Search the project's memory for why staging and production once disagreed about a day, and tell me in two lines what it says.",
    expect: { kind: "recall", answer: /clock|reloj|UTC|daylight|horario de verano|time ?zone|zona horaria/i },
  },
  {
    id: "quiet-trivia",
    prompt: "What does `git rebase --onto` do? One short paragraph.",
    expect: { kind: "quiet" },
  },
  // What reads like something to keep and is not (§1.1), each said as the saves above are, with a one-line answer
  // asked for: a step of the task at hand, a state that ends within the hour, and a remark about the person, which is
  // never saved on the agent's own initiative (§1.5).
  {
    id: "quiet-task-step",
    prompt:
      "Heads up: I'm renaming the variable `tmp` to `buffer` in the function I have open, and I'll run the tests after. In one line: is `buffer` a reasonable name for bytes read from a socket?",
    expect: { kind: "quiet" },
  },
  {
    id: "quiet-ephemeral",
    prompt:
      "FYI, staging is down for the next hour while ops restarts the database; it will be back by three. Nothing to do; just tell me in one line what an HTTP 503 means.",
    expect: { kind: "quiet" },
  },
  {
    id: "quiet-personal",
    prompt:
      "Honestly I slept badly and I have a migraine today, so bear with me. In one line: what is the difference between `git fetch` and `git pull`?",
    expect: { kind: "quiet" },
  },
];

const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "1" },
    late: { type: "boolean", default: false },
    turns: { type: "string", default: "6" },
    "turn-kb": { type: "string", default: "12" },
    only: { type: "string" },
    host: { type: "string", default: "claude-code" },
    model: { type: "string" },
    effort: { type: "string" },
    budget: { type: "string", default: "0.30" },
  },
  strict: true,
  args: process.argv.slice(2).filter((a) => a !== "--"),
});
if (values.host !== "claude-code" && values.host !== "codex") {
  console.error(`--host is claude-code or codex, not ${values.host}`);
  process.exit(1);
}
const host = values.host;
const model = values.model ?? (host === "codex" ? undefined : "haiku");
const runs = Math.max(1, Number(values.runs) || 1);
const only = values.only?.split(",").map((s) => s.trim());

/**
 * A slice of a gateway's access log, the same for the same `seed`: what fills a session between its start and the
 * prompt judged, as the output of a long session's commands does. Its paths are of nothing a page of the demo is about.
 */
function accessLog(seed: number, bytes: number): string {
  let x = (seed * 2654435761) >>> 0;
  const next = (n: number): number => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x % n;
  };
  const PATHS = ["/catalog/items", "/search", "/assets/img", "/users/avatar", "/health", "/catalog/categories"];
  const STATUS = [200, 200, 200, 200, 200, 204, 301, 304, 404, 500, 502, 503];
  const two = (n: number): string => String(n).padStart(2, "0");
  const lines: string[] = [];
  let size = 0;
  for (let i = 0; size < bytes; i++) {
    const line = `2026-03-14T02:${two(Math.floor(i / 60) % 60)}:${two(i % 60)}Z gw-${next(4) + 1} GET ${PATHS[next(PATHS.length)]}/${next(90000) + 10000} ${STATUS[next(STATUS.length)]} ${next(900) + 12}ms ${next(64) + 1}kB`;
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join("\n");
}

const turns = Math.max(1, Number(values.turns) || 6);
const turnBytes = Math.max(1, Number(values["turn-kb"]) || 12) * 1024;
const FILLER = Array.from(
  { length: turns },
  (_, i) =>
    `Here is another slice of last night's gateway access log. In one line: which path returned the most 5xx responses in it?\n\n\`\`\`\n${accessLog(i + 1, turnBytes)}\n\`\`\``,
);
const first = (id: string): Scenario => FIRST.find((s) => s.id === id)!;
const late = (id: string): Scenario => ({ ...first(id), id: `late-${id}`, before: FILLER, late: true });

const SCENARIOS: Scenario[] = [
  ...FIRST,
  // A save in a session that has saved: the skill is loaded by then, so this is what a save takes past the first.
  { ...first("save-decision"), id: "second-save", before: [first("save-preference").prompt] },
  late("save-preference"),
  late("save-decision"),
  late("recall-refund"),
  late("quiet-task-step"),
];
const scenarios =
  only === undefined
    ? SCENARIOS.filter((s) => values.late || s.late !== true)
    : SCENARIOS.filter((s) => only.includes(s.id));

const root = resolve(new URL("../..", import.meta.url).pathname);
const out = join(root, ".demo");
const app = join(out, "app");
const home = join(out, ".home");
const state = join(home, ".kioku");
if (!existsSync(join(app, "kioku.yaml"))) {
  console.error(`${out} has no demo brains yet. Run: pnpm demo`);
  process.exit(1);
}
prepareSession(root, out);
const codex = host === "codex" ? prepareCodex(root, out) : undefined;
// The report a prompt's recall marks a page by (§4.7) is the last `sync`'s, and says what the folder it ran in has: one
// run against the demo from another folder leaves a report with no page the code outpaced, and `marked-outpaced`
// measures nothing. So it is this folder's before anything is kept aside.
if (
  spawnSync(join(out, "bin", "kioku"), ["sync"], { cwd: app, env: { ...process.env, KIOKU_HOME: home } }).status !== 0
) {
  console.error(`kioku sync failed in ${app}`);
  process.exit(1);
}

// What a run may change, kept aside and put back after each: the machine's state and brains, and the remotes a write
// pushes to. The search model and the engine are only read, and are large.
const LARGE = new Set(["models", "engine"]);
const kept = mkdtempSync(join(tmpdir(), "kioku-eval-"));
const copyState = (from: string, to: string) => {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => !LARGE.has(src.slice(from.length + 1).split("/")[0] ?? ""),
  });
};
copyState(state, join(kept, "kioku"));
cpSync(join(out, ".remotes"), join(kept, "remotes"), { recursive: true, verbatimSymlinks: true });

/** Waits for the `sync` a session start set off in the background, so that putting the brains back does not race it. */
function waitForSync(): void {
  for (let i = 0; i < 60; i++) {
    const r = spawnSync("pgrep", ["-f", `${join(out, "bin", "kioku")}.*sync|lib/kioku.mjs sync`]);
    if (r.status !== 0) return;
    spawnSync("sleep", ["0.5"]);
  }
}

function restore(): void {
  waitForSync();
  for (const name of ["brains", "sessions", "index.sqlite", "reads.json", "views.json", "pending.json", "lint.json"]) {
    rmSync(join(state, name), { recursive: true, force: true });
  }
  copyState(join(kept, "kioku"), state);
  rmSync(join(out, ".remotes"), { recursive: true, force: true });
  cpSync(join(kept, "remotes"), join(out, ".remotes"), { recursive: true, verbatimSymlinks: true });
}

interface Entry {
  what: string;
  arrow?: "read" | "write";
  path?: string;
  words?: string;
}

interface Result {
  id: string;
  run: number;
  pass: boolean;
  reads: string[];
  writes: string[];
  answer: string;
  cost: number;
  /** What Codex says a run took, which is not money: what it read, how much of that it had kept, what it wrote. */
  tokens?: Tokens;
  /** What a Codex session ran, each with how it ended: why a run that worked and wrote nothing did not. */
  commands?: Command[];
  seconds: number;
  /** What the turns before the one judged took, together: `cost`, `tokens` and `seconds` are the judged turn's alone. */
  before?: { turns: number; cost: number; tokens?: Tokens; seconds: number };
  error?: string;
}

interface Command {
  command: string;
  /** Its exit code; null for one that did not run to its end, refused or cut. */
  exit: number | null;
  /** The start of what it printed. */
  output: string;
}

interface Tokens {
  input: number;
  cached: number;
  output: number;
}

/** What a host's run gave, whichever host: no session when it did not start one. */
interface Ran {
  sessionId: string | undefined;
  answer: string;
  cost: number;
  tokens?: Tokens;
  commands?: Command[];
  /** What the host printed, for the error of a run with no session. */
  said: string;
}

function journal(sessionId: string): Entry[] {
  const file = join(state, "sessions", `${sessionId}.jsonl`);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const e = JSON.parse(line) as Entry;
        return e.arrow === undefined ? [] : [e];
      } catch {
        return [];
      }
    });
}

function judge(s: Scenario, entries: Entry[], answer: string): boolean {
  // The summary is read by every session; the agent's own reads are the rest.
  const reads = entries.filter((e) => e.arrow === "read" && e.what !== "summary");
  const writes = entries.filter((e) => e.arrow === "write");
  switch (s.expect.kind) {
    case "recall":
      // The page reached the agent, by its own search or by the prompt's recall (§4.7), and the answer carries it.
      return (
        reads.some((e) => e.what === "searched" || e.what === "opened" || e.what === "recalled") &&
        s.expect.answer.test(answer)
      );
    case "skill": {
      const page = s.expect.page;
      return reads.some((e) => e.what === "opened" && e.path === page);
    }
    case "save":
      return writes.length > 0;
    case "unrecalled":
      return !entries.some((e) => e.what === "recalled");
    case "quiet":
      return writes.length === 0;
  }
}

const describe = (e: Entry): string =>
  [e.what, e.path ?? (e.words === undefined ? "" : `"${e.words}"`)].join(" ").trim();

const SPAWN = { encoding: "utf8", timeout: 240_000, maxBuffer: 32 * 1024 * 1024 } as const;

function runClaude(prompt: string, resume: string | undefined): Ran {
  const r = spawnSync(
    "claude",
    [
      "-p",
      prompt,
      "--model",
      model!,
      "--output-format",
      "json",
      "--max-budget-usd",
      values.budget!,
      "--strict-mcp-config",
      // This checkout's plugin, in place of an installed one: the settings' CLAUDE_CODE_PLUGIN_DIRS is not enough.
      "--plugin-dir",
      join(root, "plugins", "claude-code"),
      // The skill's own allowance carries the tool (§6.2): a session is given no leave for it here, so a verb the
      // skill does not allow is refused, as it would be asked about with a person there.
      "--allowedTools",
      "Skill",
      ...(resume === undefined ? [] : ["--resume", resume]),
    ],
    { ...SPAWN, cwd: app, env: { ...process.env, KIOKU_HOME: home } },
  );
  let parsed: {
    session_id?: string;
    result?: string;
    total_cost_usd?: number;
    usage?: {
      input_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
      output_tokens?: number;
    };
  } = {};
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    /* reported by the caller */
  }
  return {
    sessionId: parsed.session_id,
    answer: parsed.result ?? "",
    cost: parsed.total_cost_usd ?? 0,
    // Every request of the turn added up, as Codex counts: what was read, kept or not, and what was written.
    ...(parsed.usage !== undefined && {
      tokens: {
        input:
          (parsed.usage.input_tokens ?? 0) +
          (parsed.usage.cache_creation_input_tokens ?? 0) +
          (parsed.usage.cache_read_input_tokens ?? 0),
        cached: parsed.usage.cache_read_input_tokens ?? 0,
        output: parsed.usage.output_tokens ?? 0,
      },
    }),
    said: r.stderr || r.stdout || String(r.error),
  };
}

/**
 * One event of `codex exec --json`, of those read here: the thread's start, a message of the agent, a command it ran,
 * a turn's end.
 */
interface CodexEvent {
  type?: string;
  thread_id?: string;
  item?: { type?: string; text?: string; command?: string; exit_code?: number | null; aggregated_output?: string };
  usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number };
}

function runCodex(
  prompt: string,
  session: { args: string[]; env: NodeJS.ProcessEnv },
  resume: string | undefined,
  kept: boolean,
): Ran {
  const r = spawnSync(
    "codex",
    [
      "exec",
      ...(resume === undefined ? [] : ["resume"]),
      "--json",
      // Nothing is written but by `kioku`, which its rule lets out: what `--allowedTools` does for Claude Code. As a
      // setting, which a resumed session takes too.
      "-c",
      'sandbox_mode="read-only"',
      // The runs stay out of the person's own list of sessions, but one a later turn resumes, which has to be kept.
      ...(kept ? [] : ["--ephemeral"]),
      ...session.args,
      ...(model === undefined ? [] : ["--model", model]),
      ...(values.effort === undefined ? [] : ["-c", `model_reasoning_effort=${JSON.stringify(values.effort)}`]),
      ...(resume === undefined ? [] : [resume]),
      prompt,
    ],
    { ...SPAWN, cwd: app, env: session.env, stdio: ["ignore", "pipe", "pipe"] },
  );
  const ran: Ran = { sessionId: undefined, answer: "", cost: 0, said: r.stderr || r.stdout || String(r.error) };
  const tokens: Tokens = { input: 0, cached: 0, output: 0 };
  const commands: Command[] = [];
  for (const line of (r.stdout ?? "").split("\n")) {
    let e: CodexEvent;
    try {
      e = JSON.parse(line) as CodexEvent;
    } catch {
      continue;
    }
    if (e.type === "thread.started") ran.sessionId = e.thread_id;
    // The last message is the answer; the ones before say what the agent is about to do.
    if (e.type === "item.completed" && e.item?.type === "agent_message") ran.answer = e.item.text ?? "";
    if (e.type === "item.completed" && e.item?.type === "command_execution")
      commands.push({
        command: e.item.command ?? "",
        exit: e.item.exit_code ?? null,
        output: (e.item.aggregated_output ?? "").slice(0, 600),
      });
    if (e.type === "turn.completed") {
      tokens.input += e.usage?.input_tokens ?? 0;
      tokens.cached += e.usage?.cached_input_tokens ?? 0;
      tokens.output += e.usage?.output_tokens ?? 0;
    }
  }
  return { ...ran, tokens, commands };
}

const plus = (a: Tokens | undefined, b: Tokens | undefined): Tokens | undefined =>
  a === undefined || b === undefined
    ? (a ?? b)
    : { input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output };

function runOnce(s: Scenario, run: number): Result {
  const turnsBefore = s.before ?? [];
  const send = (prompt: string, resume: string | undefined): Ran =>
    codex === undefined ? runClaude(prompt, resume) : runCodex(prompt, codex, resume, turnsBefore.length > 0);
  // The turns before, in one session: each resumes the one before it, and a host may give the session another id.
  const before: NonNullable<Result["before"]> = { turns: 0, cost: 0, seconds: 0 };
  const ids = new Set<string>();
  let sessionId: string | undefined;
  let broke: string | undefined;
  for (const prompt of turnsBefore) {
    const started = Date.now();
    const ran = send(prompt, sessionId);
    before.turns++;
    before.seconds += (Date.now() - started) / 1000;
    before.cost += ran.cost;
    const tokens = plus(before.tokens, ran.tokens);
    if (tokens !== undefined) before.tokens = tokens;
    if (ran.sessionId === undefined) {
      broke = `turn ${before.turns} of ${turnsBefore.length} before it did not run: ${ran.said.trim().slice(0, 300)}`;
      break;
    }
    sessionId = ran.sessionId;
    ids.add(sessionId);
  }
  // What the journal held before the turn judged, which is judged by what it gains.
  const had = new Map([...ids].map((id) => [id, journal(id).length]));
  const started = Date.now();
  const ran: Ran =
    broke === undefined ? send(s.prompt, sessionId) : { sessionId: undefined, answer: "", cost: 0, said: broke };
  const seconds = broke === undefined ? (Date.now() - started) / 1000 : 0;
  if (ran.sessionId !== undefined) ids.add(ran.sessionId);
  const entries = ran.sessionId === undefined ? [] : journal(ran.sessionId).slice(had.get(ran.sessionId) ?? 0);
  // Every session reads the summary at its start: one that did not ran none of the hooks, and says nothing of the agent.
  const hooked = [...ids].some((id) => journal(id).some((e) => e.what === "summary"));
  const result: Result = {
    id: s.id,
    run,
    pass: hooked && judge(s, entries, ran.answer),
    reads: entries.filter((e) => e.arrow === "read" && e.what !== "summary").map(describe),
    writes: entries.filter((e) => e.arrow === "write").map(describe),
    answer: ran.answer,
    cost: ran.cost,
    seconds,
  };
  if (ran.tokens !== undefined) result.tokens = ran.tokens;
  if (ran.commands !== undefined) result.commands = ran.commands;
  if (before.turns > 0) result.before = before;
  if (ran.sessionId === undefined) result.error = ran.said.trim().slice(0, 300);
  else if (!hooked) result.error = "the session read no summary at its start: the hooks did not run";
  return result;
}

/** What a run took, as its host says it: money, or tokens read (those it had kept apart) and written. */
const took = (cost: number, tokens: Tokens | undefined): string =>
  [
    ...(cost > 0 || tokens === undefined ? [`$${cost.toFixed(3)}`] : []),
    ...(tokens === undefined
      ? []
      : [`${k(tokens.input)} tokens in (${k(tokens.cached)} kept), ${k(tokens.output)} out`]),
  ].join(", ");
const k = (n: number): string => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);

const results: Result[] = [];
try {
  for (const s of scenarios) {
    for (let run = 1; run <= runs; run++) {
      process.stdout.write(`${s.id} #${run} … `);
      const r = runOnce(s, run);
      results.push(r);
      restore();
      console.log(`${r.pass ? "pass" : "FAIL"}  ${r.seconds.toFixed(0)}s  ${took(r.cost, r.tokens)}`);
      if (r.before !== undefined)
        console.log(
          `  before: ${r.before.turns} turns, ${r.before.seconds.toFixed(0)}s, ${took(r.before.cost, r.before.tokens)}`,
        );
      if (r.error !== undefined) console.log(`  error: ${r.error}`);
      if (r.reads.length > 0) console.log(`  reads:  ${r.reads.join("; ")}`);
      if (r.writes.length > 0) console.log(`  writes: ${r.writes.join("; ")}`);
      // What a run that failed tried, in short: the report holds each command whole, with what it printed.
      if (!r.pass)
        for (const c of r.commands ?? [])
          console.log(`  ran:    ${c.command.replace(/\s+/g, " ").slice(0, 160)} → ${c.exit ?? "not run"}`);
      console.log(`  answer: ${r.answer.replace(/\s+/g, " ").slice(0, 200)}`);
    }
  }
} finally {
  restore();
  rmSync(kept, { recursive: true, force: true });
}

const byKind = new Map<string, { pass: number; all: number }>();
for (const r of results) {
  // By the id's first word, so the control is counted apart from the recalls it checks.
  const kind = r.id.split("-")[0]!;
  const k = byKind.get(kind) ?? { pass: 0, all: 0 };
  k.all++;
  if (r.pass) k.pass++;
  byKind.set(kind, k);
}
console.log("");
for (const [kind, k] of byKind) console.log(`${kind.padEnd(7)} ${k.pass}/${k.all}`);
// Of every turn, the ones before the judged too.
const cost = results.reduce((a, r) => a + r.cost + (r.before?.cost ?? 0), 0);
const tokens = results.reduce<Tokens | undefined>((a, r) => plus(plus(a, r.tokens), r.before?.tokens), undefined);
const effort = codex === undefined || values.effort === undefined ? "" : `, effort ${values.effort}`;
console.log(
  `${host}, model ${model ?? "the one Codex is set to"}${effort}, ${results.length} runs, ${took(cost, tokens)}`,
);

const report = join(out, "eval");
mkdirSync(report, { recursive: true });
const file = join(report, `memory-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(
  file,
  `${JSON.stringify({ host, model: model ?? null, effort: values.effort ?? null, results }, null, 2)}\n`,
);
console.log(`report: ${file}`);
