#!/usr/bin/env node
// Trusted controller. The provider receives only the conversation on stdin.
// The model has no direct filesystem access. Use a tool-free provider.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { invoke, toolNames } from "./tools.mjs";
const tools = [];
const input = JSON.parse(readFileSync(0, "utf8"));
const provider = process.env.SWARCH_PROVIDER;
if (!provider?.startsWith("/"))
  throw Error("Set SWARCH_PROVIDER to a trusted absolute executable");
const transcript = [{ role: "user", content: JSON.stringify(input) }];
const instructions =
  (input.explicitTools
    ? 'Recommended first read is {"read":["arch"]} for a focused brief. Optional alternatives include arch TEXT, dependencies TARGET, constraints TARGET, context TARGET, tests TARGET and impact. '
    : "") +
  'Solve the repository task. Reply as a single JSON object. To read the project, return {"read":["rg","pattern","path"]} or other argv for cat, ls, head, tail, git diff. Working directory is the project root. For a final answer return {"answer":{...}} with exactly the requested fields. Use relative paths. No markdown.';
let tokens = 0;
for (let commands = 0; commands <= 15; commands++) {
  const turn = spawnSync(provider, [], {
    cwd: tmpdir(),
    input: JSON.stringify({ instructions, transcript }),
    encoding: "utf8",
    timeout: 45000,
    maxBuffer: 1 << 20,
  });
  if (turn.status !== 0) throw Error("Provider failed");
  const { message, usage } = JSON.parse(turn.stdout);
  if (
    Number.isSafeInteger(usage?.total_tokens) &&
    usage.total_tokens > 0 &&
    tokens !== null
  )
    tokens += usage.total_tokens;
  else tokens = null;
  if (Object.hasOwn(message, "answer")) {
    console.log(
      JSON.stringify({ answer: message.answer, tokens, commands, tools }),
    );
    break;
  }
  if (
    commands === 15 ||
    !Array.isArray(message.read) ||
    !message.read.every((x) => typeof x === "string")
  )
    throw Error("Invalid request or exhausted command limit");
  if (input.explicitTools && toolNames.includes(message.read[0])) {
    const [cmd, ...args] = message.read;
    const { text, event } = invoke(process.cwd(), cmd, args, input.prompt);
    tools.push(event);
    transcript.push(
      { role: "assistant", content: JSON.stringify(message) },
      {
        role: "user",
        content: JSON.stringify({ exit: event.exit, output: text }),
      },
    );
    continue;
  }
  const read = spawnSync(
    process.execPath,
    [process.env.SWARCH_READER, ...message.read],
    { encoding: "utf8", timeout: 6500, maxBuffer: 131072 },
  );
  if (read.error) throw read.error;
  if (read.status === 125 || read.signal) throw Error("Reader unavailable");
  transcript.push(
    { role: "assistant", content: JSON.stringify(message) },
    {
      role: "user",
      content: JSON.stringify({
        exit: read.status,
        output: (read.stdout + read.stderr).slice(0, 12000),
      }),
    },
  );
}
