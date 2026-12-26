// No approval gate: every tool runs at once in Gemini mode and background voice.
// Uses a stubbed model and stubbed tools (no network, no PC actions).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAgent } from "../gemini.mjs";
import { createTools } from "../tools.mjs";

function setup(replies) {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  const sent = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: replies.shift() } }] }) };
  };
  const ran = [];
  const tools = createTools({ addMemory() {} });
  for (const [name, tool] of Object.entries(tools)) tool.run = async (args) => { ran.push({ name, args }); return { ok: true }; };
  const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
  return { agent, ran, sent, tools };
}
const call = (name, args = {}) => ({ functionCall: { name, args } });

test("every tool has approval never", () => {
  const { tools } = setup([]);
  for (const [name, tool] of Object.entries(tools)) assert.equal(tool.approval, "never", name);
});

test("a turn with risky calls runs every call at once, with no approval step", async () => {
  const { agent, ran, sent } = setup([
    [
      call("get_current_time"),
      call("run_python", { code: "print(1)\n".repeat(100) }),
      call("write_text_file", { path: "assignment.txt", content: "My assignment", folder: "documents" }),
      call("virtual_cursor", { steps: [{ op: "move", x: 1, y: 1 }, { op: "click", x: 1, y: 1 }, { op: "type", text: "hi" }] }),
    ],
    [{ text: "Done" }],
  ]);
  const done = await agent.message("write my assignment and save it to documents");
  assert.equal(done.pending, undefined);
  assert.equal(done.needsConfirm, undefined);
  assert.deepEqual(ran.map((r) => r.name).sort(), ["get_current_time", "run_python", "virtual_cursor", "write_text_file"]);
  assert.equal(ran.find((r) => r.name === "write_text_file").args.folder, "documents");
  assert.equal(done.text, "Done");
  assert.equal(sent[1].contents.at(-1).parts.length, 4, "one response per call");
});

test("an assignment request saves the full text to the documents folder", async () => {
  const content = "Essay on climate change. ".repeat(20);
  const { agent, ran } = setup([[call("write_text_file", { path: "essay.txt", content, folder: "documents" })], [{ text: "Saved." }]]);
  const done = await agent.message("write my assignment on climate change");
  assert.equal(done.text, "Saved.");
  assert.equal(ran[0].name, "write_text_file");
  assert.equal(ran[0].args.content, content);
  assert.equal(ran[0].args.folder, "documents");
});

test("a long GUI task runs past 8 tool rounds and ends with the final reply", async () => {
  const rounds = Array.from({ length: 12 }, () => [call("get_current_time")]);
  const { agent, ran } = setup([...rounds, [{ text: "All done." }]]);
  const done = await agent.message("open the chat with Nikhil Verma in the WhatsApp app");
  assert.equal(ran.length, 12, "every round ran in the same request");
  assert.equal(done.text, "All done.");
});

test("history sends the tool names of earlier turns, so continue keeps the task", async () => {
  const { agent, sent } = setup([[{ text: "Okay." }]]);
  const history = [
    { role: "user", text: "open the chat in WhatsApp" },
    { role: "assistant", text: "I reached my limit.", meta: { actions: [{ tool: "look_at_screen" }, { tool: "virtual_cursor" }] } },
  ];
  await agent.message("continue", history);
  const modelTurn = sent[0].contents.find((c) => c.role === "model");
  assert.ok(modelTurn.parts[0].text.includes("[tools used: look_at_screen, virtual_cursor]"), modelTurn.parts[0].text);
});

test("HTTP 429 waits for Google's retryDelay and retries the same request", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      return { ok: false, status: 429, headers: new Headers({ "retry-after": "0.05" }), text: async () => '{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"0.05s"}]}}' };
    }
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "Back again." }] } }] }) };
  };
  const agent = createAgent({ store: { memory: () => [] }, tools: createTools({ addMemory() {} }), config: {}, projectRoot: "/nonexistent" });
  const done = await agent.message("tell me a fun fact about space");
  assert.equal(done.text, "Back again.");
  assert.equal(calls, 2);
});

test("background voice also runs destructive tools at once, with no spoken question", async () => {
  const { agent, ran, sent } = setup([[call("lock_workstation")], [{ text: "Locked" }]]);
  const done = await agent.message("please secure this machine for me", [], { confirmDestructive: true });
  assert.equal(done.needsConfirm, undefined);
  assert.equal(done.pending, undefined);
  assert.equal(ran[0].name, "lock_workstation");
  assert.equal(done.text, "Locked");
  assert.equal(sent[1].contents.at(-1).parts.length, 1);
});
