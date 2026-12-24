// Live smoke test against the RUNNING local agent on 127.0.0.1:8765.
// Runs real Windows actions: opens Notepad, opens Documents, takes a screenshot, writes a file.
// Usage: node agent/test/live-windows.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.JARVIS_AGENT_DATA ? path.resolve(process.env.JARVIS_AGENT_DATA) : path.join(HERE, "..", "data");
const BASE = `http://127.0.0.1:${Number(process.env.JARVIS_AGENT_PORT || 8765)}`;
const token = JSON.parse(fs.readFileSync(path.join(DATA, "agent.config.json"), "utf8")).token;

const api = async (p, opts = {}) => {
  const res = await fetch(BASE + p, { ...opts, headers: { "Content-Type": "application/json", "x-jarvis-token": token } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};
const say = async (text) => api("/api/message", { method: "POST", body: JSON.stringify({ text }) });
const results = [];

async function step(name, fn) {
  try { const detail = await fn(); results.push({ name, ok: true, detail }); console.log(`PASS ${name}: ${detail}`); }
  catch (e) { results.push({ name, ok: false, detail: e.message }); console.log(`FAIL ${name}: ${e.message}`); }
}

await step("open notepad", async () => {
  const r = await say("open notepad");
  const a = r.actions?.[0];
  if (!a?.result?.ok) throw new Error(JSON.stringify(r));
  return `${r.text} | ${a.tool} -> ${JSON.stringify(a.result)}`;
});

await step("open documents folder", async () => {
  const r = await say("open my documents folder");
  const a = r.actions?.[0];
  if (!a?.result?.ok) throw new Error(JSON.stringify(r));
  if (!fs.existsSync(a.result.opened)) throw new Error(`folder missing on disk: ${a.result.opened}`);
  return `${r.text} | ${a.tool} -> ${a.result.opened}`;
});

await step("take screenshot (runs automatically)", async () => {
  const done = await say("take a screenshot");
  if (done.pending) throw new Error(`unexpected approval prompt: ${JSON.stringify(done.pending)}`);
  const a = done.actions?.[0];
  if (!a?.result?.ok) throw new Error(JSON.stringify(done));
  const file = a.result.path;
  const stat = fs.statSync(file);
  if (stat.size < 5000) throw new Error(`screenshot file too small: ${stat.size} bytes`);
  return `${done.text} | ${file} (${stat.size} bytes)`;
});

await step("write file (runs automatically)", async () => {
  const done = await say("create file notes.txt with content Hello from JARVIS live test");
  if (done.pending) throw new Error(`unexpected approval prompt: ${JSON.stringify(done.pending)}`);
  const a = done.actions?.[0];
  if (!a?.result?.ok) throw new Error(JSON.stringify(done));
  const file = a.result.path;
  const text = fs.readFileSync(file, "utf8").trim();
  if (text !== "Hello from JARVIS live test") throw new Error(`unexpected content: ${text}`);
  if (!file.toLowerCase().startsWith(path.join(os.homedir(), "JARVIS Workspace").toLowerCase())) throw new Error(`file not in workspace: ${file}`);
  return `${file} -> "${text}"`;
});

await step("run a Python 3 script (runs automatically)", async () => {
  const done = await say("run python: print('hello from python 3')");
  if (done.pending) throw new Error(`unexpected approval prompt: ${JSON.stringify(done.pending)}`);
  const a = done.actions?.[0];
  if (!a?.result?.ok) throw new Error(JSON.stringify(done));
  if (!/hello from python 3/.test(a.result.output)) throw new Error(`unexpected output: ${a.result.output}`);
  return `${a.tool} -> ${a.result.output}`;
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
