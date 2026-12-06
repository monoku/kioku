import type { OwnedFile } from "../core/brains/owned.ts";
import { ingestBody, ingestDescription } from "./ingest.ts";

/**
 * The file Codex needs in a brain's folder (§2.7): the ingest of §1.7 as a skill of that folder, which Codex offers
 * only in sessions opened there and the person calls as `$ingest`. Codex reads `AGENTS.md`, the core's, by itself.
 */

export const INGEST_SKILL = ".agents/skills/ingest/SKILL.md";

/** The ingest's text for Codex: a skill, named by its folder, with what Codex reads to offer it. */
export function ingestSkill(name: string): string {
  return `---
name: ingest
description: ${ingestDescription(name)} Only when the person calls it by name.
---
${ingestBody(name, "$ingest")}`;
}

/** The files Codex needs in a brain, relative to the brain's folder. */
export const codexBrainFiles = (name: string): OwnedFile[] => [{ rel: INGEST_SKILL, text: ingestSkill(name) }];
