// JARVIS Windows Agent — local server. Binds to 127.0.0.1 only and never listens on a network interface.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { JsonStore } from "./store.mjs";
import { createTools, resolvePython, pythonVersion, warmUiWorker } from "./tools.mjs";
import { createAgent } from "./gemini.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, "..");
const PORT = Number(process.env.JARVIS_AGENT_PORT || 8765);
const HOST = "127.0.0.1";
const VERSION = "2.0.0";
const MAX_BODY = 64 * 1024;

const DATA_DIR = process.env.JARVIS_AGENT_DATA ? path.resolve(process.env.JARVIS_AGENT_DATA) : path.join(HERE, "data");
const store = new JsonStore(DATA_DIR);
const config = store.config();
const tools = createTools(store);
const agent = createAgent({ store, tools, config, projectRoot: PROJECT_ROOT });
const SELF_ORIGINS = new Set([`http://${HOST}:${PORT}`, `http://localhost:${PORT}`]);
const UI_FILE = path.join(HERE, "ui", "index.html");
// Voice command switch for the global hotkey. The console page polls /api/voice and turns its mic loop on or off.
const voice = { seq: 0, on: false, lastPoll: 0 };
const VOICE_STALE_MS = 5000;
// Spoken confirmation for destructive tools in background voice. One request at a time, short-lived.
const voiceConfirm = { text: "", expiresAt: 0 };
const VOICE_CONFIRM_TTL_MS = 120000;
const YES_RE = /^(yes|yeah|yep|yup|confirm|sure|ok|okay|do it|go ahead|proceed|haan|han|ha|avunu|aama|sari|theek hai|हाँ|हां|అవును|ஆம்|ಸರಿ|അതെ)(\s|$)/i;
const NO_RE = /^(no|nope|cancel|stop|don'?t|do not|nahi|nahin|vaddu|venda|illa|नहीं|वद्दू|இல்லை|ಬೇಡ|വേണ്ട)(\s|$)/i;

const publicTools = Object.entries(tools).map(([name, t]) => ({ name, label: t.label || name, approval: t.approval, description: t.description }));

function corsHeaders(origin) {
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, x-jarvis-token",
    "Vary": "Origin",
  };
}

function sendJson(res, status, body, origin) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(origin) });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("Request body is too large.")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(new Error("Request body is not valid JSON.")); }
    });
    req.on("error", () => reject(new Error("Request failed.")));
  });
}

function hostAllowed(req) {
  const host = String(req.headers.host || "").toLowerCase();
  return host === `${HOST}:${PORT}` || host === `localhost:${PORT}` || host === HOST || host === "localhost";
}

function authorize(req) {
  const origin = req.headers.origin;
  if (!origin) {
    // Tools and tests without a browser origin must present the token.
    return req.headers["x-jarvis-token"] === config.token;
  }
  if (SELF_ORIGINS.has(origin)) return true;
  if (config.allowedOrigins.includes(origin) && req.headers["x-jarvis-token"] === config.token) return true;
  return false;
}

