/**
 * The part of Pi's extension API the router uses, as structural types (type-only: nothing here runs).
 * Pi is not installed in this repo; these mirror @earendil-works/pi-coding-agent@1.8.0:
 *
 * - ExtensionFactory = (pi: ExtensionAPI) => void | Promise<void>   dist/core/extensions/types.d.ts:1576
 * - pi.on(event, handler)                                           dist/core/extensions/types.d.ts:1239-1275
 * - pi.setModel(model): Promise<boolean>; false = no auth for the
 *   model's provider                                                 dist/core/extensions/types.d.ts:1352-1356
 * - ctx.cwd, ctx.model, ctx.modelRegistry                            dist/core/extensions/types.d.ts:238-252
 * - ctx.abort(): stop the agent (used only by the switch test)       dist/core/extensions/types.d.ts:267;
 *                                                                     dist/core/extensions/runner.js:681-684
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

export interface PiApiLike {
	on<E extends PiEventName>(event: E, handler: (event: PiEvents[E], ctx: PiContextLike) => Promise<undefined> | undefined): unknown;
	setModel(model: PiModelLike): Promise<boolean>;
}
