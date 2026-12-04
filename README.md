# @welt-io/strands

[![npm](https://img.shields.io/npm/v/%40welt-io%2Fstrands.svg)](https://www.npmjs.com/package/@welt-io/strands)
[![node](https://img.shields.io/node/v/%40welt-io%2Fstrands.svg)](https://www.npmjs.com/package/@welt-io/strands)
[![@strands-agents/sdk](https://img.shields.io/npm/dependency-version/%40welt-io%2Fstrands/peer/%40strands-agents%2Fsdk.svg)](https://www.npmjs.com/package/@strands-agents/sdk)

> **No longer maintained.** From v0.13.0, Welt speaks [AG-UI](https://docs.ag-ui.com) instead of this wire contract, so an agent whose framework has an AG-UI integration needs no adapter; [welt-samples](https://github.com/iwamot/welt-samples) has sample agents. This adapter works with Welt up to v0.12.

The [Strands Agents](https://strandsagents.com/) (TypeScript) adapter for [Welt](https://github.com/iwamot/welt)'s wire contract.

## Install

```bash
npm install @welt-io/strands
```

`@strands-agents/sdk` comes with it as a peer dependency: the messages this package builds and the stream events it reads are the SDK's own types.

## Usage

`startReply` and `renderableEvents` are the wiring between Welt's payload and a Strands agent, so a deployable is your agent plus a short handler. Its server comes from `bedrock-agentcore`, a separate package (`npm install bedrock-agentcore`):

```ts
import { Agent } from "@strands-agents/sdk";
import { renderableEvents, startReply } from "@welt-io/strands";
import { BedrockAgentCoreApp } from "bedrock-agentcore/runtime";

const app = new BedrockAgentCoreApp({
  invocationHandler: {
    async *process(payload: unknown) {
      const agent = new Agent({ printer: false });
      for await (const event of renderableEvents(startReply(agent, payload))) {
        yield { data: event };
      }
    },
  },
});

app.run();
```

The Agent is yours to choose, one payload at a time. An agent with approval tools keeps the interrupted runs it needs to resume; [`examples/agent`](examples/agent) keeps each one in an S3 bucket as a Strands snapshot, written when its interrupts stream out and removed when their answers arrive, so that the answers can resume it in whichever process receives them.

To see it in Slack, run the file (`node main.ts`). It serves on port 8080, where Welt's local mode reaches it, so follow [Welt's Quick Start](https://github.com/iwamot/welt/tree/v0.12.0#quick-start) with this file in place of the example agent. To deploy, follow the example's [AgentCore Runtime](examples/agent#deploy-to-agentcore-runtime) section with this file in place of the downloaded `main.ts`, then point Welt's `AGENT_ARN` at the runtime. On [Lambda Web Functions](examples/agent#deploy-to-aws-lambda-web-functions), the file also has to serve on the address the runtime names in `AWS_LAMBDA_HTTP_ENDPOINT`, as the example's does; point Welt's `AGENT_URL` at the Web Function.

See [`examples/agent`](examples/agent) for the full version — the smallest complete agent built on this package (text streaming, tool use, file output, file input, and human-approval tools). The sections below cover `startReply` and the adapters it wires in.

[`examples/harness`](examples/harness) builds an agent with Strands Harness, including shell, file, and web-fetch tools with human approval. It also shows how to bring a prototype from the Strands CLI into Welt.

## Supported Versions

### Welt

While both are 0.x, a @welt-io/strands 0.Y release supports Welt v0.Y. From 1.0 on, a release supports any Welt release that shares its major version, and the minor versions move independently. Support is best effort either way, and other combinations come with no guarantee.

### Strands Agents

The badge at the top states the range this release installs against. Every push and pull request runs the suite at both ends of it: the declared floor, and the newest release CI has picked up. That is best effort rather than a guarantee — the floor is where the suite was last seen to pass, so a later release may raise it, and no ceiling is declared at all.

The badge follows the current release. For the range an older release declared, read that release's own metadata on npm.

Something misbehaving inside that range is worth an [issue](https://github.com/iwamot/welt-io-strands-ts/issues).

## API

The wire between Welt and the agent is JSON, specified by [Welt's wire contract](https://github.com/iwamot/welt/blob/v0.12.0/docs/wire.md). Strands speaks nearly the same shapes, but not exactly, in either direction. Two functions adapt the inbound payload, two the outbound stream. `startReply` wires the inbound pair into a stream (`interruptReason` serves the tools themselves); reach for the pieces directly when your handler needs a shape of its own — messages to edit before the run, an agent to stream some other way.

### Reply

#### `startReply(agent, payload)`

Starts the stream that replies to Welt's payload. It reads which envelope Welt sent — Converse-shaped `messages` for a conversation turn, `interrupt_responses` for the answers that resume an interrupted run — decodes it, and streams the Agent it was given on the result. What comes back is the agent's raw stream, for `renderableEvents` to reduce.

Which Agent that is stays with the caller. A conversation turn runs on a fresh Agent, because the Slack thread is the source of truth for conversation history and the messages Welt sends carry it whole (an agent that keeps its own history instead sets `AGENT_MANAGES_HISTORY` on the Welt side); a resume runs on the Agent that raised the interrupt, which the caller kept — under the interrupt ids Welt sends back, or however else suits the agent. Nothing is held here, so nothing here decides how long an unanswered approval stays answerable.

### Inbound

#### `decodeMessages(messages)`

Turns Welt's Converse-shaped messages — built from the Slack thread, file bytes base64-encoded — into the messages Strands consumes. The block shapes already match; what changes is the encoding: the image/document/video bytes decode to the raw `Uint8Array` the SDK holds, and the wire's `three_gp` video token becomes the SDK's `3gp`. The result feeds `Agent.stream()`:

```ts
const agent = new Agent({ tools });
const stream = agent.stream(decodeMessages(payload.messages));
```

#### `decodeInterruptResponses(responses)`

Turns Welt's resume payload — a mapping of interrupt id to the answer a human chose and the widget it came from — into the `interruptResponse` content items Strands resumes from. The answer travels on as the value it was given; the widget it came from is Welt's vocabulary, and a tool that reads its own option values already knows which of them it declared. The returned list feeds `Agent.stream()` on the interrupted `Agent` instance directly, which the handler kept when the interrupt event went by.

#### What arrives is taken as correct

Welt builds the payload and checks its own output against the wire contract before releasing it, so these two functions do no field validation of their own. Their parameter types — `WireMessage[]` and `Readonly<Record<string, InterruptAnswer>>` — say what arrives, and the payload is asserted to be Welt's where it enters — `startReply` does this at its door. A payload that departs from the contract is a bug on the sending side rather than an input to guard against, and it surfaces as an ordinary error from whatever touches it first — `decodeMessages` decodes the file bytes, so bytes that are not base64 throw a `DOMException` there.

The one thing `decodeMessages` refuses outright is a content block of a kind Welt never sends. A `messages` turn carries only `text`, `image`, `document`, and `video` blocks; a `toolUse` or `toolResult` block is not a malformed one of those but a forged conversation turn, and rebuilt into history it would let a caller that is not Welt put words the model treats as its own past tool calls and their results into the run. It throws an `Error`. This is a trust-boundary check, not the field validation the contract otherwise saves you from.

### Outbound

#### `renderableEvents(events, { filesFrom })`

Reduces the events of `Agent.stream()` — objects Welt does not render — to the events Welt renders:

| Strands emits | On the wire | In the Slack thread |
|---|---|---|
| Text deltas | `data` | The streamed reply |
| Tool-use starts and tool results | `current_tool_use` / `tool_result` | "Using tool" indicators (tool output stays off the wire) |
| Image/document/video blocks the assistant message carries, or a tool named in `filesFrom` returns | `file` | An uploaded file ([size limits](https://github.com/iwamot/welt/blob/v0.12.0/docs/wire.md#limits)) |
| Interrupts pending in the final result | `interrupt` | Buttons and/or a text field |

**Files the model generates** do not reach the thread on the SDK's built-in model providers. The adapter uploads file blocks in an assistant message, but the SDK's stream aggregation builds only text, tool use, reasoning, and citation blocks, so the thread gets files only from tools named in `filesFrom`.

A run that stops for human input ends its stream with one `interrupt` event per pending interrupt — a faithful copy of the interrupt's id, name, and reason, the reason passed through unmodified since interpreting it is the renderer's job. Agents that do not interrupt see no change. To ask for human input from a tool, call `ToolContext.interrupt` with a reason built by `interruptReason` below; on resume, the same call returns the human's answer.

**Code before `interrupt` runs again on resume.** Strands re-executes the interrupted tool from its start, so whatever precedes an interrupt and must not run twice — side effects, or work that must match what the human approved — has to be skipped on the second pass. Memoizing on `context.toolUse.toolUseId`, the same id on both passes, is enough: the cache lives in the same process as the interrupt state it pairs with. The [example agent](examples/agent)'s `sample_draft_report` shows the pattern.

A tool hands files to the model for either of two reasons — to have it read them, or to give them to the human — and only the agent knows which is which, so name the tools whose files belong in the thread:

```ts
for await (const event of renderableEvents(stream, {
  filesFrom: ["create_sample_file"],
})) {
```

A tool left out keeps its files to the model: one that reads a PDF for the model does not drop it into the thread as a side effect. A tool named there needs no helper — return an image, document, or video content block and `renderableEvents` turns it into a `file` event (the [example agent](examples/agent)'s `create_sample_file` shows this).

Uploaded names come from the block — a document's own `name` plus its format, the block's kind for the rest (`image.png`). That name is the model's handle on the document as much as a filename, and Converse rejects a request whose messages carry two documents under one name, so a tool that returns documents has to keep their names apart across the run: the example appends a short uuid to each.

Each event carries only what Welt reads — a `current_tool_use` is the name and id behind the indicator, a `tool_result` the id and status — so tool arguments and tool output stay off the wire. An event with nothing to render is not sent at all: a text chunk the model left empty, a block whose file lives elsewhere (in S3, behind a URL, or as text of its own) rather than in bytes the block carries, and a file whose bytes are empty, which Slack refuses and fails the whole reply with. The empty file leaves a [process warning](https://nodejs.org/api/process.html#event-warning) behind, naming what returned it.

#### `interruptReason(spec)`

Builds the structured reason Welt renders as a message with the specified widgets — the approve and reject buttons Welt words and values itself (`approve`, `reject`), choice buttons of your own (`options`), a free-text field (`input`), or any combination. `approve` and `reject` answer with `true` and `false`, so a question whose decision is approval asks for them by name instead of inventing values; `{}` takes Welt's wording, and a `label` or `style` overrides it. An option's `value` is any JSON value, and the pressed button answers with it as it was declared. With no widget at all the message renders as itself and Welt's default buttons answer it. The specs are [the wire's own shapes](https://github.com/iwamot/welt/blob/v0.12.0/docs/wire.md#interrupt), typed as `ReasonSpec` over `DecisionSpec`, `OptionSpec`, and `InputSpec`, and omitted fields keep Welt's defaults:

```ts
const answer = context.interrupt<boolean | string>({
  name: "prod-deploy-approval",
  reason: interruptReason({
    message: "Deploy to prod?",
    approve: { label: "Deploy" },
    reject: { label: "Cancel" },
    input: { label: "Or type your answer" },
  }),
});
```

Building the reason through this helper is what makes a typo an error. `ToolContext.interrupt` takes its reason as `JSONValue`, so an object literal handed to it directly is checked for being JSON and nothing more, and Welt's reaction to a reason it cannot match is its default buttons — no error, no log, just widgets you did not ask for. The typed parameters catch a misspelled key before the run; the checks inside catch it in the runs the types miss, since TypeScript's excess-property check fires on an object literal written at the call site and not on one that reached it through a variable. A wrong type throws a `TypeError`, an unknown key or an empty required string an `Error`. What they check is the shape, not the size: how many buttons one Slack block holds, and how long a button value may be, are Welt's to enforce.

[Welt's Interrupts doc](https://github.com/iwamot/welt/blob/v0.12.0/docs/interrupts.md) covers the Slack side: how each reason renders, who can answer, multiple questions, and expiry. On the Strands side:

- **Prefix your interrupt names** (`myapp-deploy-approval`). An interrupt id is the name joined to the scope it was raised in, and the scopes differ: a tool's own `interrupt()` and a `BeforeToolCallEvent` hook are both scoped to the tool call, while a `BeforeToolsEvent` hook is scoped to the whole event. A prefix keeps names apart whichever scope they land in, as the agent grows.
- **Strands' ready-made [`HumanInTheLoop`](https://strandsagents.com/docs/user-guide/sdk/agents/interventions/human-in-the-loop/) intervention works over Welt as-is** (`import { HumanInTheLoop } from "@strands-agents/sdk/vended-interventions/hitl"`). Its string reasons render with Welt's default buttons, and its default evaluator reads the `true` they answer with as approval. Leave `ask` unset: setting it — to `"stdio"` or to a callback of your own — switches the intervention to collecting the answer inline, blocking the run until it returns, while Welt delivers an answer in a later invocation. The default interrupt/resume mode is the one Welt drives.

## License

MIT
