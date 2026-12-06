# What Kioku does not do, and why

Four things are asked of Kioku by most who look at it closely. Each was
weighed against [the principles](design.md) and left out; this page says why,
and what would change the answer.

## Saving in the background, after the turn

*A hook at the end of a turn, or a second agent, would read the conversation
and save, so the agent that answers spends no time or tokens on memory.*

The agent saves inside its turn (principle 1, §1.1), and the integration has
no command that runs on its own (§6.2).

- **The agent in the conversation is the one that knows.** It heard the
  correction, knows what it was about and what was only this task's. A pass
  over a transcript judges the same words with less, and saves more noise or
  less memory.
- **The row is the control.** A save is shown where it happened, under the
  message that caused it, drawn from the tool's real answer (principle 5):
  that is where "that's wrong" costs one line. A save made later is shown to
  nobody who is still looking.
- **The next prompt may need it.** What was saved in the turn is in the brain
  when the next message comes; what waits for a pass is not.
- **Nothing keeps running.** No daemon, no queue, no second login to a model.

What it costs was measured with `pnpm eval:memory` on the demo, Claude Code
with Haiku, in December 2026. A save is some three more calls of the model: a
turn that saves took 9 to 12 seconds against 5, and $0.003 to $0.004 against
$0.001. Each call reads the session again, so the cost grows with it: some
100,000 tokens in, a save took 10 to 28 seconds and $0.045 to $0.075. Saving
did not fall off there: Sonnet saved a decision said in passing in 5 of 5
sessions that long, and saved nothing in the 17 where nothing was worth it.

What is saved when the turn is not enough: before the host compacts a session,
a hook asks the summary to keep what was not saved, and the next start tells
the agent to save it (§1.1).

## Review before a write reaches a team's brain

*A write to a shared brain would be a pull request, or wait in an inbox until
somebody approves it.*

Writes land on the default branch, and control comes after the fact
(principle 2, §2.2): there are no drafts, no inbox and no proposal branches.

- **A queue is where a memory tool stops being used.** What waits for review
  is read by nobody meanwhile, and a team that must approve each page stops
  approving, or stops saving.
- **Everything needed to review afterwards is there.** Git says who wrote
  what; the commit says whether the agent or a person in a terminal did
  (§1.6); the next summary shows what arrived; `forget` reverts in one commit
  and `restore` brings back.
- **What must reach no brain is refused before it is written**: the
  validator's patterns hold secrets back from every brain, and the skill keeps
  personal remarks out of a shared one (§1.5).
- **Who may write is the git host's to say.** A brain is one repository, so
  access is granted per brain (§2.2, §6.3).

## An MCP server

*The verbs would be tools of an MCP server instead of commands in a shell.*

The command line is the product (principle 12), and it is what a person needs
whatever the agent uses: `setup`, `doctor`, `brain publish`.

- **It costs less context.** Nothing of Kioku's verbs is in a session until
  the skill loads, and `kioku help <verb>` is read when needed; a server's
  tools are offered in every session.
- **The context arrives by hook, which MCP has not.** The summary at the
  start, the pages at each prompt and the rows are the host's hooks
  (principle 5); a server would replace none of them.
- **Every coding agent today has a shell.**

What would change it: a host with no shell, or with MCP as its only way in.
The verbs are data and the core reads nothing of the environment by itself
(principle 12), so a server over the same handlers is one more adapter, and
no second copy of a rule.

## A model that settles conflicts

*When two people's changes to a page cross, a model would merge them.*

A conflict is kept aside and the person settles it (principle 10, §1.6).

- **Few writes can cross.** A page is one file, and a write brings in what
  others published before it sends.
- **What crossed is two people saying different things.** Which one stands is
  theirs to say; a merge that reads well and is wrong is worse than a branch
  that waits.
- **Waiting blocks nothing.** The commits are kept on a branch, the brain
  goes on receiving, the summary names the branch until it is settled, and
  `kioku brain conflicts` shows both versions to the agent and the person, who
  write what should stand.
- **The tool calls no model of language.** Lint runs without one (§4.4), and
  search with the embedding model on the machine alone (§4.3), so Kioku needs
  no key of its own.
