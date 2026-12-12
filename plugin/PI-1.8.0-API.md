# Pi 1.8.0 extension API: what the routing plugin can use

Read on 11 Dec 2026 from the published tarballs (`npm pack`, nothing installed or run):
`@earendil-works/pi-coding-agent@1.8.0` (**pca**), `@earendil-works/pi-agent-core@1.8.0` (**pac**),
`@earendil-works/pi-ai@1.8.0` (**ai**). Paths are inside each tarball's `package/`.
Line numbers in `dist/core/...` are from the unbundled build. The `pi` binary (`bin` → `dist/bundle/cli.js`)
runs the same code bundled into `dist/bundle/chunks/`, where it is minified and has no useful line numbers.

## 1. Loading an extension

| Question | Answer | Where |
|---|---|---|
| Files | `*.ts` or `*.js`; a directory loads `package.json` `pi.extensions`, else `index.ts`, else `index.js` | pca `dist/core/extensions/loader.js:612-614, 624-652` |
| Auto-discovery | `<cwd>/.pi/extensions/`, then `<agentDir>/extensions/`, one level deep | loader.js:663-690, 708-713 |
| Project-local trust | `.pi/extensions` loads only after the project is trusted | pca `docs/extensions.md:127` |
| Agent dir | `PI_CODING_AGENT_DIR`, else `~/.pi/agent` | pca `dist/config.js:495, 517-523` |
| Flags | `--extension` / `-e <path>` (repeatable); `--no-extensions` / `-ne` turns off discovery, explicit `-e` still loads | pca `dist/cli/args.js:193-198, 362-363` |
| Settings | `settings.json` `"extensions": [paths]` | docs/extensions.md:138-151 |
| Entry point | default export must be a function `(pi: ExtensionAPI)`; async allowed and awaited | loader.js:512-520, 545, 560-561; docs/extensions.md:213 |
| TypeScript without a build step | yes: loaded with jiti 2.7.0. The published bundle sets `isBundledNode = true`, so jiti runs with `virtualModules` and `tryNative: false` | docs/extensions.md:211; loader.js:499-512; bundle `chunks/chunk-EANOEWGP.js` (`isBundledNode=!0`) |
| Sibling files | import with the `.ts` extension, as Pi's examples do | pca `examples/extensions/subagent/index.ts:36`, `plan-mode/index.ts:19` |
| Pi modules an extension can import | typebox (+`/compile`, `/value`), `@earendil-works/pi-agent-core`, `pi-tui`, `pi-ai` (+`/compat`, `/models`, `/oauth`, `/providers/all`), `pi-coding-agent`, and the `@mariozechner/*` aliases | pca `dist/core/extensions/virtual-modules.js:14-41` |
| Its own dependencies | "Add a `package.json` next to your extension (or in a parent directory), run `npm install`, and imports from `node_modules/` are resolved automatically." Node built-ins are available | docs/extensions.md:168, 184 |
| YAML | Pi depends on `yaml` 2.9.0 but compiles it into the bundle; `yaml` is not a virtual module, so `import "yaml"` fails without our own `node_modules`. **Pi exports `parseFrontmatter`**, which runs yaml 2.9.0 `parse()` on frontmatter text | pca `package.json` deps; `dist/index.d.ts:40`, `dist/index.js:48`; `dist/utils/frontmatter.js:1-25`; bundle `chunks/chunk-QVZ3O23J.js` (exports) → `chunks/virtual-modules-VNIAJLNI.js` |

## 2. Hooks

Turn order, from the docs: `turn_start` → model request (`context`, `context_with_system`, `before_provider_headers`,
`before_provider_request`, `after_provider_response`, `provider_stream_event` + `message_*`) → tool calls
(`tool_execution_start`, `tool_call`, `tool_execution_update`, `tool_result`, `tool_execution_end`) → `turn_end`
(docs/extensions.md:338-371).

