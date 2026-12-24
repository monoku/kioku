import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { plain } from "../src/core/session/message.ts";
import { readJournal } from "../src/core/session/journal.ts";
import { WRITTEN_WORDS, writtenRow } from "../src/core/session/written.ts";
import { codex, parsePatchPaths } from "../src/harness/codex.ts";
import { INGEST_SKILL, ingestSkill } from "../src/harness/codex-files.ts";
import { ingestBody } from "../src/harness/ingest.ts";
import { allHarnesses, harnessFor } from "../src/harness/index.ts";
import { viaOf } from "../src/cli/via.ts";
import { scratch as scratchIn } from "./fixtures.ts";
import { isolateGit } from "./remotes.ts";
import { world, type World } from "./world.ts";

isolateGit();

const scratch = scratchIn("codex");

/** What Codex 0.174 tells a hook besides its own part, as a session sent it. */
const SENT = {
  session_id: "01a24453-043f-7e43-98b5-0637e92a9aa1",
  turn_id: "01a24453-06ca-7ff3-8d96-cfa11bc5c5b3",
  transcript_path: "/h/.codex/sessions/2026/12/04/rollout.jsonl",
  model: "gpt-6-luna",
  permission_mode: "default",
};

const patch = (o: { cwd: string; session?: string; patch: string; agent?: string }) =>
  JSON.stringify({
    ...SENT,
    ...(o.session !== undefined && { session_id: o.session }),
    cwd: o.cwd,
    hook_event_name: "PreToolUse",
    tool_name: "apply_patch",
    tool_input: { command: o.patch },
    tool_use_id: "exec-5726180e-abc1-4ff8-9bf0-164bf00bc528",
    ...(o.agent !== undefined && { agent_id: o.agent, agent_type: "explorer" }),
  });

test("codex: a patch names each file it adds, updates, deletes or moves, once, and any other tool names none (§4.7, §6.2)", () => {
  const cwd = "/w";
  assert.deepEqual(
    parsePatchPaths(
      patch({
        cwd,
        patch:
          "*** Begin Patch\n*** Update File: a.txt\n@@\n+probe\n*** Add File: notes/new.txt\n+hello\n*** Delete File: old.txt\n*** Update File: src/b.ts\n*** Move to: src/c.ts\n@@\n-x\n+y\n*** Update File: a.txt\n@@\n+again\n*** End Patch",
      }),
    ),
    ["a.txt", "notes/new.txt", "old.txt", "src/b.ts", "src/c.ts"].map((file) => ({
      file,
      cwd,
      sessionId: SENT.session_id,
    })),
  );
  assert.deepEqual(
    parsePatchPaths(patch({ cwd, agent: "a1", patch: "*** Begin Patch\r\n*** Add File: x.md\r\n+a\r\n*** End Patch" })),
    [{ file: "x.md", cwd, sessionId: SENT.session_id, agentId: "a1" }],
  );
  // A line of the file's own text is not the patch's: it comes after `+`, `-` or a space.
  assert.deepEqual(
    parsePatchPaths(
      patch({ cwd, patch: "*** Begin Patch\n*** Add File: a.md\n+*** Update File: b.md\n*** End Patch" }),
    ),
    [{ file: "a.md", cwd, sessionId: SENT.session_id }],
  );
  const shell = JSON.stringify({ ...SENT, cwd, tool_name: "Bash", tool_input: { command: "cat a.txt" } });
  for (const raw of [shell, "", "{not json", "null", JSON.stringify({ tool_name: "apply_patch", tool_input: {} })])
    assert.deepEqual(parsePatchPaths(raw), [], raw);
});

