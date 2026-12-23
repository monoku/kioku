# Threat model

What Kioku defends against, what it does not, and where the line is: the
[spec](../specs/README.md) and [the design](design.md) read from the side of
someone who wants to misuse them.

## What is worth protecting, and from whom

The machine and the person's accounts, since an agent that runs `kioku` runs
with their permissions; the brains' contents, which reach the agent's context
and so act as instructions; what must never be written down (§1.5); and the
tool and the model it fetches.

| Actor | Can | Cannot |
|---|---|---|
| A teammate with push access to a shared brain | Write any page (§3.5) | Make a machine load a brain it does not trust |
| Whoever writes a code repository's `kioku.yaml` | Name brains, which this machine loads only if it trusts them (§2.4) | Send a trusted brain's clone or pushes to an address the machine does not know |
| Someone whose text ends up in a page: an ingested source (§1.7), docs, a web page | Put instructions in what the agent later reads | Run anything by themselves |
| The agent, misled or mistaken | Run the verbs the skill allows | Run the verbs that are the person's |
| Whoever controls where a release or the model comes from | Serve a different file | Pass a file that does not match its checksum |

The person at the terminal is trusted; a compromised machine is out of scope.

## What a page can and cannot do

Kioku cannot make page text safe to obey. It limits what an obeyed page can
reach.

**Held by the tool**

- **A brain loads only when trusted** (§2.4). A `kioku.yaml` naming another
  brain makes the machine say so, never clone it.
- **What changes the machine needs a terminal** (design principle 11):
  `setup`, `config set` (trusting an owner among it), `init` where it accepts an
  address or makes a brain, `brain clone`, `publish`, `remove`,
  `plugin … install|uninstall` and `update <version>` refuse unless
  standard input and output are a terminal (`needs_terminal`,
  `src/cli/terminal.ts`).
- **A brain reads only its own files**: a symbolic link, or a path that leaves
  the brain's folder, is read as missing (§3.1), so a committed link cannot
  bring a file of the machine's, `~/.aws/credentials` say, into the summary;
  the validator names every link (§5.1 rule 12). Nor is a brain that holds a
  link written to (`assertNoLinks`, `src/core/brain/inside.ts`): a write would
  read a page or the front page through it and publish what it read, or lay a
  file at its target. A write's temporary file has a name nobody can know and
  is created or the write fails (`src/core/fs/atomic.ts`).