| Need | Hook | Where |
|---|---|---|
| Before each LLM call | `context` ("Fired before each LLM call", can rewrite messages). Runs inside `streamAssistantResponse`, **after** the request's model is fixed | pca `dist/core/extensions/types.d.ts:697-707`; `dist/core/sdk.js:277-281`; pac `dist/agent-loop.js:265-276` |
| | `turn_start` (`turnIndex`, `timestamp`), emitted and awaited **before** the model is fixed | types.d.ts:849-854; pac agent-loop.js:118 |
| Provider payload | `before_provider_request` (`payload: unknown`; returning a value replaces it) | types.d.ts:717-721, 1115; sdk.js:224-229; `runner.js:1081-1090`; docs:864-881 |
| After each response | `message_end` with `message.role === "assistant"`: `AssistantMessage.usage`, `.provider`, `.model`, `.stopReason`, `.errorMessage` | types.d.ts:875-879; ai `dist/types.d.ts:399-415` |
| | `turn_end` (`message`, `toolResults`, `outcome`) | types.d.ts:855-863 |
| | `after_provider_response` (HTTP `status`, `headers` only) | types.d.ts:731-739 |
| Model change | `pi.setModel(model): Promise<boolean>` (false without auth for the provider); `ctx.modelRegistry.find(provider, id)` gets a `Model` | types.d.ts:1352-1356; `agent-session.js:2945-2950`; docs:1957-1969 |
| | `AgentSession.setModel` sets `agent.state.model`, appends a `model_change` entry, re-applies the thinking level, emits `model_select` | agent-session.js:2149-2166 |
| | `model_select` (`model`, `previousModel`, `source: "set" \| "cycle" \| "restore"`), only when the model really changes; not fired on session restore | types.d.ts:911-918; agent-session.js:2133-2142; docs:935 |
| `/route` command | `pi.registerCommand("route", { description, handler: async (args, ctx) => … })`. Commands run only from typed or RPC input; Harbor's `pi --print` run sends the task text, so `/route` is for interactive use | loader.js:251-264; docs:1754-1787, 315 |
| Session start / end | `session_start` (`reason: startup \| reload \| new \| resume \| fork`), `session_shutdown` (`reason: quit \| reload \| new \| resume \| fork`) | types.d.ts:599-606, 661-667 |
| | per run: `agent_start` / `agent_end`; `agent_settled` is the final idle signal | types.d.ts:771-779, 828-833; docs:336 |
| Compaction | `session_before_compact` (can cancel or replace), `session_compact` (`compactionEntry`, `reason: manual \| threshold \| overflow`, `willRetry`), `session_compact_failed` | types.d.ts:625-660 |
| | threshold compaction runs before the next turn's request | agent-session.js:495-504, 611-613 |
| Tool calls | `tool_call` (`toolName`, `toolCallId`, mutable `input`; can block) | types.d.ts:959-1012 |
| Tool results | `tool_result` (`input`, `content`, `details`, `structuredContent?`, `isError`, `usage?`) | types.d.ts:1013-1067; emitted at agent-session.js:420-434 |
| | `tool_execution_end` fires for every finished call, including blocked and invalid ones | types.d.ts:899-910; docs:369 |
| **bash exit code** | not in `details` (`BashToolDetails` = truncation, fullOutputPath, fullOutputError). It is `structuredContent.exit_code`; a non-zero exit also gives `isError: true` and text ending "Command exited with code N". Timeout and abort throw, so there is no `structuredContent` | pca `dist/core/tools/bash.d.ts:28-33`; `bash.js:40-47, 302-343` |
| **edit paths and lines** | `input.path`, `input.edits[{oldText, newText}]`; `details.patch` (unified diff: line ranges come from its `@@` hunk headers), `details.diff`, `details.firstChangedLine?` | `tools/edit.d.ts:5-24` |
| write | `input.path`, `input.content`; `details` undefined | `tools/write.d.ts:4-7`; types.d.ts:1046-1049 |
| Context size | `ctx.getContextUsage()` → `{ tokens \| null, contextWindow, percent }` (null right after compaction) | types.d.ts:222-228, 272-273 |

## 3. Usage fields (the 9 Dec observation)

Confirmed, with two corrections: `cost` is an object, and there are optional fields.
`Usage` = `input`, `output`, `cacheRead`, `cacheWrite`, `cacheWrite1h?` (Anthropic only), `reasoning?`, `imageOutput?`,
`totalTokens`, `cost { input, output, cacheRead, cacheWrite, total, totalFromProvider? }` (ai `dist/types.d.ts:303-337`).

Google: `input = promptTokenCount - cachedContentTokenCount`, `cacheRead = cachedContentTokenCount`, `cacheWrite = 0`,
`totalTokens = totalTokenCount` (ai `dist/api/google-generative-ai.js:174-179`). So `input` is the uncached part,
and the prompt size is `input + cacheRead + cacheWrite`.

Pi's own cache warmer (default mode `"idle"`, pca `dist/core/settings-defaults.js:64`) warms only models with a
`promptCache` TTL in the catalog (ai `dist/cache-warming.js:26-33`); `google.json` has none, so it never warms Gemini.

## 4. Sub-agent example (`examples/extensions/subagent/`)

Each sub-agent is a separate `pi` process (README.md:7). `index.ts:389-434` builds
`--mode json -p --no-session [--model M] [--thinking L] [--tools a,b] [--append-system-prompt <tmp file>] "Task: …"`.
`getPiInvocation` (292-310) re-runs `process.execPath` with `process.argv[1]`, and `spawn` (498-502) starts it in the
task cwd. The parent reads JSON lines and adds up `usage` from each assistant `message_end` (445-475).
A fresh context comes from a new process with no session file, whose only prompt is the task.
The child gets discovered extensions (agent dir, `.pi/extensions`) but not the parent's `-e` paths (nothing passes them
on), so a router loaded with `-e` would not run inside a sub-agent.

