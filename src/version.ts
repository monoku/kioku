declare const __KIOKU_VERSION__: string;
declare const __KIOKU_PLUGIN_SHA256__: string;

/** The tool's version, written into the bundle by the build from `package.json` (§6.4). */
export const VERSION = typeof __KIOKU_VERSION__ === "string" ? __KIOKU_VERSION__ : "0.0.0-dev";

/**
 * The checksum of the plugin's archive this bundle was built with (§6.4): what an archive handed to it is held to.
 * A tool run from its sources was built with none.
 */
export const PLUGIN_SHA256 = typeof __KIOKU_PLUGIN_SHA256__ === "string" ? __KIOKU_PLUGIN_SHA256__ : undefined;

/**
 * The version of the JSON the verbs answer with (§6.1), 1 in 0.1.0, 2 since a brain is named by its name and
 * `brain trust` is gone (§2.2, §2.4). It moves only when a field a program reads is removed or changes meaning; a field
 * added does not move it. A program that mounts the tool checks it before relying on a shape.
 */
export const CLI_CONTRACT = 2;
