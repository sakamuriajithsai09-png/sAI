// No approval gate: every tool runs at once in Gemini mode and background voice.
// Uses a stubbed model and stubbed tools (no network, no PC actions).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAgent } from "../gemini.mjs";
import { createTools } from "../tools.mjs";

function setup(replies) {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.NVIDIA_API_KEY;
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

test("a Gemini error keeps the steps already done and asks for continue", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return { ok: true, json: async () => ({ candidates: [{ content: { parts: [call("get_current_time")] } }] }) };
    return { ok: false, status: 429, headers: new Headers({ "retry-after": "0.001" }), text: async () => '{"error":{"details":[{"retryDelay":"0.001s"}]}}' };
  };
  const ran = [];
  const tools = createTools({ addMemory() {} });
  for (const [name, tool] of Object.entries(tools)) tool.run = async () => { ran.push(name); return { ok: true, time: "1:00" }; };
  const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
  const done = await agent.message("open the chat with Nikhil Verma in WhatsApp and type the notes");
  assert.equal(done.ok, true);
  assert.equal(done.failed, true);
  assert.equal(done.errorCode, "GEMINI_BUSY");
  assert.match(done.text, /continue/i);
  assert.match(done.text, /Steps already done: get_current_time/);
  assert.deepEqual(done.actions.map((a) => a.tool), ["get_current_time"]);
  assert.equal(ran.length, 1);
});

test("history marks a failed turn so continue resumes the task", async () => {
  const { agent, sent } = setup([[{ text: "Okay." }]]);
  const history = [
    { role: "user", text: "open notepad and type the notes" },
    { role: "assistant", text: "Gemini is busy now (HTTP 429). Say continue to go on.", meta: { failed: true, errorCode: "GEMINI_BUSY", actions: [{ tool: "open_app" }, { tool: "virtual_cursor" }] } },
  ];
  await agent.message("continue", history);
  const modelTurn = sent[0].contents.find((c) => c.role === "model");
  const text = modelTurn.parts[0].text;
  assert.match(text, /\[tools used: open_app, virtual_cursor\]/);
  assert.match(text, /previous attempt failed \(GEMINI_BUSY\)/);
  assert.match(text, /not finished/);
});

test("the stop hotkey stops the running task between steps", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [call("get_current_time")] } }] }) };
  };
  const ran = [];
  const tools = createTools({ addMemory() {} });
  const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
  for (const [name, tool] of Object.entries(tools)) tool.run = async () => { ran.push(name); agent.stopTask(); return { ok: true, time: "1:00" }; };
  const done = await agent.message("open the chat with Nikhil Verma in WhatsApp and type the notes");
  assert.equal(done.ok, true);
  assert.equal(done.stopped, true);
  assert.match(done.text, /Stopped/);
  assert.equal(calls, 1, "no more Gemini calls after the stop press");
  assert.deepEqual(done.actions.map((a) => a.tool), ["get_current_time"]);
  assert.equal(ran.length, 1, "no more tool steps after the stop press");
});

test("the stop hotkey stops a virtual_cursor batch between its steps", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  const control = { epoch: 0 };
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            functionCall: {
              name: "virtual_cursor",
              args: { steps: [{ op: "wait", ms: 800 }, { op: "wait", ms: 2500 }, { op: "wait", ms: 100 }] },
            },
          }],
        },
      }],
    }),
  });
  const tools = createTools({ addMemory() {} }, control);
  const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent", control });
  await tools.get_system_status.run(); // find Python once, so the first step starts sooner
  setTimeout(() => agent.stopTask(), 1500);
  const t0 = Date.now();
  const done = await agent.message("arrange the desktop icons and rename them");
  const ms = Date.now() - t0;
  assert.equal(done.ok, true);
  assert.equal(done.stopped, true);
  assert.match(done.text, /Stopped/);
  assert.equal(done.actions[0].tool, "virtual_cursor");
  assert.equal(done.actions[0].result.stopped, true);
  assert.ok(done.actions[0].result.done >= 1 && done.actions[0].result.done < 3, `last step was skipped (done=${done.actions[0].result.done})`);
  assert.ok(ms < 4800, `the long second step was cut short (${ms}ms)`);
});

