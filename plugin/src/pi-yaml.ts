/**
 * YAML parsing without a runtime dependency.
 *
 * Inside Pi 1.8.0 an extension can import only the modules Pi maps for it (typebox, the pi-* packages);
 * `yaml` is bundled into Pi and cannot be imported by name. Pi does export `parseFrontmatter` from
 * "@earendil-works/pi-coding-agent", which runs yaml 2.9.0's parse() on the text between a leading
 * "---" line and the next line that starts with "---" (dist/utils/frontmatter.js:4-25).
 *
 * This adapter wraps a policy document as frontmatter. A document that itself contains a line starting
 * with "---" would be cut short there, so it is refused instead.
 */
import type { YamlParser } from "./policy.ts";

/** The shape of Pi's export (dist/utils/frontmatter.d.ts:5). */
export type ParseFrontmatter = (content: string) => { frontmatter: unknown; body: string };

export function yamlParserFromPi(parseFrontmatter: ParseFrontmatter): YamlParser {
	return (text: string) => {
		const normalized = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
		const separator = normalized.split("\n").findIndex((line) => line.startsWith("---"));
		if (separator !== -1) {
			throw new Error(`line ${separator + 1} starts with "---"; the policy must be a single YAML document`);
		}
		return parseFrontmatter(`---\n${normalized}\n---\n`).frontmatter;
	};
}
