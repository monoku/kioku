import { chmodSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The machine's folder, `~/.kioku/`, made when it is not there and the person's alone (§2.5): it holds the brains,
 * the personal one too, the index with their text, the configuration and what sessions left, and no other account of
 * the machine reads them. One made before this rule, open to others, is closed the next time the tool writes in it.
 */
export function ensureKiokuDir(home: string): string {
  const dir = join(home, ".kioku");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    if ((statSync(dir).mode & 0o077) !== 0) chmodSync(dir, 0o700);
  } catch {
    /* a file system with no modes: there is nothing to close */
  }
  return dir;
}
