import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createdFrontPage,
  frontPageAsCreated,
  frontPageKept,
  withNamespaces,
  withoutNamespaces,
} from "../../src/core/brain/front-page.ts";
import { put, withBrain } from "../fixtures.ts";
import { isolateGit } from "../remotes.ts";
import { commitAll, sh, stdinWorld as world } from "../world.ts";

isolateGit();

const ACME = "northwind/brain-acme";
const SAVE = [
  "page",
  "save",
  "--brain",
  ACME,
  "--kind",
  "knowledge",
  "--sub",
  "decision",
  "--title",
  "Run migrations before the deploy",
  "--source",
  "Session 2026-10-07 in acme-api",
  "--summary",
  "Migrations run before the deploy, never after.",
];
const BODY = "## Decision\n\nRun them before.\n\n## Why\n\nIt broke.\n\n## Consequences\n\nThe pipeline waits.\n";
const commits = (root: string) => Number(sh(root, "rev-list", "--count", "HEAD"));
const front = (root: string) => readFileSync(join(root, "BRAIN.md"), "utf8");

test("the tool's section of a front page is put where it was, else at the end, and taken out with nothing to list (§3.2)", () => {
  const section = "## Namespaces\n\n- `acme`: The API.";
  assert.equal(withNamespaces("# a\n\nWhat it is for.\n", section), `# a\n\nWhat it is for.\n\n${section}\n`);
  const between = "# a\n\nFor.\n\n## Namespaces\n\n- `old`\n\n## Who looks after it\n\nAna.\n";
  assert.equal(withNamespaces(between, section), `# a\n\nFor.\n\n${section}\n\n## Who looks after it\n\nAna.\n`);
  assert.equal(withNamespaces(between, ""), "# a\n\nFor.\n\n## Who looks after it\n\nAna.\n");
  assert.equal(withoutNamespaces(`# a\n\nFor.\n\n${section}\n`), "# a\n\nFor.\n");
  assert.equal(withNamespaces("# a\n\nFor.\n", ""), "# a\n\nFor.\n", "one with no section is left as it is");
  assert.equal(withNamespaces(`# a\n\nFor.\n\n${section}\n`, section), `# a\n\nFor.\n\n${section}\n`);
  const tail = `# a\n\nFor.\n\n## Namespaces\n\n- \`old\`\n\nStart with the contract.\n`;
  assert.equal(
    withNamespaces(tail, section),
    `# a\n\nFor.\n\n${section}\n\nStart with the contract.\n`,
    "what a person writes after the list is theirs",
  );
});

test("a front page is as brain create wrote it, in any version, only in a brain that holds something (§3.2, §4.4)", () =>
  withBrain((root) => {
    assert.equal(frontPageAsCreated(root), false, "one a person or the agent wrote");
    assert.equal(frontPageKept(root), undefined, "and its section says what the brain's namespaces are");
    for (const made of [
      createdFrontPage("acme", "project"),
      createdFrontPage("sam/brain", "personal"),
      "# sam\n\nThe personal brain of Sam: how they work, what they learned, the instincts that came from it.\n\nKioku writes here as the agent works; the pages are Markdown and the history is git.\n",
      "# acme\n",
      `${createdFrontPage("acme", "project")}\n## Namespaces\n\n- \`acme\`\n`,
    ]) {
      put(root, "BRAIN.md", made);
      assert.equal(frontPageAsCreated(root), true, made);
    }
  }));

test("every write leaves the section of the namespaces true, in its own commit, and touches nothing else of the front page (§3.2)", () =>
  world(async (w) => {
    const kioku = (args: string[], body = "") => w.kioku(args, body);
    const start = front(w.acme);
    const saved = await kioku(SAVE, BODY);
    assert.equal(saved.out.status, "done", saved.raw);
    assert.equal(front(w.acme), start, "a write that changes no namespace leaves it alone");

    // A namespace made in any session, with no ingest and no agent: the write that makes it lists it.
    const before = commits(w.acme);
    const added = await kioku(["namespace", "add", "billing", "--summary", "What is charged.", "--brain", ACME]);
    assert.equal(added.out.status, "done", added.raw);
    assert.equal(
      front(w.acme),
      "# acme\n\nWhat acme needs to remember.\n\n## Namespaces\n\n- `acme`\n- `billing`: What is charged.\n",
    );
    assert.equal(commits(w.acme), before + 1, "in the commit of the write");
    assert.equal(sh(w.acme, "status", "--porcelain"), "");
    assert.match(sh(w.acme, "show", "--stat", "--format=", "HEAD"), /BRAIN\.md/);

    await kioku(["namespace", "add", "billing/invoices", "--summary", "Invoices.", "--brain", ACME]);
    assert.doesNotMatch(front(w.acme), /invoices/, "only the top level is listed");
    await kioku(["namespace", "describe", "billing", "--summary", "What is refunded.", "--brain", ACME]);
    assert.match(front(w.acme), /- `billing`: What is refunded\.\n/);
    await kioku(["namespace", "rename", "billing", "charges", "--brain", ACME]);
    assert.match(front(w.acme), /- `charges`: What is refunded\.\n$/);
    assert.doesNotMatch(front(w.acme), /billing/);

    // What a person or the agent writes keeps the section, whatever the body brings for it.
    const described = await kioku(
      ["brain", "describe", "--brain", ACME],
      "What Acme's API needs.\n\n## Namespaces\n\n- `made-up`\n\n## Who looks after it\n\nAna.\n",
    );
    assert.equal(described.out.status, "done", described.raw);
    assert.equal(
      front(w.acme),
      `# ${ACME}\n\nWhat Acme's API needs.\n\n## Who looks after it\n\nAna.\n\n## Namespaces\n\n- \`acme\`\n- \`charges\`: What is refunded.\n`,
    );
    const again = await kioku(
      ["brain", "describe", "--brain", ACME],
      "What Acme's API needs.\n\n## Who looks after it\n\nAna.",
    );
    assert.equal(again.out.error.code, "unchanged", "the same words say the same");
    assert.equal((await w.kioku(["brain", "validate", ACME])).out.errors, 0);
  }));

test("a brain whose front page has no section, or a stale one, gets it at its next write; brain lint lists one still as made (§3.2, §4.4)", () =>
  world(async (w) => {
    put(w.acme, "BRAIN.md", createdFrontPage(ACME, "project"));
    commitAll(w.acme);
    sh(w.acme, "push", "-q");
    const saved = await w.kioku(SAVE, BODY);
    assert.equal(saved.out.status, "done", saved.raw);
    assert.equal(front(w.acme), `${createdFrontPage(ACME, "project")}\n## Namespaces\n\n- \`acme\`\n`);
    assert.equal(sh(w.acme, "status", "--porcelain"), "");
    const lint = (await w.kioku(["brain", "lint", ACME])).out.brains[0];
    assert.deepEqual(lint.frontPage, ["BRAIN.md"], "what it is for is still nobody's words");

    await w.kioku(["brain", "describe", "--brain", ACME], "What the API needs.");
    const after = (await w.kioku(["brain", "lint", ACME])).out.brains[0];
    assert.deepEqual(after.frontPage, []);
    assert.equal(after.count, lint.count - 1);
  }));
