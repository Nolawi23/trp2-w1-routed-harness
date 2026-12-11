/**
 * Type-checking only: Pi is not installed in this repo. The two exports index.ts uses, as published in
 * @earendil-works/pi-coding-agent@1.8.0 (dist/config.d.ts:109, dist/utils/frontmatter.d.ts:5).
 */
declare module "@earendil-works/pi-coding-agent" {
	export const VERSION: string;
	export function parseFrontmatter(content: string): { frontmatter: unknown; body: string };
}
