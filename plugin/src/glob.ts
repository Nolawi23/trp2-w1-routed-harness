/**
 * Path globs for policy floors, with no dependencies.
 *
 * Supported: `**` as a whole segment (any number of directories, including none), `*` (any characters
 * within one segment), `?` (one character within a segment). Anything else is matched literally.
 * Unsupported syntax ([...], {...}, leading !, backslashes) is refused by globProblem() so the policy
 * loader can reject it instead of matching something the author did not mean.
 *
 * Globs match paths relative to the task's working directory, with "/" separators.
 */
import * as path from "node:path";

/** Why a glob is refused, or null if it is supported. */
export function globProblem(glob: string): string | null {
	if (glob.length === 0) return "is empty";
	if (glob.startsWith("/")) return "must be relative to the working directory (no leading /)";
	if (glob.startsWith("!")) return "uses negation (!), which is not supported";
	if (glob.includes("\\")) return "must use / as the separator";
	if (/[[\]{}]/.test(glob)) return "uses [...] or {...}, which is not supported";
	for (const segment of glob.split("/")) {
		if (segment === "") return "has an empty path segment";
		if (segment.includes("**") && segment !== "**") return 'uses "**" inside a segment; "**" must be a whole segment';
	}
	return null;
}

const escapeChar = (ch: string): string => (/[.+^$()|\\]/.test(ch) ? `\\${ch}` : ch);

/** Compile a supported glob to an anchored regular expression. Throws on unsupported syntax. */
export function globToRegExp(glob: string): RegExp {
	const problem = globProblem(glob);
	if (problem) throw new Error(`glob "${glob}" ${problem}`);
	const segments = glob.split("/");
	let source = "^";
	segments.forEach((segment, index) => {
		const last = index === segments.length - 1;
		if (segment === "**") {
			source += last ? ".*" : "(?:[^/]+/)*";
			return;
		}
		for (const ch of segment) {
			source += ch === "*" ? "[^/]*" : ch === "?" ? "[^/]" : escapeChar(ch);
		}
		if (!last) source += "/";
	});
	return new RegExp(`${source}$`);
}

export function globMatches(glob: string, repoPath: string): boolean {
	return globToRegExp(glob).test(repoPath);
}

/**
 * A tool's path argument as a path relative to the working directory, with "/" separators.
 * Paths outside the working directory stay absolute, so relative globs never match them.
 */
export function repoRelative(toolPath: string, cwd: string): string {
	const absolute = path.resolve(cwd, toolPath);
	const relative = path.relative(cwd, absolute);
	if (relative === "" || relative.split(path.sep)[0] === ".." || path.isAbsolute(relative)) {
		return absolute.split(path.sep).join("/");
	}
	return relative.split(path.sep).join("/");
}