const server = http.createServer(async (req, res) => {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  try {
    if (!hostAllowed(req)) return sendJson(res, 403, { error: "Host not allowed." });

    if (req.method === "OPTIONS") {
      const okOrigin = origin && (SELF_ORIGINS.has(origin) || config.allowedOrigins.includes(origin));
      res.writeHead(okOrigin ? 204 : 403, okOrigin ? corsHeaders(origin) : {});
      return res.end();
    }

    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const route = url.pathname;

    if (req.method === "GET" && (route === "/" || route === "/index.html")) {
      const html = fs.readFileSync(UI_FILE, "utf8").replace("__JARVIS_TOKEN__", config.token);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'" });
      return res.end(html);
    }

    if (route === "/api/health" && req.method === "GET") {
      if (origin && !SELF_ORIGINS.has(origin) && !config.allowedOrigins.includes(origin)) return sendJson(res, 403, { error: "Origin not allowed." });
      const py = await resolvePython();
      return sendJson(res, 200, { ok: true, name: "JARVIS", version: VERSION, platform: `${os.platform()} ${os.release()}`, runtime: "python3", python: py ? py.version : null, ai: agent.ai, model: agent.model, host: os.hostname() }, origin);
    }

    if (route.startsWith("/api/") && !authorize(req)) {
      return sendJson(res, 401, { error: "Pairing token missing or wrong. Open the console from the JARVIS launcher." }, origin);
    }

    if (route === "/api/state" && req.method === "GET") {
      const py = await resolvePython();
      return sendJson(res, 200, {
        ok: true, name: "JARVIS", version: VERSION, platform: `${os.platform()} ${os.release()}`, host: os.hostname(),
        runtime: "python3", python: py ? py.version : null,
        ai: agent.ai, model: agent.model,
        tools: publicTools, memory: store.memory(), history: store.history(),
      }, origin);
    }

    if (route === "/api/voice" && req.method === "GET") {
      const now = Date.now();
      // If no console page polled for a while, the voice mode is gone. Reset it so a new page does not start listening.
      if (voice.on && voice.lastPoll && now - voice.lastPoll > VOICE_STALE_MS) { voice.on = false; voice.seq++; }
      voice.lastPoll = now;
      return sendJson(res, 200, { ok: true, seq: voice.seq, on: voice.on }, origin);
    }

    if (route === "/api/voice/toggle" && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      voice.on = typeof body.on === "boolean" ? body.on : !voice.on;
      voice.seq++;
      voice.lastPoll = Date.now();
      return sendJson(res, 200, { ok: true, seq: voice.seq, on: voice.on }, origin);
    }

    if (route === "/api/message" && req.method === "POST") {
      const started = Date.now();
      const body = await readBody(req);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) return sendJson(res, 400, { error: "Message is empty." }, origin);
      const logReply = (result) => console.log(`[message] ${Date.now() - started}ms tools=${(result.actions || []).map((a) => a.tool).join(",") || "-"} text=${text.slice(0, 60).replace(/\s+/g, " ")}`);
      const fromVoice = body.source === "voice-bg";
      if (fromVoice && voiceConfirm.text && Date.now() < voiceConfirm.expiresAt) {
        const answer = text.replace(/[.!?,;:]+$/g, "").trim();
        const pendingText = voiceConfirm.text;
        voiceConfirm.text = "";
        voiceConfirm.expiresAt = 0;
        if (NO_RE.test(answer)) {
          const result = { ok: true, text: "Cancelled. I did not run it.", actions: [] };
          store.addHistory("user", text.slice(0, 4000));
          store.addHistory("assistant", result.text);
          return sendJson(res, 200, result, origin);
        }
        if (YES_RE.test(answer)) {
          // Confirmed: run the original command now.
          const history = store.history();
          store.addHistory("user", text.slice(0, 4000));
          const result = await agent.message(pendingText, history);
          logReply(result);
          store.addHistory("assistant", result.text, result.actions?.length ? { actions: result.actions } : undefined);
          return sendJson(res, 200, result, origin);
        }
        // Not a yes or no answer: drop the old request and treat this text as a new command.
      }
      const history = store.history();
      store.addHistory("user", text.slice(0, 4000));
      const result = await agent.message(text, history, fromVoice ? { confirmDestructive: true } : {});
      if (result.needsConfirm && fromVoice) {
        voiceConfirm.text = text;
        voiceConfirm.expiresAt = Date.now() + VOICE_CONFIRM_TTL_MS;
      }
      logReply(result);
      store.addHistory("assistant", result.text, result.actions?.length ? { actions: result.actions } : undefined);
      return sendJson(res, 200, result, origin);
    }

    if (route === "/api/approve" && req.method === "POST") {
      const body = await readBody(req);
      if (typeof body.id !== "string" || typeof body.approve !== "boolean") return sendJson(res, 400, { error: "Invalid approval." }, origin);
      const result = await agent.approve(body.id, body.approve);
      store.addHistory("assistant", result.text, result.actions?.length ? { actions: result.actions } : undefined);
      return sendJson(res, 200, result, origin);
    }

    if (route === "/api/memory" && req.method === "POST") {
      const body = await readBody(req);
      const item = store.addMemory(body.text, body.category || "Fact");
      return sendJson(res, 200, { ok: true, item }, origin);
    }

    if (route.startsWith("/api/memory/") && req.method === "DELETE") {
      const id = decodeURIComponent(route.slice("/api/memory/".length));
      return sendJson(res, 200, { ok: store.deleteMemory(id), memory: store.memory() }, origin);
    }

    if (route === "/api/history" && req.method === "DELETE") {
      store.clearHistory();
      return sendJson(res, 200, { ok: true }, origin);
    }

    sendJson(res, 404, { error: "Not found." }, origin);
  } catch (error) {
    const status = /token|approval|expired/i.test(error?.message || "") ? 400 : 500;
    sendJson(res, status, { error: error instanceof Error ? error.message : "Unexpected error." }, origin);
  }
});

setInterval(() => { agent.prunePending(); if (voiceConfirm.text && Date.now() >= voiceConfirm.expiresAt) { voiceConfirm.text = ""; voiceConfirm.expiresAt = 0; } }, 60_000).unref();

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`JARVIS is already running on http://${HOST}:${PORT}. Open that address in your browser.`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  // Warm the UI Automation helper in the background, so finding controls by name is fast.
  try { warmUiWorker(); } catch {}
  console.log("");
  console.log("  J.A.R.V.I.S. Windows Agent " + VERSION);
  console.log("  ---------------------------------------------");
  console.log(`  Console : http://${HOST}:${PORT}/`);
  console.log(`  AI mode : ${agent.ai}${agent.ai === "gemini" ? ` (${agent.model})` : " — add GEMINI_API_KEY to jarvis/.env for full AI"}`);
  console.log(`  Runtime : ${pythonVersion() ? `Python ${pythonVersion()}` : "Python 3 not found yet — checked on first action"}`);
  console.log(`  Data    : ${DATA_DIR}`);
  console.log("  Local only. Close this window or press Ctrl+C to stop.");
  console.log("");
});
