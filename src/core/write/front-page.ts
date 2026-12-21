import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FRONT_PAGE } from "../brain/brain.ts";
import { namespacesSection, underTitle, withNamespaces } from "../brain/front-page.ts";
import { brainRepoOfKey } from "../config/brain-ref.ts";
import { userError } from "../errors.ts";
import { findSecrets } from "../validate/secrets.ts";
import { applyChanges, bringIn, ValidationRefused, type Applied, type TargetBrain } from "./apply.ts";
import type { WriteContext } from "./apply.ts";

export interface BrainDescribed extends Partial<Applied> {
  status: "done";
  brain: string;
  path: string;
}

/**
 * `kioku brain describe --brain <b>` (§3.2): what `BRAIN.md` says under its title, the whole of it, in one commit. The
 * title is the brain's name. The front page is not a page the validator reads, so a secret is looked for here.
 */
export async function describeBrain(
  brain: TargetBrain,
  input: { body: string },
  env: WriteContext,
): Promise<BrainDescribed> {
  const body = underTitle(input.body);
  if (body === "") throw userError("the front page's text comes on stdin, or in --body or --body-file", "usage");
  const seen = await bringIn(brain);
  // The section of the namespaces is the tool's (§3.2): one the body brings is dropped, and the brain's own put in.
  const text = withNamespaces(`# ${brainRepoOfKey(brain.key)}\n\n${body}\n`, namespacesSection(brain.root));
  const secrets = findSecrets(text);
  if (secrets.length > 0)
    throw new ValidationRefused(
      secrets.map((hit) => ({
        severity: "error",
        rule: 8,
        path: FRONT_PAGE,
        line: hit.line,
        message: `looks like ${hit.what}; it is never saved in a brain`,
      })),
    );
  const path = join(brain.root, FRONT_PAGE);
  if (existsSync(path) && readFileSync(path, "utf8") === text)
    throw userError(
      `the front page of ${brainRepoOfKey(brain.key)} already says that; nothing was written`,
      "unchanged",
    );
  const applied = await applyChanges(brain, [{ rel: FRONT_PAGE, text }], "front page: describe the brain", env, seen);
  return { status: "done", brain: brain.key, path: FRONT_PAGE, ...applied };
}
