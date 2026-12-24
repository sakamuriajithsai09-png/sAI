// Live check of the running agent with a real Gemini key.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.JARVIS_AGENT_DATA ? path.resolve(process.env.JARVIS_AGENT_DATA) : path.join(HERE, "..", "data");
const BASE = "http://127.0.0.1:8765";
const token = JSON.parse(fs.readFileSync(path.join(DATA, "agent.config.json"), "utf8")).token;
const api = async (p, opts = {}) => {
  const r = await fetch(BASE + p, { ...opts, headers: { "Content-Type": "application/json", "x-jarvis-token": token } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${JSON.stringify(d)}`);
  return d;
};
const say = (text) => api("/api/message", { method: "POST", body: JSON.stringify({ text }) });
const health = await api("/api/health");
console.log("health:", JSON.stringify({ ok: health.ok, ai: health.ai, model: health.model }));
const a = await say("Reply in one short sentence: what is the capital of France?");
console.log("chat:", JSON.stringify({ text: a.text, actions: a.actions?.length, pending: !!a.pending }));
const b = await say("What time is it right now?");
console.log("tool:", JSON.stringify({ text: b.text, tools: (b.actions || []).map((x) => x.tool), result: b.actions?.[0]?.result }));