- **A tool's plugin is the one it was built with**: the bundle carries the
  checksum of its plugin's archive, and unpacks an archive handed to it
  (`update --prepare --archive`, the installer's hand-over) only when it is
  that one, so an agent misled into running it replaces no hooks.
- **A page cannot restructure the summary** (§4.1): every heading in it,
  however written, is pushed below the tool's heading for it and an open code
  fence is closed (`demote`, `src/core/session/summary.ts`); a list's line
  ends with where the tool says the page is, never with what the page says;
  nor what a prompt recalls, where each page is one line whatever its title
  holds (`src/core/session/recall.ts`). **Nor can a `kioku.yaml`**, a brain's
  or an unvetted folder's: an address is one line of text or is refused, a
  namespace is listed only under a name one can have, and the namespaces have
  a room they do not pass, so they never push out the Rules.
- **A Rule a teammate changes is said to the person** (§1.2): a Rule reaches
  every session whole, so one added, changed, retired or removed in a shared
  brain by someone else is named at the next session's start, with who the
  commit says changed it, in a notice that cannot be muted
  (`src/core/session/rule-news.ts`). What is named is decided by what the
  Rules say, read with the summary's own test of what a Rule is, and by
  nothing the commit says of itself: not its subject, its author or the folder
  of the file. The name is the commit's, a label and not
  a proof, and the notice comes with the Rule, not before it: the session that
  says it already holds it.
- **Rows come from the tool's result** (principle 5): a page cannot make the
  person believe a save happened, or did not.
- **The journal holds names, never text** (§4.6), and a session's id names its
  file only when it is one word of letters, digits, `-` and `_`.

**Not held, by design**

- **A page can steer the agent toward the writing verbs**, which it runs
  without asking (§1.1): write, supersede, forget. The defence is after the
  fact: every write is a commit, `brain log` lists them, `forget` reverts.
- **`Kioku-Via` is a label, not a proof**: any process can write that trailer,
  and no check relies on it.
- **Anything else the agent may do** (edit code, run commands) is the host's
  permission model; Kioku adds only the allowance of the verbs that read and
  write the memory once its skill is loaded (§6.2), never of the ones that
  set a machine up or update the tool, and a body's file is one of the
  session's folder (§6.1): a page that steers the agent has the memory to
  write to, not the machine to read.
- **Trusting an owner trusts everything it publishes**, later repositories
  included.

## Secrets and identifiers

Layer 1 of §1.5 is enforced by the skill and by the validator's patterns,
which every write runs before committing, over every file it lays, a
namespace's index and the front page as much as a page: line by line, the
shapes of common hosts and clouds, `label: value` assignments as a variable,
Markdown or a sentence writes them, a password of eight characters or more
with a letter and a digit, and credentials in an address or a command line. A
password of letters alone, a value on the line after its label, an encoded
value or an unknown provider's token passes, and only what goes through the
tool is seen, not a commit pushed with git. A finding names the pattern, never
the match, and a page refused for its title is not named by it. Each pattern
is bounded, so a line of any length is read in time that grows with it. Layers
2 and 3 rest on the skill's judgement.

What a person's own machine holds stays the person's: `~/.kioku/` is theirs
alone to read (§2.5), an address is written into a project folder without the
password or token it carries (§2.4), and a page of the personal brain takes to
a shared one only what was written again for it (§1.3).

A secret that reaches a brain stays in git history after `forget`. Rotating it
is the remedy; rewriting history is the person's, outside Kioku.

## The tool and what it fetches

- **The bundle and the plugin** are checked against their checksums from the
  same release, and nothing is installed when one disagrees (§6.4); the
  plugin's archive is unpacked only into its version's folder. That catches a
  corrupted download, not a release whose files and checksums were both
  replaced; a build provenance attestation would. The bundle downloaded runs
  once before it is active, after its check, to put its plugin in place: the
  code every `kioku` call would run once it is.
- **No update installs itself, and none runs by itself.** A release reaches
  a machine only by the person's `kioku update`, installer or package manager;
  the daily look reads the release's checksum and the version it says, and
  runs nothing of it, so a release that was replaced can be withdrawn before
  any machine has run it.
- **The release is built where nothing can write.** The workflow's job that
  installs the dependencies, runs the tests and Claude Code holds a token that
  only reads, and hands over the bundle it built before it ran any of them;
  the job with the token that publishes runs our own script on that and
  nothing else, and every action is pinned to a commit (§6.4). A dependency
  the build itself needs can still change what is built. A bad release still
  rewrites the files the tool owns in every brain of a machine that installs
  it; `update` keeps the previous version and says how to go back.
- **The embedding engine and model** come from pinned URLs, checked against a
  pinned size and checksum (`src/core/semantic/install.ts`). One hook loads
  them, the prompt's recall (spec §4.7), and only once they are on the machine
  and verified; no hook fetches them.
- **A prompt is read and kept nowhere** (spec §4.7): the recall embeds it on the
  machine, and neither the prompt nor its vector is written to the journal, the
  index or a brain. A page it brings is named by its title and summary, the
  lines a summary already shows; its text reaches the agent only through
  `kioku page show`.
- **`curl | sh`**: the installer checks what it downloads; a reader who wants
  more reads the script first.
- **A brain's name is what it says of itself.** Anyone can write
  `northwind/…` in a brain they make, so trust follows the address a brain is
  cloned from, never its name, and a clone that holds another name than the
  link says is refused (§2.4).
- **Git runs nothing a repository ships.** A clone is a plain `git clone` of
  a `url` the machine trusts: one the person recorded or gave, the https or
  ssh form of it, or one under an owner the person trusted, never one a
  folder's `kioku.yaml` alone gives (§2.4); an address beginning with `-` is
  refused, and addresses go after `--`. An owner and a host are read only from
  an address Kioku and git read the same (§2.2): one with `..`, `?`, `#` or
  the like in it is under no owner, so a folder cannot write an address that
  looks like a trusted owner's and that git takes elsewhere. Hooks,
  filters and drivers need configuration a clone does not carry, and nothing
  recurses into submodules. The person's own git configuration is theirs.

## Out of scope

A teammate who writes false but well-formed pages (a review problem: the
summary and `brain log` show them); keeping a brain from people who can read
its repository (the git host's access control); an agent host that ignores its
own permissions.
