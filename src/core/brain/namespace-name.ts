/**
 * What a namespace may be called (§3.2): a path whose segments are folders' names, as a repository's is. One place, so
 * that the verbs that make a namespace and the validator that reads one say the same.
 */
export const NAMESPACE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Names a brain already uses for its folders and files, which a namespace would be confused with (§3.2). */
export const RESERVED_NAMESPACES: readonly string[] = [
  "decisions",
  "playbooks",
  "context",
  "instincts",
  "memory",
  "rules",
  "skills",
  "knowledge",
  "index",
];

/** The deepest a namespace goes: `payments/billing/invoices` (§3.2). */
export const MAX_NAMESPACE_DEPTH = 3;

/** Whether `path` is a name a namespace can have (§3.2): segments that are names, no deeper than a namespace goes. */
export const isNamespacePath = (path: string): boolean => {
  const parts = path.split("/");
  return parts.length <= MAX_NAMESPACE_DEPTH && parts.every((p) => NAMESPACE_NAME.test(p));
};

/** The segments of a namespace path. */
export const segmentsOf = (path: string): string[] => path.split("/");

/** How many segments deep a namespace is: 1 for a top-level one. */
export const depthOf = (path: string): number => segmentsOf(path).length;

/** The namespace above, or undefined for a top-level one. */
export const parentOf = (path: string): string | undefined => {
  const at = path.lastIndexOf("/");
  return at < 0 ? undefined : path.slice(0, at);
};

/** Whether a segment is one of the reserved names, in any case. */
export const isReservedNamespace = (segment: string): boolean => RESERVED_NAMESPACES.includes(segment.toLowerCase());

/**
 * The namespace of `declared` that `given` names (§3.2): itself, or the one left when the folders of a kind are taken
 * off a page's folder, `knowledge/app/api/decisions` for `app/api`. Those names are reserved, so a path that holds one
 * is no namespace of its own, unless the brain named one so before they were. Undefined when the brain has neither.
 */
export function namespaceMeant(declared: readonly string[], given: string): string | undefined {
  if (declared.includes(given)) return given;
  const inner = withoutKindFolders(given);
  return declared.includes(inner) ? inner : undefined;
}

/** A path without the segments that are a brain's own folders, and without the empty ones a slash at an end leaves. */
export const withoutKindFolders = (path: string): string =>
  segmentsOf(path)
    .filter((s) => s !== "" && !isReservedNamespace(s))
    .join("/");

/** Whether `path` is `of` or lies under it. */
export const isUnder = (path: string, of: string): boolean => path === of || path.startsWith(`${of}/`);

/** What a verb that makes a namespace says is wrong with a path, or undefined when it is fine (§3.2). */
export function namespaceProblem(path: string): string | undefined {
  for (const segment of segmentsOf(path)) {
    if (!NAMESPACE_NAME.test(segment))
      return `a namespace is letters, digits, dots, dashes and underscores, starting with a letter or digit, in each part of its path, not "${path}"`;
    if (isReservedNamespace(segment))
      return `"${segment}" is a name a brain already uses (${RESERVED_NAMESPACES.join(", ")}); choose another`;
  }
  if (depthOf(path) > MAX_NAMESPACE_DEPTH) return `a namespace is at most ${MAX_NAMESPACE_DEPTH} deep, not "${path}"`;
  return undefined;
}

/**
 * What cannot be a namespace at all, so that the validator refuses it and does not only warn (§5.1 rule 11): a segment
 * that is empty, `.`, `..` or holds a `\`.
 */
export function namespaceBreaksPaths(path: string): string | undefined {
  const segments = segmentsOf(path);
  if (segments.some((s) => s === "" || s === "." || s === ".." || s.includes("\\")))
    return `the namespace "${path}" cannot be a folder's name`;
  return undefined;
}