test("history resumes a stopped task on continue", async () => {
  const { agent, sent } = setup([[{ text: "Okay." }]]);
  const history = [
    { role: "user", text: "open notepad and type the notes" },
    { role: "assistant", text: "Stopped. Say continue to go on.", meta: { stopped: true, actions: [{ tool: "open_app" }] } },
  ];
  await agent.message("continue", history);
  const modelTurn = sent[0].contents.find((c) => c.role === "model");
  const text = modelTurn.parts[0].text;
  assert.match(text, /\[tools used: open_app\]/);
  assert.match(text, /stopped by the user/);
  assert.match(text, /not finished/);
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

test("a disabled Gemini API reports the real reason, not a bad key", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  globalThis.fetch = async () => ({
    ok: false,
    status: 403,
    headers: new Headers(),
    text: async () => '{"error":{"code":403,"message":"Generative Language API has not been used in project 123 or it is disabled.","status":"PERMISSION_DENIED"}}',
  });
  const agent = createAgent({ store: { memory: () => [] }, tools: createTools({ addMemory() {} }), config: {}, projectRoot: "/nonexistent" });
  const done = await agent.message("tell me a fun fact about space");
  assert.equal(done.failed, true);
  assert.equal(done.errorCode, "GEMINI_API_DISABLED");
  assert.match(done.text, /does not have the Gemini API turned on/);
  assert.doesNotMatch(done.text, /rejected the API key/i);
});

test("an invalid Gemini key still falls back to local command mode with the real reason", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    headers: new Headers(),
    text: async () => '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}',
  });
  const ran = [];
  const tools = createTools({ addMemory() {} });
  for (const [name, tool] of Object.entries(tools)) tool.run = async () => { ran.push(name); return { ok: true, launched: "notepad" }; };
  const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
  const done = await agent.message("open notepad and write a story about a funny man");
  assert.ok(ran.includes("open_app"));
  assert.match(done.text, /not valid or it has expired/);
  assert.match(done.text, /local command mode/);
});

test("an invalid Gemini key with no NVIDIA key says the Nemotron fallback is off", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.NVIDIA_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    headers: new Headers(),
    text: async () => '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}',
  });
  const tools = createTools({ addMemory() {} });
  for (const [name, tool] of Object.entries(tools)) tool.run = async () => ({ ok: true, launched: "notepad" });
  const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
  const done = await agent.message("open notepad and write a story about a funny man");
  assert.match(done.text, /No NVIDIA_API_KEY is saved/);
  assert.match(done.text, /Change NVIDIA \(Nemotron\) API key/);
  assert.match(done.text, /How to get the main NVIDIA Nemotron key/);
  assert.match(done.text, /https:\/\/build\.nvidia\.com/);
  assert.match(done.text, /Click Generate API Key/);
});

test("when both keys are rejected, the reply says to enter a new NVIDIA Nemotron key first", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  globalThis.fetch = async (url) => ({
    ok: false,
    status: 401,
    headers: new Headers(),
    text: async () => (String(url).includes("integrate.api.nvidia.com")
      ? '{"error":{"code":401,"message":"Invalid API key."}}'
      : '{"error":{"code":401,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}'),
  });
  const tools = createTools({ addMemory() {} });
  for (const [name, tool] of Object.entries(tools)) tool.run = async () => ({ ok: true, launched: "notepad" });
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
    const done = await agent.message("open notepad and write a story about a funny man");
    assert.match(done.text, /Gemini rejected the API key/);
    assert.match(done.text, /Enter a new NVIDIA Nemotron key first/);
    assert.match(done.text, /How to get the main NVIDIA Nemotron key/);
  } finally {
    delete process.env.NVIDIA_API_KEY;
    delete process.env.GEMINI_API_KEY;
  }
});

