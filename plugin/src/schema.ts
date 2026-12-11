/**
 * A small strict schema checker shared by the policy, the engine config and the trace records.
 *
 * Nothing has a default: a missing key, an unknown key (with a "did you mean" hint when one is close)
 * or a value of the wrong type is reported with its dotted key path.
 */

export type Spec =
	| { kind: "int"; min: number; max?: number }
	| { kind: "number"; min?: number; max?: number; minExclusive?: boolean }
	| { kind: "string" }
	| { kind: "bool" }
	| { kind: "const"; value: string | number }
	| { kind: "enum"; values: readonly string[] }
	| { kind: "timestamp" }
	| { kind: "nullable"; inner: Spec }
	| { kind: "object"; keys: Readonly<Record<string, Spec>> }
	| { kind: "list"; item: Spec; minItems: number };

export interface Problem {
	/** Dotted key path, e.g. "models[1].tier"; "" for the whole document. */
	key: string;
	message: string;
}

export const int = (min: number, max?: number): Spec => ({ kind: "int", min, max });
export const num = (options: { min?: number; max?: number; minExclusive?: boolean } = {}): Spec => ({ kind: "number", ...options });
export const str: Spec = { kind: "string" };
export const bool: Spec = { kind: "bool" };
export const timestamp: Spec = { kind: "timestamp" };
export const constant = (value: string | number): Spec => ({ kind: "const", value });
export const oneOf = (values: readonly string[]): Spec => ({ kind: "enum", values });
export const nullable = (inner: Spec): Spec => ({ kind: "nullable", inner });
export const obj = (keys: Record<string, Spec>): Spec => ({ kind: "object", keys });
export const list = (item: Spec, minItems = 0): Spec => ({ kind: "list", item, minItems });

export const isMapping = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

export const describe = (value: unknown): string => {
	if (value === null || value === undefined) return "nothing";
	if (Array.isArray(value)) return "a list";
	if (typeof value === "object") return "a mapping";
	return `${typeof value} ${JSON.stringify(value)}`;
};

const join = (parent: string, key: string): string => (parent ? `${parent}.${key}` : key);

function editDistance(a: string, b: string): number {
	const row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let diagonal = row[0];
		row[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const above = row[j];
			row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
			diagonal = above;
		}
	}
	return row[b.length];
}

/** The allowed key an unknown key was most likely meant to be, if any is close. */
function closestKey(key: string, allowed: readonly string[]): string | undefined {
	const squash = (s: string) => s.toLowerCase().replace(/[-_\s]/g, "");
	let best: { key: string; distance: number } | undefined;
	for (const candidate of allowed) {
		const distance = squash(key) === squash(candidate) ? 0 : editDistance(key, candidate);
		if (distance <= Math.max(2, Math.floor(candidate.length / 5)) && (!best || distance < best.distance)) {
			best = { key: candidate, distance };
		}
	}
	return best?.key;
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Check `value` against `spec`, appending every problem found to `out`. `name` labels the root. */
export function checkSpec(spec: Spec, value: unknown, key: string, out: Problem[], name = "the document"): void {
	const label = key || name;
	switch (spec.kind) {
		case "object": {
			if (!isMapping(value)) {
				out.push({ key, message: `"${label}" must be a mapping, got ${describe(value)}` });
				return;
			}
			const allowed = Object.keys(spec.keys);
			for (const present of Object.keys(value)) {
				if (Object.hasOwn(spec.keys, present)) continue;
				const hint = closestKey(present, allowed);
				out.push({
					key: join(key, present),
					message: `unknown key "${join(key, present)}"${hint ? ` (did you mean "${join(key, hint)}"?)` : ""}`,
				});
			}
			for (const expected of allowed) {
				const child = join(key, expected);
				if (!Object.hasOwn(value, expected)) out.push({ key: child, message: `missing key "${child}"` });
				else checkSpec(spec.keys[expected], value[expected], child, out, name);
			}
			return;
		}
		case "list": {
			if (!Array.isArray(value)) {
				out.push({ key, message: `"${label}" must be a list, got ${describe(value)}` });
				return;
			}
			if (value.length < spec.minItems) out.push({ key, message: `"${label}" must list at least ${spec.minItems} item(s)` });
			value.forEach((item, index) => checkSpec(spec.item, item, `${key}[${index}]`, out, name));
			return;
		}
		case "nullable":
			if (value !== null) checkSpec(spec.inner, value, key, out, name);
			return;
		case "string":
			if (typeof value !== "string" || value.trim() === "") {
				out.push({ key, message: `"${label}" must be a non-empty string, got ${describe(value)}` });
			}
			return;
		case "bool":
			if (typeof value !== "boolean") out.push({ key, message: `"${label}" must be true or false, got ${describe(value)}` });
			return;
		case "timestamp":
			if (typeof value !== "string" || !ISO_UTC.test(value) || Number.isNaN(Date.parse(value))) {
				out.push({ key, message: `"${label}" must be an ISO-8601 UTC timestamp, got ${describe(value)}` });
			}
			return;
		case "const":
			if (value !== spec.value) {
				out.push({ key, message: `"${label}" must be ${JSON.stringify(spec.value)}, got ${describe(value)}` });
			}
			return;
		case "enum":
			if (typeof value !== "string" || !spec.values.includes(value)) {
				out.push({ key, message: `"${label}" must be one of ${spec.values.join(", ")}, got ${describe(value)}` });
			}
			return;
		case "int": {
			const ok = Number.isInteger(value) && (value as number) >= spec.min && (spec.max === undefined || (value as number) <= spec.max);
			if (!ok) {
				const range = spec.max === undefined ? `>= ${spec.min}` : `from ${spec.min} to ${spec.max}`;
				out.push({ key, message: `"${label}" must be an integer ${range}, got ${describe(value)}` });
			}
			return;
		}
		case "number": {
			const n = value as number;
			const ok =
				typeof value === "number" &&
				Number.isFinite(n) &&
				(spec.min === undefined || (spec.minExclusive ? n > spec.min : n >= spec.min)) &&
				(spec.max === undefined || n <= spec.max);
			if (!ok) {
				const parts: string[] = [];
				if (spec.min !== undefined) parts.push(`${spec.minExclusive ? ">" : ">="} ${spec.min}`);
				if (spec.max !== undefined) parts.push(`<= ${spec.max}`);
				const range = parts.length ? ` ${parts.join(" and ")}` : "";
				out.push({ key, message: `"${label}" must be a number${range}, got ${describe(value)}` });
			}
			return;
		}
	}
}

export function deepFreeze<T>(value: T): T {
	if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const child of Object.values(value)) deepFreeze(child);
	}
	return value;
}

/** Parse YAML text with `parseYaml`, turning a parser error into a Problem. */
export function parseYamlText(text: string, parseYaml: (text: string) => unknown, what: string): { raw?: unknown; problem?: Problem } {
	try {
		return { raw: parseYaml(text) };
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		return { problem: { key: "", message: `${what} is not valid YAML: ${reason}` } };
	}
}