## 5. Does `setModel` during a run take effect at the next LLM call?

By the source, yes, if it lands before that call's request is prepared. Per call:
1. `prepareNextTurn` → model from `agent.state.model` (pac agent-loop.js:98-110; pca agent-session.js:634)
2. `turn_start` emitted and awaited (pac agent-loop.js:118)
3. `prepareRequest` → Pi reads `this.agent.state.model` (pac agent-loop.js:128-144; pca agent-session.js:507-530)
4. `streamAssistantResponse` → `context` event → `streamFunction(config.model, …)` (pac agent-loop.js:146, 265-276)

`setModel` writes `agent.state.model` (agent-session.js:2155). Agent events are awaited by listeners (pac agent.js:436-437),
and extension handlers are awaited (agent-session.js:828). So `pi.setModel` called from `turn_end`, `tool_result`,
`message_end` or `turn_start` applies to the next request. Called from `context` or `before_provider_request`, it is
too late for that request and applies to the one after.

Alternative: `pi.registerVirtualModel({ provider, id, route(request, ctx) })` decides the physical model for each
request at step 3 (agent-session.js:529-556). `request.reason` is `user | continuation | retry | direct`. Router state is
kept on the session branch and survives compaction. The run selects it with `--model provider/id`
(docs/virtual-models.md:3-5, 63-110; `examples/extensions/jev-router.ts`). Not tested with Harbor.

## 6. Commands, a tool and a sub-task (plugin 0.6.0: `/route`, `/route off`, `subtask`)

Read on 12 Dec 2026 from the same tarballs.

| Question | Answer | Where |
|---|---|---|
| Register a command | `pi.registerCommand(name, { description?, getArgumentCompletions?, handler(args, ctx) })` | pca `dist/core/extensions/types.d.ts:1221-1227, 1281` |
| How a typed `/name args` runs | split at the first space; the extension command runs at once, even while the agent streams, and no prompt is sent | pca `dist/core/agent-session.js:1723-1732, 1821-1843` |
| Show text from a command | `ctx.ui.notify(message, "info" \| "warning" \| "error")`; `ctx.hasUI` is false in print and JSON mode, where `notify` does nothing | types.d.ts:96, 240, 244; pca `dist/core/extensions/runner.js:137` |
| Register a tool | `pi.registerTool({ name, label, description, promptSnippet?, parameters, executionMode?, execute(toolCallId, params, signal, onUpdate, ctx) })` | types.d.ts:478-540, 1279 |
| Tool parameters without TypeBox | any JSON Schema: Pi compiles it with its own validator; Gemini gets it as `parametersJsonSchema` | ai `dist/utils/validation.js:40-55`; ai `dist/api/google-shared.js:426-445` |
| One tool call at a time | `executionMode: "sequential"` on one tool makes the whole batch sequential | pac `dist/agent-loop.js:374` |
| Report a tool failure without throwing | return `{ content, details, isError: true }` | pac `dist/types.d.ts:370-386`; `dist/agent-loop.js:582` |
| Add a message at the start of a run | a `before_agent_start` handler returns `{ message: { customType, content, display } }`; Pi sends custom messages to the model as user messages | types.d.ts:748-770, 1153-1157; runner.js:1144-1177; pca `dist/core/messages.js:97-103` |
| The system prompt, for a size estimate | `ctx.getSystemPrompt()` | types.d.ts:277 |
| Child Pi with an explicit provider | `--provider P --model ID` (the form Harbor's adapter uses); resolved against every model, provider matched first | pca `dist/cli/args.js:100-105`; `dist/main.js:400-410`; `dist/core/model-resolver.js:307-335`; Harbor `agents/installed/pi.py:521-525` |
| Child's prompt on stdin | print mode reads piped stdin as the first message when stdin is not a TTY | pca `dist/main.js:54-71, 816-825`; Harbor `installed/pi.py:550-552` |
| The parent's `-e` plugin in the child | not passed on (section 4), so the plugin passes `--extension <its own index.ts>` | `plugin/src/subtask.ts` `childArgs` |
| Usage a child spends | `pi.appendUsage` adds a `usage` session entry, but Harbor counts only `message`, `compaction` and `branch_summary` entries, so the plugin does not use it: the `subtask` trace line carries the child's usage | pca `dist/core/session-manager.js:905-918`; Harbor `installed/pi.py:670-691` |

## Not found

- A bash exit code field in `BashToolDetails` (it is in `structuredContent.exit_code`, see above).
- Edit line ranges as numbers (only the unified `patch` and `firstChangedLine`).
- An implicit-cache lifetime for Google models in Pi's catalog (`promptCache` absent from `google.json`).