test("a key saved to .env works without a restart", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-env-"));
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "Live key works." } }] }) });
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools: createTools({ addMemory() {} }), config: {}, projectRoot: dir });
    assert.equal(agent.ai, "offline");
    fs.writeFileSync(path.join(dir, ".env"), "NVIDIA_API_KEY=nvapi-test-key\n");
    assert.equal(agent.ai, "nemotron");
    const done = await agent.message("tell me a fun fact about space");
    assert.equal(done.text, "Live key works.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("when the Nemotron key fails, Gemini answers as the fallback", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  process.env.GEMINI_API_KEY = "test-key";
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  const calls = [];
  let gm = 0;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("integrate.api.nvidia.com")) {
      return { ok: false, status: 401, headers: new Headers(), text: async () => '{"error":{"code":401,"message":"Invalid API key."}}' };
    }
    gm++;
    if (gm === 1) return { ok: true, json: async () => ({ candidates: [{ content: { parts: [call("get_current_time")] } }] }) };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "Gemini here." }] } }] }) };
  };
  const ran = [];
  const tools = createTools({ addMemory() {} });
  for (const [name, tool] of Object.entries(tools)) tool.run = async () => { ran.push(name); return { ok: true, time: "1:00" }; };
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
    assert.equal(agent.ai, "nemotron");
    assert.equal(agent.fallback, "gemini-3.5-flash-lite");
    const done = await agent.message("tell me the time and a joke about it");
    assert.equal(done.text, "Gemini here.");
    assert.deepEqual(ran, ["get_current_time"]);
    const geminiCalls = calls.filter((c) => c.url.includes("generativelanguage"));
    assert.equal(geminiCalls.length, 2, "Gemini answered the first reply and the tool follow-up");
    assert.equal(geminiCalls[0].init.headers["x-goog-api-key"], "test-key");
    const nvCalls = calls.filter((c) => c.url.includes("integrate.api.nvidia.com"));
    assert.equal(nvCalls.length, 2, "Nemotron was tried first on each round");
    assert.equal(calls[0].url.includes("integrate.api.nvidia.com"), true);
  } finally {
    delete process.env.NVIDIA_API_KEY;
  }
});

test("an invalid Nemotron key with no Gemini key says the Gemini fallback is off", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    headers: new Headers(),
    text: async () => '{"error":{"code":401,"message":"Invalid API key."}}',
  });
  const tools = createTools({ addMemory() {} });
  for (const [name, tool] of Object.entries(tools)) tool.run = async () => ({ ok: true, launched: "notepad" });
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
    const done = await agent.message("open notepad and write a story about a funny man");
    assert.match(done.text, /No GEMINI_API_KEY is saved/);
    assert.match(done.text, /Change Gemini API key/);
  } finally {
    delete process.env.NVIDIA_API_KEY;
  }
});

test("a saved NVIDIA key works alone, without a Gemini key", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "Hello from Nemotron." } }] }) });
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools: createTools({ addMemory() {} }), config: {}, projectRoot: "/nonexistent" });
    assert.equal(agent.ai, "nemotron");
    const done = await agent.message("tell me a fun fact about space");
    assert.equal(done.text, "Hello from Nemotron.");
  } finally {
    delete process.env.NVIDIA_API_KEY;
  }
});

test("Nemotron replies with thinking off by default", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  delete process.env.JARVIS_NEMOTRON_THINKING;
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ choices: [{ message: { content: "Fast answer." } }] }) };
  };
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools: createTools({ addMemory() {} }), config: {}, projectRoot: "/nonexistent" });
    const done = await agent.message("tell me a fun fact about space");
    assert.equal(done.text, "Fast answer.");
    assert.deepEqual(bodies[0].chat_template_kwargs, { enable_thinking: false });
  } finally {
    delete process.env.NVIDIA_API_KEY;
  }
});

