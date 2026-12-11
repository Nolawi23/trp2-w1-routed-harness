/**
 * Stand-in for @earendil-works/pi-coding-agent in index.test.ts: the two exports index.ts imports.
 * Pi's parseFrontmatter parses the frontmatter with yaml 2.9 (dist/utils/frontmatter.js); this does the same.
 */
import YAML from "yaml";

export const VERSION = "1.8.0-stub";

export function parseFrontmatter(content: string): { frontmatter: unknown; body: string } {
	const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(content);
	if (!match) return { frontmatter: {}, body: content };
	return { frontmatter: YAML.parse(match[1]) ?? {}, body: match[2] };
}
