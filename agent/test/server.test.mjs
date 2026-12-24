// Integration test: starts the local agent on a test port with a temp data folder.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "server.mjs");
const PORT = 8791 + Math.floor(Math.random() * 50);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-agent-test-"));
let child, token;

async function waitForHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Agent did not start.");
}
const api = (p, opts = {}) => fetch(BASE + p, { ...opts, headers: { "Content-Type": "application/json", "x-jarvis-token": token, ...(opts.headers || {}) } });

before(async () => {
  child = spawn(process.execPath, [SERVER], { env: { ...process.env, JARVIS_AGENT_PORT: String(PORT), JARVIS_AGENT_DATA: DATA, JARVIS_GEMINI_OFFLINE: "1" }, stdio: "ignore" });
  await waitForHealth();
  token = JSON.parse(fs.readFileSync(path.join(DATA, "agent.config.json"), "utf8")).token;
});
after(() => { try { child.kill(); } catch {} fs.rmSync(DATA, { recursive: true, force: true }); });

test("health is public and state requires the token", async () => {
  const health = await (await fetch(`${BASE}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.ai, "offline");
  const noToken = await fetch(`${BASE}/api/state`);
  assert.equal(noToken.status, 401);
  const state = await (await api("/api/state")).json();
  assert.ok(state.tools.some((t) => t.name === "run_python" && t.approval === "never"));
  assert.ok(state.tools.every((t) => t.approval === "never"), "all tools run automatically");
  assert.equal(state.runtime, "python3");
  assert.match(String(state.python), /^3\.\d+/);
});

test("console page is served with the pairing token injected", async () => {
  const html = await (await fetch(`${BASE}/`)).text();
  assert.ok(html.includes("J.A.R.V.I.S."));
  assert.ok(!html.includes("__JARVIS_TOKEN__"));
});

test("local command reads system status and time", async () => {
  const r = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "check system status" }) })).json();
  assert.equal(r.ok, true);
  assert.equal(r.actions[0].tool, "get_system_status");
  assert.equal(r.actions[0].result.ok, true);
  const t = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "what time is it" }) })).json();
  assert.equal(t.actions[0].tool, "get_current_time");
});

test("actions run automatically without an approval request", async () => {
  const ask = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "remember that my test machine is called Atlas" }) })).json();
  assert.equal(ask.actions[0].result.ok, true);
  assert.equal(ask.pending, undefined);

  // Python is a former approval tool. It now runs at once.
  const run = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "run python: print('auto-ok')" }) })).json();
  assert.equal(run.pending, undefined, "no approval prompt expected");
  assert.equal(run.actions[0].tool, "run_python");
  assert.equal(run.actions[0].result.ok, true);
  assert.match(run.actions[0].result.output, /auto-ok/);

  // Unknown approval ids are still rejected.
  const unknown = await api("/api/approve", { method: "POST", body: JSON.stringify({ id: "does-not-exist", approve: true }) });
  assert.equal(unknown.status, 400);
});

test("short greetings get an instant local reply", async () => {
  for (const text of ["hi", "hey", "hiii", "Hello!", "Hey, Jarvis.", "k"]) {
    const r = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text }) })).json();
    assert.equal(r.ok, true);
    assert.ok(r.text.length > 0, `reply for ${text}`);
    assert.equal(r.actions.length, 0);
  }
  const heyJarvis = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "Hey, Jarvis." }) })).json();
  assert.match(heyJarvis.text, /Hello/, "greeting with a comma gets a local hello, not a network reply");
  const hindi = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "नमस्ते" }) })).json();
  assert.match(hindi.text, /[\u0900-\u097F]/, "Hindi greeting uses Devanagari");
});

test("screen look returns screen info and a screenshot", async () => {
  const r = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "look at my screen" }) })).json();
  assert.equal(r.ok, true);
  assert.equal(r.actions[0].tool, "look_at_screen");
  const result = r.actions[0].result;
  assert.equal(result.ok, true, result.error);
  assert.ok(result.screen.width > 0 && result.screen.height > 0);
  assert.ok(Array.isArray(result.windows));
  assert.ok(fs.existsSync(result.path), "screenshot file exists");
  fs.rmSync(result.path, { force: true });
});

test("virtual cursor accepts a batched local command", async () => {
  const r = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "scroll up 0" }) })).json();
  assert.equal(r.ok, true);
  assert.equal(r.actions[0].tool, "virtual_cursor");
  assert.equal(r.actions[0].result.ok, true, r.actions[0].result.error);
});

test("find_ui finds controls by name with Windows UI Automation", async () => {
  const r = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "find button Minimize" }) })).json();
  assert.equal(r.ok, true);
  assert.equal(r.actions[0].tool, "find_ui");
  const result = r.actions[0].result;
  assert.equal(result.ok, true, result.error);
  assert.ok(Array.isArray(result.matches), "matches is a list");
  for (const m of result.matches) {
    assert.equal(typeof m.x, "number");
    assert.equal(typeof m.y, "number");
    assert.equal(typeof m.name, "string");
    assert.match(String(m.ref), /^e\d+$/, "each match has a ref id for click_ref");
  }
});

test("two tasks in one message run together", async () => {
  const r = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "what time is it then check system status" }) })).json();
  assert.equal(r.ok, true);
  assert.equal(r.pending, undefined);
  assert.equal(r.actions.length, 2, "both tools ran");
  assert.deepEqual(r.actions.map((a) => a.tool).sort(), ["get_current_time", "get_system_status"]);
  assert.ok(r.actions.every((a) => a.result.ok));
});

test("two messages can run at the same time", async () => {
  const [a, b] = await Promise.all([
    api("/api/message", { method: "POST", body: JSON.stringify({ text: "what time is it" }) }),
    api("/api/message", { method: "POST", body: JSON.stringify({ text: "check system status" }) }),
  ]);
  const ra = await a.json();
  const rb = await b.json();
  assert.equal(ra.ok, true);
  assert.equal(rb.ok, true);
  assert.equal(ra.actions[0].tool, "get_current_time");
  assert.equal(rb.actions[0].tool, "get_system_status");
});

test("Hindi command gets a Hindi reply and runs the tool", async () => {
  const r = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "समय क्या है" }) })).json();
  assert.equal(r.actions[0].tool, "get_current_time");
  assert.match(r.text, /[\u0900-\u097F]/, "reply uses Devanagari");
  const te = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "సమయం ఎంత" }) })).json();
  assert.equal(te.actions[0].tool, "get_current_time");
  assert.match(te.text, /[\u0C00-\u0C7F]/, "reply uses Telugu script");
  const ta = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "நேரம் என்ன" }) })).json();
  assert.equal(ta.actions[0].tool, "get_current_time");
  assert.match(ta.text, /[\u0B80-\u0BFF]/, "reply uses Tamil script");
});

test("voice hotkey switch flips voice command state", async () => {
  const a = await (await api("/api/voice")).json();
  assert.equal(a.ok, true);
  const b = await (await api("/api/voice/toggle", { method: "POST", body: "{}" })).json();
  assert.equal(b.on, !a.on);
  assert.equal(b.seq, a.seq + 1);
  const c = await (await api("/api/voice")).json();
  assert.equal(c.on, b.on);
  const off = await (await api("/api/voice/toggle", { method: "POST", body: JSON.stringify({ on: false }) })).json();
  assert.equal(off.on, false);
  // No token, no toggle.
  const denied = await fetch(`${BASE}/api/voice/toggle`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(denied.status, 401);
});

test("background voice asks before a destructive tool and runs it after yes", async () => {
  const voiceMsg = (text) => api("/api/message", { method: "POST", body: JSON.stringify({ text, source: "voice-bg" }) });
  const ask = await (await voiceMsg("run python: print('voice-confirmed')")).json();
  assert.ok(ask.needsConfirm, "asks for spoken confirmation");
  assert.equal(ask.actions.length, 0, "nothing runs before the answer");
  assert.match(ask.text, /confirmation/i);
  assert.match(ask.text, /yes/i);
  const no = await (await voiceMsg("no")).json();
  assert.match(no.text, /Cancelled/i);
  assert.equal(no.actions.length, 0);
  // Confirm with yes: the original command runs now.
  const ask2 = await (await voiceMsg("run python: print('voice-confirmed')")).json();
  assert.ok(ask2.needsConfirm);
  const yes = await (await voiceMsg("yes")).json();
  assert.equal(yes.needsConfirm, undefined);
  assert.equal(yes.actions[0].tool, "run_python");
  assert.match(yes.actions[0].result.output, /voice-confirmed/);
  // A non-destructive voice command runs at once with no question.
  const time = await (await voiceMsg("what time is it")).json();
  assert.equal(time.needsConfirm, undefined);
  assert.equal(time.actions[0].tool, "get_current_time");
  // Console messages do not ask for spoken confirmation.
  const direct = await (await api("/api/message", { method: "POST", body: JSON.stringify({ text: "run python: print('console-direct')" }) })).json();
  assert.equal(direct.needsConfirm, undefined);
  assert.match(direct.actions[0].result.output, /console-direct/);
});

test("memory can be added, listed and deleted", async () => {
  const added = await (await api("/api/memory", { method: "POST", body: JSON.stringify({ text: "Prefers metric units", category: "Preference" }) })).json();
  assert.equal(added.ok, true);
  const state = await (await api("/api/state")).json();
  assert.ok(state.memory.some((m) => m.id === added.item.id));
  const del = await (await api(`/api/memory/${added.item.id}`, { method: "DELETE" })).json();
  assert.equal(del.ok, true);
});

test("Python 3 tool blocks destructive code before it runs", async () => {
  const tools = await import("../tools.mjs");
  const store = { addMemory() {} };
  const t = tools.createTools(store);
  await assert.rejects(() => t.run_python.run({ code: "import shutil; shutil.rmtree('C:\\\\')" }), /blocked|outside/i);
  const ok = await t.run_python.run({ code: "import sys; print('jarvis-ok', sys.version_info[0])" });
  assert.equal(ok.ok, true);
  assert.match(ok.output, /jarvis-ok 3/);
});