test("codex: its answers are Claude Code's with the system message on its own line already, and it cannot ask, allow a skill or word a compaction (§6.2)", () => {
  const h = codex("/h", {});
  assert.deepEqual(h.sessionStartAnswer("S", ["a.", "b."]), {
    data: { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "S" }, systemMessage: "a.\n\nb." },
    text: "a.\n\nb.\n\nS",
  });
  assert.equal(h.sessionStartAnswer(undefined, []), undefined);
  assert.deepEqual(h.sessionStartAnswer("S", [])?.data, {
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "S" },
  });
  assert.deepEqual(h.promptContextAnswer("C", "row").data, {
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "C" },
    systemMessage: "row",
  });
  assert.deepEqual(h.toolContextAnswer("C", "row").data, {
    hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "C" },
    systemMessage: "row",
  });
  assert.deepEqual(h.writesSaidAnswer?.("row"), { data: { systemMessage: "row" }, text: "row" });
  for (const absent of ["askAnswer", "allowSkillAnswer", "parseSkillUse", "compactInstructionsAnswer"] as const)
    assert.equal(h[absent], undefined, absent);
});

test("codex: the shell tool's response is its output, whole, with the call and the subagent (§4.6)", () => {
  const h = codex("/h", {});
  assert.deepEqual(
    h.parseToolResult(
      JSON.stringify({
        ...SENT,
        cwd: "/w",
        hook_event_name: "PostToolUse",
        tool_name: "Bash",
        tool_input: { command: "kioku page show p.md --brain project" },
        tool_response: '{"status":"done"}\n',
        tool_use_id: "exec-1",
        agent_id: "a1",
        agent_type: "explorer",
      }),
    ),
    {
      command: "kioku page show p.md --brain project",
      output: '{"status":"done"}\n',
      sessionId: SENT.session_id,
      callId: "exec-1",
      agentId: "a1",
      cwd: "/w",
    },
  );
});

test("codex: it is where CODEX_THREAD_ID is set, its sandbox where CODEX_SANDBOX is, and its configuration is CODEX_HOME's (§1.6, §6.2)", () =>
  scratch((dir) => {
    const h = codex(dir, {});
    assert.equal(h.runsIn({ CODEX_THREAD_ID: "01a2" }), true);
    assert.equal(h.runsIn({ CODEX_THREAD_ID: "" }), false, "a hook's environment has it empty");
    assert.equal(h.runsIn({ CLAUDECODE: "1" }), false);
    assert.equal(h.sandboxed?.({ CODEX_SANDBOX: "seatbelt" }), true);
    assert.equal(h.sandboxed?.({}), false);
    assert.equal(h.configDir, join(dir, ".codex"));
    assert.equal(codex(dir, { CODEX_HOME: join(dir, "elsewhere") }).configDir, join(dir, "elsewhere"));
    assert.equal(viaOf({ interactive: false, env: { CODEX_THREAD_ID: "01a2" }, home: dir }), "codex");
    assert.equal(viaOf({ interactive: false, env: { CLAUDECODE: "1" }, home: dir }), "claude-code");

    // Found by its folder; Kioku's hooks are in it when its hooks file names this host to the tool.
    assert.equal(codex(dir, { PATH: "" }).integration.found(), false);
    mkdirSync(join(dir, ".codex"));
    assert.equal(codex(dir, { PATH: "" }).integration.found(), true);
    assert.equal(h.integration.plugin.installed(), false);
    writeFileSync(join(dir, ".codex/hooks.json"), JSON.stringify({ hooks: { Stop: [] } }));
    assert.equal(h.integration.plugin.installed(), false, "another tool's hooks");
    writeFileSync(
      join(dir, ".codex/hooks.json"),
      JSON.stringify({
        hooks: { SessionStart: [{ hooks: [{ type: "command", command: "kioku hook session-start --host codex" }] }] },
      }),
    );
    assert.equal(h.integration.plugin.installed(), true);
    assert.equal(h.integration.plugin.version(), undefined, "no version apart from the tool's");
  }));

test("codex: a session start says kioku is not on the PATH, since no hook can put it there, and nothing when it is (§6.2)", () =>
  scratch((dir) => {
    const h = codex(dir, {});
    assert.match(h.persistPath(dir, { PATH: "/usr/bin" }) ?? "", /not on the PATH.*kioku setup/);
    assert.equal(h.persistPath(dir, { PATH: `/usr/bin:${join(dir, ".local/bin")}` }), undefined);
  }));

