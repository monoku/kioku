import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, openSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * Called at each step of a write with the step's name. The default does nothing; a test passes one
 * that kills the process or throws, to see what a write leaves behind when it is cut short. Nothing in
 * production passes one, and nothing here reads the environment.
 */
export type Fault = (step: WriteStep) => void;

/** The steps of `writeAtomic`, in order. */
export type WriteStep = "before-tmp" | "after-tmp" | "after-fsync" | "after-rename";

const noFault: Fault = () => {};

/**
 * The atomic write: the bytes go to a temporary file in the same directory, are
 * synced, and the file is renamed into place, so a reader sees the old file or the new one and never a
 * part. The temporary name starts with a dot so an editor or the index never mistakes a leftover for a
 * page; nobody can know it beforehand, and it is created here or the write fails, so the bytes never go
 * through a file or a link someone left under that name.
 */
export function writeAtomic(path: string, content: string | Uint8Array, fault: Fault = noFault): void {
  const dir = dirname(path);
  const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
  fault("before-tmp");
  let fd: number | undefined;
  let made = false;
  try {
    fd = openSync(tmp, "wx", modeOf(path));
    made = true;
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
    fault("after-tmp");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    fault("after-fsync");
    renameSync(tmp, path);
    fault("after-rename");
  } catch (e) {
    if (fd !== undefined) closeSync(fd);
    // Only a file made here is removed: a name that was taken is someone else's.
    if (made)
      try {
        unlinkSync(tmp);
      } catch {
        /* the rename took it */
      }
    throw e;
  }
  syncDirectory(dir);
}

/** The mode of the file a write replaces, which the new file keeps: one a person closed to others stays closed. */
function modeOf(path: string): number | undefined {
  try {
    return statSync(path).mode & 0o777;
  } catch {
    return undefined;
  }
}

/** Make the rename itself durable. Best effort: a file system that refuses to sync a directory does not fail the write. */
function syncDirectory(dir: string): void {
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* not supported here */
  }
}
