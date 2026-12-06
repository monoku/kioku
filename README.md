<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/kioku-hero-dial-dark.svg">
    <img alt="kioku.md · memory for coding agents" src="docs/assets/kioku-hero-dial-light.svg" width="100%">
  </picture>
</p>

# Kioku

[![ci](https://github.com/monoku/kioku/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/monoku/kioku/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/monoku/kioku)](https://github.com/monoku/kioku/releases/latest)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.16-brightgreen)](https://nodejs.org)

Memory for coding agents, kept in **brains**: git repositories of Markdown
pages, yours and your team's. Your agent reads the brains at the start of every
session and saves to them on its own while it works: corrections, preferences,
decisions and why, errors and how they were resolved, context the code does not
hold. Nothing asks "save this?". You see each read and write as a row in the
conversation, `⬢ kioku.md ↑ saved …`, and you correct the memory afterwards by
talking to the agent: "what did you save today?", "that's wrong", "forget
that".

<p align="center">
  <img alt="A Claude Code session: a decision said in passing is saved, a new conversation recalls it, and it is forgotten when asked" src="docs/assets/kioku-flow.gif" width="100%">
</p>

## What it does

- **It saves inside the turn.** The agent in the conversation knows a
  correction from noise, so it writes then, without asking, and the row shows
  it where you can still say "that's wrong". Nothing runs afterwards over a
  transcript, and nothing waits in an inbox.
- **The memory comes to the agent.** A session starts with a summary of the
  brains: titles and one line each, never the text, within a share of the
  context. At each prompt the few pages that bear on it are named, found by
  meaning with a model that runs on your machine, and by words where it
  cannot. `kioku page search` brings the rest.
- **A page that may be out of date says so.** A page past its date, one
  nobody changed or confirmed for long, or one about files that have had
  commits since:
  each is marked where it is listed, and opening it says what to check before
  relying on it. `kioku brain lint` lists them all, with no model.
- **Two people can write to one brain.** A page is a file, and a write brings
  in what others published before it sends. What still cannot go on top is
  kept on a branch, nothing is lost and the brain goes on receiving; you
  settle it with the agent, reading both versions.
- **A decision is replaced, not rewritten.** A fact is updated in place; a
  decision that changed is superseded and kept, with why. Something that keeps
  happening is an instinct with its occasions, which you may turn into a Skill.
- **Unfinished work is not memory.** When you stop for now the agent leaves a
  handoff for this folder and branch, on this machine, and the next session
  there starts from it. It goes into no brain.
- **Everything is a file in git.** Markdown with front matter, readable
  without Kioku; `forget` is one commit, and `restore` another.

[What Kioku does not do, and why](docs/explanation/why-not.md) answers what
is asked most: saving in the background, review before a write to a team's
brain, an MCP server, a model that settles conflicts.

## Install

You need Node 22.16 or later and git; nothing needs GitHub or an account.

```bash
curl -fsSL https://raw.githubusercontent.com/monoku/kioku/main/install.sh | sh
kioku brain create sam/memory
kioku plugin claude-code install
```

The first line installs the tool; the second makes your personal brain, which
you name, on this machine alone; the third connects Claude Code, showing the two commands
it will run and asking first. The plugin travels with the tool, so every
update of Kioku brings it along. From the next session each call the agent
makes to the memory is a row in the conversation, the footer counts what the
session read and wrote, `⬢ kioku.md ↓3 ↑2`, and `/kioku-history` and
`/kioku-search <words>` show and search it. The tutorial walks it:
[Getting started with Claude Code](docs/tutorials/getting-started-claude-code.md).

Codex, 0.174 or later, is connected with `kioku plugin codex install`: the
same memory, read and saved the same way, without what Claude Code draws.
[Use Kioku with Codex](docs/how-to/codex.md) says what is different.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/kioku-footer-dark.svg">
  <img alt="The Claude Code footer showing kioku.md ↓3 ↑2" src="docs/assets/kioku-footer-light.svg" width="100%">
</picture>

## The three brains

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/kioku-brains-dark.svg">
  <img alt="Three brains: personal, project and team" src="docs/assets/kioku-brains-light.svg" width="100%">
</picture>

| Brain | Holds | On where |
|---|---|---|
| personal | how you work: your preferences, corrections and lessons | always, in every folder |
| project | what you work on, with the people on it: decisions, playbooks, context | in a folder whose `kioku.yaml` names it |
| team | who you work with: how the team works, across projects | in a folder whose `kioku.yaml` names it, or your machine's own where a project names none |

A project folder names its brains once, in a `kioku.yaml` committed with the
code, so teammates who clone the code get the link; their machine loads a brain
only once they trust it. Inside a brain, pages are grouped by **namespace**, a
folder for one area, product or client, which the agent proposes and you
confirm. A brain's files are a promise: every later version of Kioku reads and
writes a brain any released version made, and nothing ever moves a brain back.

```bash
kioku init github.com/northwind/acme-brain  # link this folder to its project brain, cloning it
kioku init northwind/acme-brain             # or make it here; once published, kioku init writes its address
```

When in doubt the agent saves to the personal brain, which affects nobody
else. Secrets are never saved, nor personal remarks to a shared brain.

## Documentation

[`docs/README.md`](docs/README.md) says where each page is, by what you want
to do; [the spec](docs/specs/README.md) says what Kioku does, exactly. To work
on this repository: [`AGENTS.md`](AGENTS.md), [how to contribute](CONTRIBUTING.md)
and [how to report a vulnerability](SECURITY.md).

Licensed under [Apache-2.0](LICENSE).
