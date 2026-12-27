// Saves and checks a JARVIS API key: Google Gemini (default) or NVIDIA Nemotron (--provider nemotron).
// Usage: node agent/set-key.mjs [--provider gemini|nemotron] [--stdin] [--check] [key]
// The key is typed with hidden input and is never printed.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { geminiErrorInfo, NEMOTRON_URL, NEMOTRON_DEFAULT_MODEL, nemotronErrorInfo } from "./gemini.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.resolve(HERE, "..", ".env");
const GEMINI_MODEL = "gemini-3.5-flash-lite";

const PROVIDERS = {
  gemini: {
    label: "Gemini",
    envKey: "GEMINI_API_KEY",
    model: GEMINI_MODEL,
    url: "https://aistudio.google.com/apikey",
    comment: "# JARVIS Windows agent — Google Gemini key",
    say: "Google",
  },
  nemotron: {
    label: "NVIDIA Nemotron",
    envKey: "NVIDIA_API_KEY",
    model: NEMOTRON_DEFAULT_MODEL,
    url: "https://build.nvidia.com",
    comment: "# JARVIS Windows agent — NVIDIA Nemotron fallback key",
    say: "NVIDIA",
  },
};

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const stdin = process.stdin;
    process.stdout.write(question);
    const onData = (ch) => {
      const s = ch.toString("utf8");
      if (s === "\u0003") { process.stdout.write("\n"); process.exit(130); }
      if (s === "\r" || s === "\n") { /* handled by readline line event */ }
    };
    stdin.on("data", onData);
    // readline keeps the typed text invisible: replace the prompt output
    const originalWrite = process.stdout.write.bind(process.stdout);
    let shown = false;
    process.stdout.write = (chunk, ...rest) => {
      if (!shown && String(chunk).includes(question)) { shown = true; return originalWrite(question, ...rest); }
      return originalWrite("", ...rest);
    };
    rl.question(question, (answer) => {
      process.stdout.write = originalWrite;
      stdin.off("data", onData);
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

async function checkGeminiKey(key) {
  if (!/^[A-Za-z0-9_.-]{20,200}$/.test(key)) return { ok: false, error: "That does not look like a Gemini API key (expected a long string of letters, numbers, ., - and _)." };
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Reply with the single word: ready" }] }],
        tools: [{ functionDeclarations: [{ name: "open_app", description: "Open an allowlisted app.", parameters: { type: "OBJECT", properties: { app: { type: "STRING" } }, required: ["app"] } }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 512 },
      }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    return { ok: false, error: `Could not reach Google: ${e.message}` };
  }
  if (res.ok) {
    const data = await res.json().catch(() => null);
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return { ok: false, error: "Google accepted the key but returned no reply. Try again." };
    return { ok: true };
  }
  const text = await res.text().catch(() => "");
  if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
    const info = geminiErrorInfo(res.status, text);
    console.error(`Google said (HTTP ${res.status}): ${info.detail || "no detail"}`);
    return { ok: false, error: info.short };
  }
  if (res.status === 429) return { ok: true, note: "Google accepted the key but the free quota is busy right now." };
  return { ok: false, error: `Unexpected answer from Google (HTTP ${res.status}).` };
}

async function checkNemotronKey(key) {
  if (!/^[A-Za-z0-9_.-]{20,200}$/.test(key)) return { ok: false, error: "That does not look like an NVIDIA API key (expected a long string starting with nvapi-)." };
  let res;
  try {
    res = await fetch(NEMOTRON_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: PROVIDERS.nemotron.model,
        messages: [{ role: "user", content: "Reply with the single word: ready" }],
        tools: [{ type: "function", function: { name: "open_app", description: "Open an allowlisted app.", parameters: { type: "object", properties: { app: { type: "string" } }, required: ["app"] } } }],
        tool_choice: "auto",
        temperature: 0,
        max_tokens: 512,
      }),
      signal: AbortSignal.timeout(45000),
    });
  } catch (e) {
    return { ok: false, error: `Could not reach NVIDIA: ${e.message}` };
  }
  if (res.ok) {
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data?.choices) || !data.choices.length) return { ok: false, error: "NVIDIA accepted the key but returned no reply. Try again." };
    return { ok: true };
  }
  const text = await res.text().catch(() => "");
  if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
    const info = nemotronErrorInfo(res.status, text);
    console.error(`NVIDIA said (HTTP ${res.status}): ${info.detail || "no detail"}`);
    return { ok: false, error: info.short };
  }
  if (res.status === 429) return { ok: true, note: "NVIDIA accepted the key but the free rate limit is busy right now." };
  return { ok: false, error: `Unexpected answer from NVIDIA (HTTP ${res.status}).` };
}