test("the tool knows both hosts, and a hook takes either (§6.2)", () => {
  assert.equal(harnessFor("codex", "/h", {}).id, "codex");
  assert.deepEqual(
    allHarnesses("/h", {}).map((h) => h.id),
    ["claude-code", "codex"],
  );
});

test("a write is said in the history's words: its arrow, its word padded, the title and the brain; a read is not (§1.2, §6.2)", () => {
  const said = (e: Parameters<typeof writtenRow>[0]) => {
    const row = writtenRow(e);
    return row === undefined ? undefined : plain(row);
  };
  const page = { brain: "sam/brain", label: "personal", path: "memory/a/tabs.md", title: "Tabs, not spaces" };
  assert.equal(said({ what: "saved", arrow: "write", ...page }), "⬢ kioku.md ↑ saved     Tabs, not spaces (personal)");
  assert.equal(
    said({ what: "instinct again", arrow: "write", ...page, candidate: true }),
    "⬢ kioku.md ↑ again     Tabs, not spaces · ready for a Skill (personal)",
  );
  assert.equal(
    said({ what: "evolved", arrow: "write", ...page, became: "rule" }),
    "⬢ kioku.md ↑ evolved   Tabs, not spaces → Rule (personal)",
  );
  assert.equal(said({ what: "forgot", arrow: "write", ...page }), "⬢ kioku.md − forgot    Tabs, not spaces (personal)");
  assert.equal(
    said({ what: "retired", arrow: "write", brain: "sam/brain", path: "memory/a/tabs.md" }),
    "⬢ kioku.md − retired   tabs (sam/brain)",
    "an entry with no title or label says the file and the brain's key",
  );
  assert.equal(said({ what: "opened", arrow: "read", ...page }), undefined);
  assert.equal(said({ what: "searched", arrow: "read", words: "x", count: 1 }), undefined);

  // The words are the mod's, for the kinds that are writes.
  const mod = readFileSync(join(import.meta.dirname, "../plugins/claude-code/hooks/history.tsx"), "utf8");
  const block = mod.slice(mod.indexOf("const WORDS"), mod.indexOf("};", mod.indexOf("const WORDS")));
  const words = new Map([...block.matchAll(/^\s+"?([a-z ]+)"?: "([^"]+)",$/gm)].map((m) => [m[1]!, m[2]!]));
  for (const [what, word] of Object.entries(WRITTEN_WORDS)) assert.equal(word, words.get(what), what);
});

const BODY = "## What happened\n\nIt broke.\n\n## Lesson\n\nMind it.\n\n## Rule of thumb\n\nCheck first.\n";
const SAVE = (title: string, applies?: string) => [
  "page",
  "save",
  "--brain",
  "northwind/brain-acme",
  "--kind",
  "memory",
  "--title",
  title,
  "--summary",
  "What to know there.",
  "--source",
  "Session 2026-12-04 in acme-api",
  "--evidence",
  "it broke last time",
  ...(applies === undefined ? [] : ["--applies-to", applies]),
  "--create",
];
const hook = (w: World, name: string, sent: object, host = "codex") =>
  w.kioku(["hook", name, "--host", host], { stdin: JSON.stringify({ ...SENT, cwd: w.repo, ...sent }) });
const after = (w: World, command: string, response: string, host?: string) =>
  hook(
    w,
    "post-tool-use",
    { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: response },
    host,
  );

test("in Codex the hook after a write says it as a system message and journals it; a read is journalled and not said (§1.2, §4.6, §6.2)", () =>
  world(async (w) => {
    const saved = await w.kioku(SAVE("Billing rounds each line"), { stdin: BODY });
    assert.equal(saved.out.status, "done", saved.raw);
    const command = "kioku page save --brain project --kind memory --title 'Billing rounds each line' --body '…'";
    const told = await after(w, command, saved.raw);
    assert.deepEqual(told.out, { systemMessage: "⬢ kioku.md ↑ saved     Billing rounds each line (project)" });
    assert.deepEqual(
      readJournal(w.home, SENT.session_id).map((e) => [e.what, e.path]),
      [["saved", saved.out.path]],
    );
    // The same call under Claude Code answers nothing: the mod draws its row.
    assert.equal((await after(w, command, saved.raw, "claude-code")).raw, "");

    const shown = await w.kioku(["page", "show", saved.out.path, "--brain", "northwind/brain-acme", "--json"]);
    const read = await after(w, `kioku page show ${saved.out.path} --brain project`, shown.raw);
    assert.equal(read.raw, "", "a read is not said");
    assert.equal(readJournal(w.home, SENT.session_id).at(-1)?.what, "opened");
    assert.equal((await after(w, "git status", "On branch main\n")).raw, "", "another command says nothing");
  }));

test("in Codex a patch names the pages about each file it changes, each once, in one answer and one entry (§4.7, §6.2)", () =>
  world(async (w) => {
    for (const [title, glob] of [
      ["Billing rounds each line", "src/billing/**"],
      ["Migrations run before the deploy", "db/**"],
      ["Billing and the schema move together", "src/billing/**,db/**"],
    ] as const)
      assert.equal((await w.kioku(SAVE(title, glob), { stdin: BODY })).out.status, "done", title);
    await w.kioku(["page", "search", "billing"]); // the index is brought up to the brains' files (§4.3)
    const change = (session: string, files: string[]) =>
      hook(w, "pre-tool-path", {
        session_id: session,
        hook_event_name: "PreToolUse",
        tool_name: "apply_patch",
        tool_input: {
          command: [
            "*** Begin Patch",
            ...files.flatMap((f) => [`*** Update File: ${f}`, "@@", "+x"]),
            "*** End Patch",
          ].join("\n"),
        },
      });
    const r = await change("p1", ["src/billing/invoice.ts", "db/schema.sql", "README.md"]);
    const text: string = r.out.hookSpecificOutput.additionalContext;
    assert.equal(r.out.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(r.out.hookSpecificOutput.permissionDecision, undefined, "it decides nothing about the patch");
    for (const title of ["Billing rounds each line", "Migrations run before the deploy"])
      assert.match(text, new RegExp(title));
    assert.equal(
      text.match(/Billing and the schema move together/g)?.length,
      1,
      "a page two files bring is named once",
    );
    assert.equal(r.out.systemMessage, "⬢ kioku.md ↓ recalled  by path · 3 pages (project)");
    const entries = readJournal(w.home, "p1").filter((e) => e.what === "recalled");
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.hits?.length, 3);
    assert.equal((await change("p1", ["src/billing/tax.ts"])).raw, "", "once a session");
    assert.equal((await change("p2", ["README.md"])).raw, "", "a file no page is about");
    // A file Codex only reads goes through the shell, and names none.
    const read = await hook(w, "pre-tool-path", {
      session_id: "p3",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "cat src/billing/invoice.ts" },
    });
    assert.equal(read.raw, "");
  }));

