/**
 * The part of Pi's extension API the router uses, as structural types (type-only: nothing here runs).
 * Pi is not installed in this repo; these mirror @earendil-works/pi-coding-agent@1.8.0:
 *
 * - ExtensionFactory = (pi: ExtensionAPI) => void | Promise<void>   dist/core/extensions/types.d.ts:1576
 * - pi.on(event, handler)                                           dist/core/extensions/types.d.ts:1239-1275
 * - pi.setModel(model): Promise<boolean>; false = no auth for the
 *   model's provider                                                 dist/core/extensions/types.d.ts:1352-1356
 * - ctx.cwd, ctx.model, ctx.modelRegistry                            dist/core/extensions/types.d.ts:238-252
 * - ctx.abort(): stop the agent (switch test, floor_unmet_abort)     dist/core/extensions/types.d.ts:267;
 *                                                                     dist/core/extensions/runner.js:681-684
 * - ctx.hasUI, ctx.ui.notify (a no-op outside the TUI and RPC modes: dist/core/extensions/runner.js:137),
 *   ctx.getSystemPrompt()                                            dist/core/extensions/types.d.ts:96, 240,
 *                                                                     244, 277
 * - pi.registerCommand(name, {description, handler(args, ctx)})     dist/core/extensions/types.d.ts:1221-1227,
 *                                                                     1281
 * - pi.registerTool({name, label, description, promptSnippet, parameters, executionMode, execute})
 *                                                                     dist/core/extensions/types.d.ts:478-540, 1279
 * - tool result {content, details, isError}                         pi-agent-core dist/types.d.ts:370-386
 * - before_agent_start may return {message}: a custom message after the prompt, sent to the model as a
 *   user message                                                     dist/core/extensions/types.d.ts:1153-1157;
 *                                                                     runner.js:1157-1160; dist/core/messages.js:97-103
 * - ctx.modelRegistry.find(provider, modelId)                        dist/core/model-registry.d.ts:29
 * - AssistantMessage provider/model/usage/stopReason/errorMessage    pi-ai dist/types.d.ts:403-415
 * - AssistantMessage content: (TextContent|ThinkingContent|ToolCall)[]; ToolCall type "toolCall"
 *                                                                     pi-ai dist/types.d.ts:401, 289-293
 * - StopReason "stop"|"length"|"toolUse"|"error"|"aborted"|...       pi-ai dist/types.d.ts:338
 * - events: TurnStartEvent 850, TurnEndEvent 856, MessageEndEvent 876, BeforeProviderRequestEvent 718,
 *   AfterProviderResponseEvent 735, SessionCompactEvent 638, SessionShutdownEvent 662,
 *   ToolResultEvent 1013-1060                                        dist/core/extensions/types.d.ts
 */
import type { PiUsage } from "./trace.ts";
import type { ToolResultLike } from "./signals.ts";

export interface PiModelLike {
	provider: string;
	id: string;
}

export interface PiContextLike {
	cwd: string;
	model: PiModelLike | undefined;
	modelRegistry: { find(provider: string, modelId: string): PiModelLike | undefined };
	abort(): void;
	/** Optional here so tests can leave them out; Pi always sets them. */
	hasUI?: boolean;
	ui?: { notify(message: string, type?: "info" | "warning" | "error"): void };
	getSystemPrompt?(): string;
}

export interface AssistantMessageLike {
	role: "assistant";
	provider: string;
	model: string;
	usage: PiUsage;
	stopReason: string;
	errorMessage?: string;
	/** Text, thinking and tool-call blocks; only the block types are read. */
	content?: readonly { type: string }[];
}

export type MessageLike = AssistantMessageLike | { role: Exclude<string, "assistant"> };

export interface PiEvents {
	turn_start: { type: "turn_start"; turnIndex: number; timestamp: number };
	turn_end: { type: "turn_end"; turnIndex: number; message: MessageLike };
	message_end: { type: "message_end"; message: MessageLike };
	before_provider_request: { type: "before_provider_request"; payload: unknown };
	after_provider_response: { type: "after_provider_response"; status: number; headers: Record<string, string> };
	tool_result: { type: "tool_result" } & ToolResultLike;
	session_compact: { type: "session_compact"; reason: "manual" | "threshold" | "overflow"; willRetry: boolean };
	session_shutdown: { type: "session_shutdown"; reason: string };
}

export type PiEventName = keyof PiEvents;

export interface CommandLike {
	description?: string;
	handler(args: string, ctx: PiContextLike): Promise<void>;
}

export interface ToolResultOut {
	content: { type: "text"; text: string }[];
	details: unknown;
	isError?: boolean;
}

export interface ToolLike {
	name: string;
	label: string;
	description: string;
	promptSnippet?: string;
	/** JSON Schema of the tool's arguments. */
	parameters: unknown;
	executionMode?: "sequential" | "parallel";
	execute(toolCallId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: unknown, ctx: PiContextLike): Promise<ToolResultOut>;
}

export interface BeforeAgentStartResultLike {
	message?: { customType: string; content: string; display: boolean };
}

export interface PiApiLike {
	on<E extends PiEventName>(event: E, handler: (event: PiEvents[E], ctx: PiContextLike) => Promise<undefined> | undefined): unknown;
	on(
		event: "before_agent_start",
		handler: (event: { type: "before_agent_start" }, ctx: PiContextLike) => Promise<BeforeAgentStartResultLike | undefined>,
	): unknown;
	setModel(model: PiModelLike): Promise<boolean>;
	registerCommand(name: string, options: CommandLike): void;
	registerTool(tool: ToolLike): void;
}
