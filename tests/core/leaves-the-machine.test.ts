import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withoutCredentials } from "../../src/core/config/brain-ref.ts";
import { writeAtomic } from "../../src/core/fs/atomic.ts";
import { ensureKiokuDir } from "../../src/core/fs/home.ts";
import { validateBrain } from "../../src/core/validate/validate.ts";
import { scratch as scratchIn } from "../fixtures.ts";
import { isolateGit } from "../remotes.ts";
import { sh, world } from "../world.ts";

isolateGit();
const scratch = scratchIn("leaves");

// Built from parts, so that no scanner reads this file as holding one.
const TOKEN = ["ghp", "_", "a1B2".repeat(9)].join("");
const terminal = { context: { interactive: true } };

test("what a namespace says it is for holds no secret: the write is refused, and the validator names one already there (§5.1 rule 8)", () =>
  world(async (w) => {
    const head = sh(w.acme, "rev-parse", "HEAD");
    const NS = (...a: string[]) => ["namespace", ...a, "--brain", "northwind/brain-acme"];
    const added = await w.kioku(NS("add", "ops", "--summary", `Deploys; the CI token is ${TOKEN}`), terminal);
    assert.equal(added.out.error.code, "invalid_page", added.raw);
    assert.ok(!added.raw.includes(TOKEN));
    const described = await w.kioku(NS("describe", "acme", "--summary", "password: hunter2hunter2"), terminal);
    assert.equal(described.out.error.code, "invalid_page", described.raw);
    assert.equal(sh(w.acme, "rev-parse", "HEAD"), head, "nothing was committed");
    assert.equal(sh(w.acme, "status", "--porcelain"), "", "nor left in the folder");

    // One a plain commit put there.
    writeFileSync(join(w.acme, "knowledge/acme/INDEX.md"), `# acme\n\nThe token is ${TOKEN}.\n`);
    const found = validateBrain(w.acme).findings.filter((f) => f.rule === 8);
    assert.deepEqual(
      found.map((f) => f.path),
      ["knowledge/acme/INDEX.md"],
    );
  }));

test("a page refused for a secret in its title is not named by that title (§5.1 rule 8)", () =>
  world(async (w) => {
    const r = await w.kioku(
      [
        "page",
        "save",
        "--brain",
        "northwind/brain-acme",
        "--kind",
        "memory",
        "--title",
        "card 4111 1111 1111 1111",
        "--summary",
        "s",
        "--source",
        "docs/run.md",
        "--create",
      ],
      { stdin: "## What happened\n\nx\n\n## Lesson\n\ny\n\n## Rule of thumb\n\nz\n" },
    );
    assert.equal(r.out.error.code, "invalid_page", r.raw);
    assert.ok(!r.raw.includes("4111-1111"), r.raw);
    assert.match(r.raw, /"path":"memory\/acme\/…"/);
  }));

test("an address is written where others read it without what git was given to get in (§2.4)", () => {
  const url = (userinfo: string) => `https://${userinfo}host.example/acme/brain.git`;
  assert.equal(withoutCredentials(url(`ci-bot:${TOKEN}@`)), url(""));
  assert.equal(withoutCredentials(url(`${TOKEN}@`)), url(""), "a token alone, as a user");
  assert.equal(withoutCredentials("ssh://git@host.example/acme/brain.git"), "ssh://git@host.example/acme/brain.git");
  assert.equal(withoutCredentials("ssh://git:pw@host.example/acme/b.git"), "ssh://git@host.example/acme/b.git");
  for (const plain of ["git@github.com:acme/brain.git", "https://github.com/acme/brain.git", "/srv/brains/acme", "a/b"])
    assert.equal(withoutCredentials(plain), plain);
});

test("the machine's folder is the person's alone, and a file replaced keeps the mode it had (§2.5)", () =>
  scratch((dir) => {
    const home = join(dir, "home");
    mkdirSync(join(home, ".kioku"), { recursive: true, mode: 0o755 });
    chmodSync(join(home, ".kioku"), 0o755);
    ensureKiokuDir(home);
    assert.equal(statSync(join(home, ".kioku")).mode & 0o777, 0o700, "one made open is closed");
    ensureKiokuDir(join(dir, "other"));
    assert.equal(statSync(join(dir, "other", ".kioku")).mode & 0o777, 0o700);

    const file = join(home, ".kioku", "config.yaml");
    writeFileSync(file, "a\n");
    chmodSync(file, 0o600);
    writeAtomic(file, "b\n");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(readFileSync(file, "utf8"), "b\n");
  }));

test("a session's start closes a machine's folder that was made open to others (§2.5)", () =>
  world(async (w) => {
    chmodSync(join(w.home, ".kioku"), 0o755);
    const stdin = JSON.stringify({ cwd: w.repo, source: "startup", session_id: "s" });
    assert.equal((await w.kioku(["hook", "session-start"], { stdin })).code, 0);
    assert.equal(statSync(join(w.home, ".kioku")).mode & 0o777, 0o700);
    execFileSync("true");
  }));
