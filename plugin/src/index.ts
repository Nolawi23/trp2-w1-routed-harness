/**
 * Pi extension entry point: `pi -e <path>/plugin/src/index.ts`.
 *
 * Pi loads extensions with jiti, so this TypeScript runs as is (no build step). Pi's own exports are
 * importable by name inside Pi (bundled as virtual modules: dist/core/extensions/virtual-modules.js:10,32):
 * VERSION (dist/index.d.ts:2, dist/config.d.ts:109) and parseFrontmatter (dist/index.js:48), which reads
 * the YAML files without a yaml dependency (pi-yaml.ts).
 *
 * Everything else is in router.ts, which tests drive with a fake Pi.
 */
import { fileURLToPath } from "node:url";
import { parseFrontmatter, VERSION } from "@earendil-works/pi-coding-agent";
import type { PiApiLike } from "./pi-types.ts";
import { yamlParserFromPi } from "./pi-yaml.ts";
import { startRouter } from "./router.ts";

/** engines.config.yaml ships next to src/ (pattern as in Pi's examples/extensions/doom-overlay/wad-finder.ts:7). */
const ENGINES_CONFIG = fileURLToPath(new URL("../engines.config.yaml", import.meta.url));
/** This file: a sub-task's child loads the plugin with --extension <it> (subtask.ts). */
const EXTENSION_FILE = fileURLToPath(import.meta.url);

export default function routerExtension(pi: PiApiLike): void {
	startRouter(pi, {
		env: process.env,
		parseYaml: yamlParserFromPi(parseFrontmatter),
		piVersion: VERSION,
		enginesConfigFile: ENGINES_CONFIG,
		extensionFile: EXTENSION_FILE,
	});
}
