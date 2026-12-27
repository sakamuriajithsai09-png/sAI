// Saves and checks a Gemini API key for JARVIS.
// Usage: node agent/set-key.mjs
// The key is typed with hidden input and is never printed.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { geminiErrorInfo } from "./gemini.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.resolve(HERE, "..", ".env");
const MODEL = "gemini-3.5-flash-lite";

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

async function checkKey(key) {
  if (!/^[A-Za-z0-9_.-]{20,200}$/.test(key)) return { ok: false, error: "That does not look like a Gemini API key (expected a long string of letters, numbers, ., - and _)." };
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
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

function saveKey(key) {
  let text = "";
  try { text = fs.readFileSync(ENV_FILE, "utf8"); } catch {}
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((l) => /^\s*GEMINI_API_KEY\s*=/.test(l));
  const entry = `GEMINI_API_KEY=${key}`;
  if (idx >= 0) lines[idx] = entry; else { if (lines.length && lines[lines.length - 1] !== "") lines.push(""); lines.push("# JARVIS Windows agent — Google Gemini key"); lines.push(entry); }
  fs.writeFileSync(ENV_FILE, lines.join("\n").replace(/\n*$/, "\n"), "utf8");
}

let firstArg = process.argv[2]?.trim();
// Read the key from standard input, so the key is not shown in the process list.
if (firstArg === "--stdin") {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  firstArg = String(data).split(/\r?\n/)[0].trim();
}
// Check the key already saved in .env, without saving it again. Exit 0 if it works.
if (firstArg === "--check") {
  let saved = "";
  try {
    const text = fs.readFileSync(ENV_FILE, "utf8");
    const line = text.split(/\r?\n/).find((l) => /^\s*GEMINI_API_KEY\s*=/.test(l));
    if (line) saved = line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
  } catch {}
  if (!saved) { console.error("FAILED: no key is saved in .env."); process.exit(1); }
  console.log("Checking the saved key with Google…");
  const checked = await checkKey(saved);
  if (!checked.ok) { console.error(`FAILED: ${checked.error}`); process.exit(1); }
  console.log(`OK: the saved key works with ${MODEL}.`);
  process.exit(0);
}
const key = firstArg || await askHidden("Paste your Gemini API key (hidden): ");
if (!key) { console.error("No key entered."); process.exit(1); }
console.log("Checking the key with Google…");
const result = await checkKey(key);
if (!result.ok) { console.error(`FAILED: ${result.error}`); console.error("The key was not saved. Get a key at https://aistudio.google.com/apikey"); process.exit(1); }
saveKey(key);
console.log(`OK: the key works with ${MODEL} and was saved to ${ENV_FILE}.`);
if (result.note) console.log(result.note);
console.log("Now close the JARVIS console window (or press Ctrl+C in the agent window) and run JARVIS.cmd again.");