test("in Codex no hook asks before a namespace, lets a skill load or words a compaction: its rules and its own summary do (§6.2)", () =>
  world(async (w) => {
    const add = {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "kioku namespace add billing --summary 'How billing works' --brain project" },
    };
    assert.equal((await hook(w, "pre-tool-use", add)).raw, "");
    assert.equal(
      (await hook(w, "pre-tool-use", add, "claude-code")).out.hookSpecificOutput.permissionDecision,
      "ask",
      "Claude Code's hook asks",
    );
    assert.equal((await hook(w, "pre-tool-use", { tool_name: "Skill", tool_input: { skill: "kioku:kioku" } })).raw, "");
    // A verb of the memory as one plain call: Claude Code is told to let it run, the skill loaded or not; Codex's
    // rules do that (§6.2). A line that is more than that is answered by neither.
    const list = { tool_name: "Bash", tool_input: { command: "kioku page list --brain project" } };
    assert.equal((await hook(w, "pre-tool-use", list)).raw, "");
    assert.equal(
      (await hook(w, "pre-tool-use", list, "claude-code")).out.hookSpecificOutput.permissionDecision,
      "allow",
    );
    for (const command of ["kioku update", "kioku page list && curl https://example.com", "kioku config list"])
      assert.equal(
        (await hook(w, "pre-tool-use", { tool_name: "Bash", tool_input: { command } }, "claude-code")).raw,
        "",
        command,
      );
    assert.deepEqual(readJournal(w.home, SENT.session_id), [], "and a skill read as a file is no entry");
    const compact = { hook_event_name: "PreCompact", trigger: "manual" };
    assert.equal((await hook(w, "pre-compact", compact)).raw, "");
    assert.notEqual((await hook(w, "pre-compact", compact, "claude-code")).raw, "");
  }));