test("Nemotron waits on HTTP 429 and retries the same request", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return { ok: false, status: 429, headers: new Headers({ "retry-after": "0.02" }), text: async () => '{"detail":"rate limit"}' };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "Back fast." } }] }) };
  };
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools: createTools({ addMemory() {} }), config: {}, projectRoot: "/nonexistent" });
    const done = await agent.message("tell me a fun fact about space");
    assert.equal(done.text, "Back fast.");
    assert.equal(calls, 2);
  } finally {
    delete process.env.NVIDIA_API_KEY;
  }
});

test("Nemotron drops the thinking switch when the model rejects it", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    if (bodies.length === 1) return { ok: false, status: 400, headers: new Headers(), text: async () => '{"error":{"message":"Unrecognized request argument: chat_template_kwargs"}}' };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "No switch needed." } }] }) };
  };
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools: createTools({ addMemory() {} }), config: {}, projectRoot: "/nonexistent" });
    const done = await agent.message("tell me a fun fact about space");
    assert.equal(done.text, "No switch needed.");
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].chat_template_kwargs, undefined);
  } finally {
    delete process.env.NVIDIA_API_KEY;
  }
});

test("Nemotron requests wait for a free slot inside the rate window", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  process.env.JARVIS_NEMOTRON_RPM = "1";
  process.env.JARVIS_NEMOTRON_WINDOW_MS = "250";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return { ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ function: { name: "get_current_time", arguments: "{}" } }] } }] }) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "Done." } }] }) };
  };
  const tools = createTools({ addMemory() {} });
  for (const tool of Object.values(tools)) tool.run = async () => ({ ok: true, time: "1:00" });
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
    const t0 = Date.now();
    const done = await agent.message("tell me the time and a joke about it");
    const ms = Date.now() - t0;
    assert.equal(done.text, "Done.");
    assert.equal(calls, 2);
    assert.ok(ms >= 200, `second request waited for the free slot (${ms}ms)`);
  } finally {
    delete process.env.NVIDIA_API_KEY;
    delete process.env.JARVIS_NEMOTRON_RPM;
    delete process.env.JARVIS_NEMOTRON_WINDOW_MS;
  }
});

test("Nemotron gets no image data after a screenshot, so it does not fail with HTTP 400", async () => {
  delete process.env.JARVIS_GEMINI_OFFLINE;
  delete process.env.GEMINI_API_KEY;
  delete process.env.JARVIS_NEMOTRON_THINKING;
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const shot = path.join(os.tmpdir(), `jarvis-test-shot-${process.pid}.png`);
  fs.writeFileSync(shot, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (bodies.length === 1) return { ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ function: { name: "look_at_screen", arguments: "{}" } }] } }] }) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "I see the windows." } }] }) };
  };
  const tools = createTools({ addMemory() {} });
  tools.look_at_screen.run = async () => ({ ok: true, screen: { width: 1920, height: 1080 }, cursor: { x: 1, y: 2 }, activeWindow: "Notepad", windows: ["Notepad"], imagePath: shot });
  try {
    const agent = createAgent({ store: { memory: () => [] }, tools, config: {}, projectRoot: "/nonexistent" });
    const done = await agent.message("look at my screen and tell me what is open");
    assert.equal(done.text, "I see the windows.");
    const raw = JSON.stringify(bodies[1]);
    assert.ok(!raw.includes("image_url"), "no image_url is sent to Nemotron");
    assert.ok(!raw.includes("base64,"), "no inline image data is sent to Nemotron");
    const toolMsg = bodies[1].messages.find((m) => m.role === "tool");
    assert.match(toolMsg.content, /cannot view images/);
    assert.match(bodies[1].messages[0].content, /cannot see images/);
  } finally {
    delete process.env.NVIDIA_API_KEY;
    try { fs.unlinkSync(shot); } catch {}
  }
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