function checkKey(provider, key) {
  return provider === "nemotron" ? checkNemotronKey(key) : checkGeminiKey(key);
}

function saveKey(provider, key) {
  const p = PROVIDERS[provider];
  let text = "";
  try { text = fs.readFileSync(ENV_FILE, "utf8"); } catch {}
  const lines = text.split(/\r?\n/);
  const pattern = new RegExp(`^\\s*${p.envKey}\\s*=`);
  const idx = lines.findIndex((l) => pattern.test(l));
  const entry = `${p.envKey}=${key}`;
  if (idx >= 0) lines[idx] = entry; else { if (lines.length && lines[lines.length - 1] !== "") lines.push(""); lines.push(p.comment); lines.push(entry); }
  fs.writeFileSync(ENV_FILE, lines.join("\n").replace(/\n*$/, "\n"), "utf8");
}

// Read the arguments: --provider gemini|nemotron, --stdin (key from standard input), --check (test the saved key), or one key.
let provider = "gemini";
let fromStdin = false;
let checkSaved = false;
let keyArg = "";
for (const raw of process.argv.slice(2)) {
  const arg = raw.trim();
  if (!arg) continue;
  if (arg === "--stdin") fromStdin = true;
  else if (arg === "--check") checkSaved = true;
  else if (arg === "--provider" || arg === "--nvidia") {
    // handled with the next argument below
    continue;
  } else if (arg === "nemotron" || arg === "nvidia" || arg === "gemini") provider = arg === "gemini" ? "gemini" : "nemotron";
  else if (!keyArg) keyArg = arg;
}
const info = PROVIDERS[provider];

if (checkSaved) {
  let saved = "";
  try {
    const text = fs.readFileSync(ENV_FILE, "utf8");
    const pattern = new RegExp(`^\\s*${info.envKey}\\s*=`);
    const line = text.split(/\r?\n/).find((l) => pattern.test(l));
    if (line) saved = line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
  } catch {}
  if (!saved) { console.error(`FAILED: no ${info.label} key is saved in .env.`); process.exit(1); }
  console.log(`Checking the saved ${info.label} key with ${info.say}…`);
  const checked = await checkKey(provider, saved);
  if (!checked.ok) { console.error(`FAILED: ${checked.error}`); process.exit(1); }
  console.log(`OK: the saved ${info.label} key works with ${info.model}.`);
  process.exit(0);
}

// Read the key from standard input, so the key is not shown in the process list.
if (fromStdin) {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  keyArg = String(data).split(/\r?\n/)[0].trim();
}
const key = keyArg || await askHidden(`Paste your ${info.label} API key (hidden): `);
if (!key) { console.error("No key entered."); process.exit(1); }
console.log(`Checking the ${info.label} key with ${info.say}…`);
const result = await checkKey(provider, key);
if (!result.ok) { console.error(`FAILED: ${result.error}`); console.error(`The key was not saved. Get a key at ${info.url}`); process.exit(1); }
saveKey(provider, key);
console.log(`OK: the ${info.label} key works with ${info.model} and was saved to ${ENV_FILE}.`);
if (result.note) console.log(result.note);
console.log("Now close the JARVIS console window (or press Ctrl+C in the agent window) and run JARVIS.cmd again.");
