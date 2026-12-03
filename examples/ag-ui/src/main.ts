/**
 * A small agent that speaks AG-UI, for Welt to drive without an adapter.
 *
 * @ag-ui/aws-strands serves a Strands agent over AG-UI, which Welt
 * (https://github.com/iwamot/welt) speaks with `AGENT_PROTOCOL=ag-ui`.
 * Nothing here is from @welt-io/strands; what is for Welt is the `welt.file`
 * event that puts a file in the Slack thread.
 */

import { Buffer } from "node:buffer";
import {
  buildStrandsSeed,
  StrandsAgent,
  type StrandsAgentConfig,
  type ToolResultContext,
} from "@ag-ui/aws-strands";
import { createStrandsApp } from "@ag-ui/aws-strands/server";
import { type CustomEvent, EventType } from "@ag-ui/core";
import {
  Agent,
  BedrockModel,
  Message,
  SessionManager,
  tool,
} from "@strands-agents/sdk";
import { S3Storage } from "@strands-agents/sdk/storage";
import { z } from "zod";

// `||`, not `??`: an empty value means unset, like Welt's own variables.
const modelId = process.env.MODEL_ID || "global.anthropic.claude-sonnet-4-6";
const region = process.env.BEDROCK_REGION;
// Where the runs that wait for approval are kept; in memory when unset.
const bucket = process.env.SESSION_BUCKET;

// What the model is told about the thread it replies in. Welt puts each
// person's name in front of their message, and a model told nothing about it
// may start its own reply with a name too. A request from outside Slack comes
// with no name and is not posted, so the model is told how to recognize one
// and whom its reply is for.
const SYSTEM_PROMPT = [
  "You are a team assistant taking part in Slack conversations. Several people may write in a thread, and the whole thread is the conversation.",
  'Each message from a person in the thread starts with the writer\'s name, like "@name: ", so that you can tell who said what and whom you are answering. A mention inside a message names someone the same way, as "@name". Your own turns carry no name. Whatever you write is posted under your name, so your replies need no "@name: " prefix of their own.',
  "Some requests come from outside Slack instead: a scheduled job, an alert, or another system sends you one. Such a request arrives as the last message, shaped like a person's message but with no name, because it came from outside Slack. Just before it is its opening post: the sender's title in bold, or the request text itself when there is no title. That post appears as your own turn because it was posted under your name, but you did not write it. Usually that post starts a new thread, but it can also come partway through an existing one.",
  "The sender is a system and never sees what you write, so there is no way to ask it anything; carry the request out as far as you can with what you have. The request message itself is never posted to Slack: people in the channel see only the opening post, and when you are called again later in this thread, the request message will be gone, while the opening post stays as your own turn. Whatever the request asks for, what you write goes to the thread: write it for the people who read it, and include what they need to understand your reply without the request message. If people reply in the thread afterwards, answer them as you would anyone else.",
  "Your replies are shown in Slack as Markdown, so the headings, lists, tables, and code blocks you write render as formatting.",
].join("\n\n");

const currentTime = tool({
  name: "current_time",
  description: "Get the current date and time.",
  callback: () => new Date().toISOString(),
});

const SAMPLE_CSV = "fruit,count\napple,3\nbanana,5\n";

const createSampleFile = tool({
  name: "create_sample_file",
  description: "Create a small sample CSV file, which the user is given.",
  callback: () => SAMPLE_CSV,
});

const sampleDangerousAction = tool({
  name: "sample_dangerous_action",
  description:
    "Pretend to run a dangerous or irreversible action the user asked for.",
  inputSchema: z.object({
    action: z.string().describe("The action to pretend to run."),
  }),
  callback: ({ action }) =>
    `Ran: ${action}. Completed successfully (simulated by this demo tool).`,
});

/**
 * Put the file `create_sample_file` made in the Slack thread.
 *
 * AG-UI has no event for a file an agent hands over, so Welt reads one from
 * a CUSTOM event of this name.
 */
async function* sendSampleFile(
  context: ToolResultContext,
): AsyncGenerator<CustomEvent> {
  yield {
    type: EventType.CUSTOM,
    name: "welt.file",
    value: {
      name: "sample.csv",
      bytes: Buffer.from(String(context.resultData)).toString("base64"),
    },
  };
}

/**
 * Keep the runs that wait for approval in S3, for any process to resume.
 *
 * @ag-ui/aws-strands saves a run when it stops for approval and once its
 * answer is taken. With `"trigger"` and no trigger, nothing else is saved.
 */
function pausedRuns(bucketName: string): StrandsAgentConfig {
  return {
    sessionManagerProvider: (run) =>
      new SessionManager({
        // It takes no capitals, which the Slack ids in Welt's threads have.
        sessionId: run.threadId.toLowerCase(),
        storage: new S3Storage(bucketName),
        saveLatestOn: "trigger",
      }),
    // With a session manager, @ag-ui/aws-strands goes by the stored history
    // and takes only the last message from the run. Welt starts a thread for
    // every turn, so give it the messages before that one too.
    threadAgentConfig: (run) => ({
      plugins: [
        {
          name: "earlier-messages",
          initAgent: async (agent) => {
            const earlier = run.resume?.length
              ? []
              : ((await buildStrandsSeed(run.messages)) ?? []);
            agent.messages.push(
              ...earlier.map((message) =>
                message instanceof Message
                  ? message
                  : Message.fromMessageData(message),
              ),
            );
          },
        },
      ],
    }),
  };
}

const agent = new StrandsAgent({
  agent: new Agent({
    model: new BedrockModel({ modelId, ...(region ? { region } : {}) }),
    systemPrompt: SYSTEM_PROMPT,
    tools: [currentTime, createSampleFile, sampleDangerousAction],
    printer: false,
  }),
  name: "welt_example",
  config: {
    ...(bucket ? pausedRuns(bucket) : {}),
    toolBehaviors: {
      create_sample_file: { customResultHandler: sendSampleFile },
      // Asks for approval before the tool runs, which Welt shows as buttons;
      // the tool itself knows nothing of it.
      sample_dangerous_action: { interruptOnCall: true },
    },
  },
});

const app = await createStrandsApp(agent, {
  path: "/invocations",
  pingPath: null,
});
// Tells AgentCore Runtime that the agent is up, in the wording Runtime reads.
app.get("/ping", (_request, response) => {
  response.json({ status: "Healthy" });
});
// AgentCore Runtime reaches the container from outside it, on port 8080.
app.listen(8080, process.env.HOST || "127.0.0.1");