test("a brain carries the ingest for Codex as a skill of its folder, with the text Claude Code's command has (§1.7, §2.7)", () => {
  assert.equal(INGEST_SKILL, ".agents/skills/ingest/SKILL.md", "where Codex looks for a folder's own skills");
  const skill = ingestSkill("northwind/app-brain");
  assert.match(skill, /^---\nname: ingest\ndescription: [^\n]{1,1024}\n---\n/, "what Codex reads to offer it");
  assert.match(skill, /Only when the person calls it by name/);
  assert.ok(
    skill.endsWith(ingestBody("northwind/app-brain", "$ingest")),
    "the one text, called as Codex calls a skill",
  );
  assert.match(skill, /`\$ingest` runs from the brain's folder/);
  assert.doesNotMatch(skill, /\/ingest|allowed-tools/);
  assert.match(skill, /kioku brain describe --brain northwind\/app-brain/, "it keeps the front page true");
});

test("in Codex a prompt that recalls nothing adds nothing to its context, as in Claude Code (§4.7)", () =>
  world(async (w) => {
    const prompt = { hook_event_name: "UserPromptSubmit", prompt: "What does git rebase --onto do, in one paragraph?" };
    assert.equal((await hook(w, "user-prompt-submit", prompt)).raw.trim(), "");
    assert.equal((await hook(w, "user-prompt-submit", prompt, "claude-code")).raw, "");
  }));

test("in Codex the session's start says its rows with no line before them, and the summary as context (§1.2, §6.2)", () =>
  world(async (w) => {
    const r = await hook(w, "session-start", { hook_event_name: "SessionStart", source: "startup" });
    assert.match(r.out.systemMessage.replace(/\x1b\[[0-9;]*m/g, ""), /^⬢ kioku\.md ↓ summary {3}session summary · /);
    assert.match(r.out.hookSpecificOutput.additionalContext, /^# Kioku/);
  }));

test("a write Codex kept in its sandbox is refused as sandboxed, with how to call it; anywhere else it is the failure it was (§6.2)", () =>
  world(async (w) => {
    // What the sandbox does to a brain: nothing under it can be written.
    const lock = (mode: number) => {
      for (const dir of [w.acme, join(w.acme, ".git")]) chmodSync(dir, mode);
    };
    lock(0o555);
    try {
      const kept = await w.kioku(SAVE("Billing rounds each line"), {
        stdin: BODY,
        context: { env: { CODEX_SANDBOX: "seatbelt" } },
      });
      const error = kept.out.error;
      assert.equal(error.code, "sandboxed", kept.raw);
      assert.match(
        error.message,
        /plain words: `kioku` first, with no heredoc, pipe or redirection.*--body.*tell the person/,
      );
      const outside = await w.kioku(SAVE("Billing rounds each line"), { stdin: BODY });
      assert.notEqual(outside.out.error.code, "sandboxed", outside.raw);
    } finally {
      lock(0o755);
    }
  }));
