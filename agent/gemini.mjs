// Agent loop: Gemini function calling with all tools running at once, plus a local parser when no key is set.
import fs from "node:fs";
import path from "node:path";
import { geminiToolDeclarations } from "./tools.mjs";
import { offlineIntent } from "./policy.mjs";

// Safety cap on tool rounds in one request. A GUI task often needs more than 8 rounds.
const MAX_STEPS = Math.max(1, Number(process.env.JARVIS_MAX_STEPS) || 40);

export function loadEnvKey(projectRoot, name) {
  // Test hook: force local command mode even when a key exists.
  if (process.env.JARVIS_GEMINI_OFFLINE === "1") return "";
  // The key in jarvis/.env wins over any key in the shell environment.
  const pattern = new RegExp(`^\\s*${name}\\s*=`);
  for (const file of [path.join(projectRoot, ".env"), path.join(projectRoot, "agent", ".env")]) {
    try {
      const text = fs.readFileSync(file, "utf8");
      const line = text.split(/\r?\n/).find((l) => pattern.test(l));
      if (line) {
        const value = line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
        if (value) return value;
      }
    } catch {}
  }
  return (process.env[name] || "").trim();
}

export function loadGeminiKey(projectRoot) {
  return loadEnvKey(projectRoot, "GEMINI_API_KEY");
}

export function loadNemotronKey(projectRoot) {
  return loadEnvKey(projectRoot, "NVIDIA_API_KEY");
}

// NVIDIA Nemotron on build.nvidia.com uses an OpenAI-compatible chat endpoint. This is the main provider.
export const NEMOTRON_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
export const NEMOTRON_DEFAULT_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";

// NVIDIA also returns one HTTP status for several problems. auth is true only when the API key is the problem.
export function nemotronErrorInfo(status, bodyText) {
  let message = "";
  try {
    const data = JSON.parse(bodyText || "{}");
    message = String(data.error?.message || data.detail || data.message || data.title || "");
    if (typeof data.error === "string") message = data.error;
  } catch { message = String(bodyText || ""); }
  const detail = message.replace(/\s+/g, " ").trim().slice(0, 300);
  const all = detail;
  if (status === 401 || /invalid api key|unauthorized|authentication|api key/i.test(all)) {
    return { code: "NEMOTRON_AUTH", auth: true, status, detail, short: `NVIDIA rejected the API key: it is not valid.${detail ? ` NVIDIA said: ${detail.slice(0, 180)}` : ""}` };
  }
  if (status === 403 || /forbidden|permission/i.test(all)) {
    return { code: "NEMOTRON_AUTH", auth: true, status, detail, short: `NVIDIA denied this API key access. Check that the key is active.${detail ? ` NVIDIA said: ${detail.slice(0, 180)}` : ""}` };
  }
  if (status === 404) {
    return { code: "NEMOTRON_MODEL", auth: false, status, detail, short: "This Nemotron model is not available for this NVIDIA API key." };
  }
  if (status === 429) {
    return { code: "NEMOTRON_BUSY", auth: false, status, detail, short: "Nemotron is busy now (HTTP 429, rate limit). The key allows 40 requests per minute. Wait a few seconds, then say continue." };
  }
  if (status === 400) {
    return { code: "NEMOTRON_BAD_REQUEST", auth: false, status, detail, short: `Nemotron refused the request (HTTP 400): ${detail || "bad request"}` };
  }
  return { code: "NEMOTRON_ERROR", auth: false, status, detail, short: `Nemotron error (HTTP ${status}).` };
}

// Gemini tool schemas use upper-case types. OpenAI-compatible endpoints expect JSON Schema with lower-case types.
function toOpenAiSchema(node) {
  if (Array.isArray(node)) return node.map(toOpenAiSchema);
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "propertyOrdering") continue;
    out[k] = k === "type" && typeof v === "string" ? v.toLowerCase() : toOpenAiSchema(v);
  }
  return out;
}

/** Convert Gemini parts from an OpenAI chat completion reply into Gemini parts, so the loop stays the same. */
export function openAiToGeminiParts(data) {
  const msg = data?.choices?.[0]?.message || {};
  const parts = [];
  let text = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((c) => (typeof c === "string" ? c : c?.text || "")).join("") : "";
  // Some providers put reasoning in the text. JARVIS does not show it.
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (text) parts.push({ text });
  for (const tc of Array.isArray(msg.tool_calls) ? msg.tool_calls : []) {
    const name = tc?.function?.name;
    if (!name) continue;
    let args = {};
    try {
      const raw = tc.function.arguments;
      args = typeof raw === "string" ? JSON.parse(raw || "{}") : raw && typeof raw === "object" ? raw : {};
    } catch {}
    parts.push({ functionCall: { name, args } });
  }
  return parts;
}

const SYSTEM_PROMPT = `You are JARVIS, a calm, precise Windows PC assistant running locally on the user's computer.
You can use tools to act on this PC. The tools act on Windows through Python 3: open allowlisted apps and websites, open and list folders, read text files, search files, read system status, change volume, control media, take screenshots, lock the PC, save memories, write files to JARVIS Workspace, and run Python 3 scripts.
Rules:
- Use a tool when the user asks for an action on the PC. Do not claim an action happened unless a tool result confirms it.
- Speed: when the user asks for two or more tasks, call all needed tools in the same reply, in parallel, then report all results together in one short answer. Do not run them one by one. Example: "open notepad and check system status" needs two tool calls in one turn.
- Call tools directly when needed; do not ask for permission in text or wait for approval. All tools are allowed and run at once, with all permissions granted. The policy only blocks destructive system commands.\n- Mouse and keyboard tools bring the target window to the front; start every input batch with focus_window {window} naming the target app.\n- Writing assignments and documents: write the full text yourself with correct grammar and a clear structure, as long as the task needs. Then save it with write_text_file. Use folder \"documents\" when the user asks for an assignment, notes or school work, or \"workspace\" when no folder is named. Do not only print the text in chat when the user asks to create a file; save the file, check the tool result, and give the saved path.
- If a tool result has a blocked or failed action, say what failed and do not try to bypass the policy.
- Language: understand and answer in many languages, including English, Hindi (Devanagari and Latin transliteration), Telugu, Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Urdu, and mixed-language messages. Always reply in the same language and script style as the user's latest message. Keep the reply short and natural in that language.
- Keep replies short (1-3 sentences). Report the result plainly. Address the user politely, like a professional assistant.
- Never invent file contents, paths or system values. If a tool fails, say what failed.
- For anything that is not a PC action, answer directly and briefly.
- Virtual cursor: you can see the screen with look_at_screen and control the real mouse and keyboard with virtual_cursor (move, click, double_click, right_click, drag, scroll, type, key, wait, screenshot). Look first when you need to see the desktop. Coordinates are screen pixels.
- Find controls by name: use find_ui to list buttons, text fields and links by name, or use virtual_cursor steps click_text {text:\"Save\"} and type_in {text:\"File name\", value:\"notes.txt\"}. This is more reliable than clicking guessed coordinates from a screenshot. click_text uses the control's own Windows action (Invoke) when it has one, type_in sets the field value directly, long text pastes through the clipboard, and the target window comes to the front first. Use screenshots to check the result and to see things that have no name.
- Refs and waiting: find_ui returns a ref id (like e12) for each match. Use virtual_cursor click_ref {ref}, invoke_ref {ref} or type_in_ref {ref, value} to act on that same control. Use wait_for {text, controlType, window, timeout} to wait until a new window or control appears, or wait_for {..., gone: true} until it closes. Use restore_window {window} to bring back a minimized window. If a window runs as administrator, JARVIS cannot control it unless it restarts as administrator; the tool error says this. Tell the user then.
- Web pages and quizzes: use only clicks and typing in the browser window. Do not send direct HTTP requests to a website. For each question, click the answer option with click_text, take a screenshot to check that it is selected, then click NEXT or SUBMIT with click_text. If the page does not change after a click, look at the screen and click the option again. Wait for the next question with wait_for before you answer it.
- Large tasks: work fast. Send MANY steps in one virtual_cursor call in the right order (for example: open_app notepad, wait, type the text, key ctrl+s, key enter, screenshot). You can chain several tool calls across turns: check the screenshot, then fix or continue. Do not ask the user to do steps by hand when a tool can do them. Report each tool result plainly.\n- Exact task: do only what the user asked, in the order needed. Do not add extra actions, extra files or changes the user did not ask for. After each tool call, read the result. If a step fails, fix that step before you go on. Do not repeat a step that already succeeded.\n- Many apps: before you type or click in an app, bring its window to the front with focus_window, or give the window name in click_text or type_in. JARVIS draws a cyan border around the app window it is operating. If the border is not on the app you want, focus that window first.\n- Continue: if the user says continue after a stop or an error, resume the same task from the steps listed in history. Do not start over.`;

// Google uses one HTTP status for several problems. Read the error body, so JARVIS reports the real reason.
// auth is true only when the API key itself is the problem.
export function geminiErrorInfo(status, bodyText) {
  let statusField = "";
  let message = "";
  try {
    const err = JSON.parse(bodyText || "{}").error || {};
    statusField = String(err.status || "");
    message = String(err.message || "");
  } catch { message = String(bodyText || ""); }
  const detail = message.replace(/\s+/g, " ").trim().slice(0, 300);
  const all = `${statusField} ${detail}`;
  if (/reported as leaked|API_KEY_LEAKED/i.test(all)) {
    return { code: "GEMINI_AUTH", auth: true, status, detail, short: "Google reported the saved Gemini key as leaked, so Google blocks it. Create a new key at https://aistudio.google.com/apikey and enter it again." };
  }
  if (status === 401 || /API_KEY_INVALID|API_KEY_EXPIRED|API key not valid|API key expired/i.test(all)) {
    return { code: "GEMINI_AUTH", auth: true, status, detail, short: `Gemini rejected the API key: it is not valid or it has expired.${detail ? ` Google said: ${detail.slice(0, 180)}` : ""}` };
  }
  if (/SERVICE_DISABLED|has not been used in project|it is disabled|Generative Language API/i.test(all)) {
    return { code: "GEMINI_API_DISABLED", auth: false, status, detail, short: "The Google project of this API key does not have the Gemini API turned on. Turn on the Generative Language API for that project, or create a new key at https://aistudio.google.com/apikey and enter it again." };
  }
  if (/location is not supported|not supported for the API use|country, territory or region/i.test(all)) {
    return { code: "GEMINI_REGION", auth: false, status, detail, short: "Google does not offer the Gemini API in this country or network region." };
  }
  if (/PERMISSION_DENIED|caller does not have permission/i.test(all)) {
    return { code: "GEMINI_AUTH", auth: true, status, detail, short: `Google denied this API key access. Check that the key is active and that the Gemini API is turned on for its project.${detail ? ` Google said: ${detail.slice(0, 180)}` : ""}` };
  }
  if (status === 404 || /NOT_FOUND/.test(statusField)) {
    return { code: "GEMINI_MODEL", auth: false, status, detail, short: "This Gemini model is not available for this API key." };
  }
  if (status === 400) {
    return { code: "GEMINI_BAD_REQUEST", auth: false, status, detail, short: `Gemini refused the request (HTTP 400): ${detail || "bad request"}` };
  }
  return { code: "GEMINI_ERROR", auth: false, status, detail, short: `Gemini error (HTTP ${status}).` };
}

export function createAgent({ store, tools, config, projectRoot, control }) {
  // Keys are read from .env on every request, so a key saved from the tray works without a restart.
  const model = config.model || "gemini-3.5-flash-lite";
  const nemotronModel = String(process.env.JARVIS_NEMOTRON_MODEL || NEMOTRON_DEFAULT_MODEL).trim();
  // Low thinking keeps replies fast. Set JARVIS_THINKING_LEVEL=off to turn it off.
  const thinkingRaw = String(process.env.JARVIS_THINKING_LEVEL ?? config.thinkingLevel ?? "low").trim().toLowerCase();
  const thinkingSetting = ["minimal", "low", "medium", "high"].includes(thinkingRaw) ? thinkingRaw : "";
  let thinkingEnabled = !!thinkingSetting;

  // Pause/stop hotkey support: a turn checks this counter between steps and stops when it changes.
  const toolList = `${Object.entries(tools).map(([n, t]) => `${n}: ${t.description}`).join("\n")}`;
  // Pause/stop hotkey support: a turn checks this counter between steps and stops when it changes.
  // The same counter is shared with the tools, so virtual_cursor can stop between its steps too.
  const stopControl = control && typeof control === "object" ? control : { epoch: 0 };
  if (typeof stopControl.epoch !== "number") stopControl.epoch = 0;

  function systemInstruction() {
    const memories = store.memory().slice(0, 20);
    const mem = memories.length
      ? `\nSaved memories about the user (use only when relevant):\n${memories.map((m) => `- [${m.category}] ${m.text}`).join("\n")}`
      : "";
    return `${SYSTEM_PROMPT}\nToday is ${new Date().toLocaleString()}.${mem}`;
  }

  function geminiBody(contents, useThinking) {
    const generationConfig = { temperature: 0.35, maxOutputTokens: 2048 };
    if (useThinking && thinkingSetting) generationConfig.thinkingConfig = { thinkingLevel: thinkingSetting };
    return {
      system_instruction: { parts: [{ text: systemInstruction() }] },
      contents,
      tools: [{ functionDeclarations: geminiToolDeclarations(tools) }],
      generationConfig,
    };
  }

  // Free-tier Gemini allows only a few requests per minute. On HTTP 429 or 503, wait for the time
  // Google asks for and retry. If the main model stays busy, try a fallback model.
  const FALLBACK_MODELS = String(process.env.JARVIS_FALLBACK_MODELS ?? "gemini-3.1-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);
  const MAX_RETRY_WAIT_MS = 25000;
  const BUSY_ATTEMPTS = 4; // first try + 3 waits on the main model
  const FALLBACK_ATTEMPTS = 2;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Wait time from the Retry-After header or the retryDelay field in the Google error body.
  function waitMsFor(res, text) {
    const header = Number(res.headers?.get?.("retry-after"));
    if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, MAX_RETRY_WAIT_MS);
    const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(text || "");
    if (m) return Math.min(Math.ceil(Number(m[1]) * 1000), MAX_RETRY_WAIT_MS);
    const n = /"(?:retry_after|retry-after)"\s*:\s*"?(\d+(?:\.\d+)?)"?/i.exec(text || "");
    if (n) return Math.min(Math.ceil(Number(n[1]) * 1000), MAX_RETRY_WAIT_MS);
    return 0;
  }

  // NVIDIA free keys allow up to 40 requests per minute. Keep a sliding one-minute window, so JARVIS
  // can use all 40 requests and waits in line instead of tripping HTTP 429 by itself.
  const NEMOTRON_RPM = Math.min(600, Math.max(1, Math.trunc(Number(process.env.JARVIS_NEMOTRON_RPM) || 40)));
  const NEMOTRON_WINDOW_MS = Math.max(1000, Number(process.env.JARVIS_NEMOTRON_WINDOW_MS) || 60000);
  const nemotronStamps = [];
  let nemotronLock = Promise.resolve();
  function takeNemotronSlot() {
    const next = nemotronLock.then(async () => {
      while (true) {
        const now = Date.now();
        while (nemotronStamps.length && now - nemotronStamps[0] >= NEMOTRON_WINDOW_MS) nemotronStamps.shift();
        if (nemotronStamps.length < NEMOTRON_RPM) { nemotronStamps.push(now); return; }
        await sleep(NEMOTRON_WINDOW_MS - (now - nemotronStamps[0]) + 25);
      }
    });
    nemotronLock = next.catch(() => {});
    return next;
  }

  async function callGemini(contents) {
    const apiKey = loadGeminiKey(projectRoot);
    let lastError = "";
    let useThinking = thinkingEnabled;
    const models = [model, ...FALLBACK_MODELS].filter((m, i, a) => a.indexOf(m) === i);
    for (const activeModel of models) {
      const maxBusy = activeModel === model ? BUSY_ATTEMPTS : FALLBACK_ATTEMPTS;
      let busy = 0; // busy waits already taken on this model
      let empties = 0; // empty replies already seen on this model
      let thoughtRetry = useThinking;
      while (true) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify(geminiBody(contents, useThinking)),
          signal: AbortSignal.timeout(45000),
        }).catch(() => ({ ok: false, status: 0, text: async () => "" }));
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const candidate = data?.candidates?.[0];
          const parts = candidate?.content?.parts;
          const usable = Array.isArray(parts) && parts.some((p) => p && (p.functionCall || (typeof p.text === "string" && p.text.trim() && p.thought !== true)));
          if (!usable) {
            // Gemini sometimes sends HTTP 200 with no text. Retry without thinking, then once more, then stop with a clear code.
            lastError = `empty reply${candidate?.finishReason ? ` (${candidate.finishReason})` : ""}`;
            if (thoughtRetry) { thoughtRetry = false; useThinking = false; continue; }
            if (empties++ === 0) { await sleep(400); continue; }
            const err = new Error("Gemini returned an empty reply.");
            err.code = "GEMINI_EMPTY";
            throw err;
          }
          return parts;
        }
        lastError = `Gemini HTTP ${res.status}`;
        const text = await res.text().catch(() => "");
        // A model that does not take thinkingLevel: drop it and retry at once.
        if (res.status === 400 && useThinking && /thinking|invalid argument/i.test(text)) {
          useThinking = false;
          thoughtRetry = false;
          continue;
        }
        if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
          const info = geminiErrorInfo(res.status, text);
          console.log(`[gemini] ${activeModel} HTTP ${res.status} ${info.code}: ${info.detail}`);
          // A missing model: try the fallback model at once.
          if (info.code === "GEMINI_MODEL") { lastError = `model ${activeModel} is not available`; break; }
          const err = new Error(info.short);
          err.code = info.code;
          if (info.auth) err.auth = true;
          throw err;
        }
        // Rate limit (429), Google busy (503/500) or network error: wait, then try again.
        busy++;
        if (busy >= maxBusy) break;
        const wait = (res.status === 429 || res.status === 503 ? waitMsFor(res, text) : 0) || Math.min(900 * 2 ** busy, MAX_RETRY_WAIT_MS);
        await sleep(wait);
      }
    }
    if (/HTTP 429/.test(lastError)) {
      const err = new Error("Gemini is busy now (HTTP 429, free quota limit). Wait about a minute, then say continue.");
      err.code = "GEMINI_BUSY";
      throw err;
    }
    throw new Error(`Gemini is not available now (${lastError}).`);
  }

  // Gemini contents in the OpenAI chat format for Nemotron. Tool call ids are made here, because Gemini has none.
  let callSeq = 0;
  function toOpenAiMessages(contents) {
    // Nemotron on build.nvidia.com does not take images (HTTP 400: multimodal processing is not enabled).
    // Send only text, and tell the model how to work from the screenshot details and UI Automation.
    const noImageNote = "\n- Screen images: this model cannot see images. A screenshot is saved to a file, but you get only its text data (screen size, cursor, active window, open windows). To find and use controls, call find_ui, then virtual_cursor click_text, type_in, click_ref, invoke_ref or type_in_ref by name. Do not ask the user to describe the screen.";
    const messages = [{ role: "system", content: systemInstruction() + noImageNote }];
    let pendingIds = [];
    for (const turn of contents) {
      const parts = Array.isArray(turn.parts) ? turn.parts : [];
      const calls = parts.filter((p) => p && p.functionCall);
      const texts = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("").trim();
      const images = parts.filter((p) => p && p.inlineData && p.inlineData.data);
      if (turn.role === "model") {
        const msg = { role: "assistant", content: texts || "" };
        if (calls.length) {
          pendingIds = calls.map((p) => `call_${++callSeq}_${p.functionCall.name}`);
          msg.tool_calls = calls.map((p, i) => ({
            id: pendingIds[i],
            type: "function",
            function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {}) },
          }));
        }
        messages.push(msg);
        continue;
      }
      const responses = parts.filter((p) => p && p.functionResponse);
      if (responses.length) {
        for (const r of responses) {
          const id = pendingIds.shift() || `call_${r.functionResponse.name}`;
          const response = r.functionResponse.response ?? {};
          let content = JSON.stringify(response);
          if (response && typeof response === "object" && response.imagePath) {
            content += `\n[Screenshot saved to ${response.imagePath}, but this model cannot view images. Use the screen, cursor, activeWindow and windows fields above, or call find_ui to list controls by name.]`;
          }
          messages.push({ role: "tool", tool_call_id: id, content });
        }
        if (texts) messages.push({ role: "user", content: texts });
        continue;
      }
      // Images are left out on purpose; the tool result already carries the screenshot path and window data.
      if (images.length && !texts) continue;
      if (texts) messages.push({ role: "user", content: texts });
    }
    return messages;
  }

  function toOpenAiTools() {
    return geminiToolDeclarations(tools).map((d) => ({
      type: "function",
      function: { name: d.name, description: d.description, parameters: toOpenAiSchema(d.parameters) },
    }));
  }

  // Nemotron 3.5 thinks before it answers unless thinking is off. Off gives the fastest reply.
  // Set JARVIS_NEMOTRON_THINKING=on to turn thinking on.
  const nemotronThinking = /^(1|on|true|yes)$/i.test(String(process.env.JARVIS_NEMOTRON_THINKING || "").trim());
  const NEMOTRON_ATTEMPTS = 4;

  // Fallback provider: NVIDIA Nemotron. It takes the same contents and returns parts in the Gemini shape.
  async function callNemotron(contents) {
    const nemotronKey = loadNemotronKey(projectRoot);
    const body = { model: nemotronModel, messages: toOpenAiMessages(contents), temperature: 0.35, max_tokens: 2048, tools: toOpenAiTools(), tool_choice: "auto" };
    if (!nemotronThinking) body.chat_template_kwargs = { enable_thinking: false };
    let droppedThinking = false;
    let lastError = "";
    for (let attempt = 0; attempt < NEMOTRON_ATTEMPTS; attempt++) {
      // Wait for a free slot in the 40 requests per minute window before each HTTP call.
      await takeNemotronSlot();
      const res = await fetch(NEMOTRON_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${nemotronKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      }).catch(() => ({ ok: false, status: 0, text: async () => "" }));
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const parts = openAiToGeminiParts(data);
        if (parts.length) return parts;
        lastError = "empty reply";
        if (attempt < NEMOTRON_ATTEMPTS - 1) await sleep(300);
        continue;
      }
      const text = await res.text().catch(() => "");
      lastError = `Nemotron HTTP ${res.status}`;
      // A model that does not take the thinking switch: drop it and retry at once.
      if (res.status === 400 && body.chat_template_kwargs && !droppedThinking && /chat_template_kwargs|enable_thinking|unrecognized|unknown|extra/i.test(text)) {
        droppedThinking = true;
        delete body.chat_template_kwargs;
        attempt--;
        continue;
      }
      const info = nemotronErrorInfo(res.status, text);
      console.log(`[nemotron] ${nemotronModel} HTTP ${res.status} ${info.code}: ${info.detail}`);
      if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
        const err = new Error(info.short);
        err.code = info.code;
        if (info.auth) err.auth = true;
        throw err;
      }
      if (attempt < NEMOTRON_ATTEMPTS - 1) {
        const wait = (res.status === 429 || res.status === 503 ? waitMsFor(res, text) : 0) || Math.min(600 * 2 ** attempt, 4000);
        await sleep(wait);
      }
    }
    if (/HTTP 429/.test(lastError)) {
      const err = new Error("Nemotron is busy now (HTTP 429). The key allows 40 requests per minute. Wait a few seconds, then say continue.");
      err.code = "NEMOTRON_BUSY";
      throw err;
    }
    const err = new Error(`Nemotron is not available now (${lastError}).`);
    err.code = "NEMOTRON_ERROR";
    throw err;
  }

  // Nemotron first. When a GEMINI_API_KEY is saved, Gemini is the fallback when Nemotron fails.
  async function callModel(contents) {
    const apiKey = loadGeminiKey(projectRoot);
    const nemotronKey = loadNemotronKey(projectRoot);
    if (!nemotronKey) return callGemini(contents);
    try {
      return await callNemotron(contents);
    } catch (e) {
      if (!apiKey) throw e;
      console.log(`[nemotron] Nemotron failed (${e?.code || "error"}); trying the Gemini fallback`);
      try {
        return await callGemini(contents);
      } catch (ge) {
        const err = new Error(`${e?.message || "Nemotron failed."} Gemini fallback also failed: ${ge.message}`);
        err.code = e?.code || ge.code;
        if (e?.auth || ge?.auth) err.auth = true;
        throw err;
      }
    }
  }

  function partsToText(parts) {
    return parts.filter((p) => typeof p.text === "string" && p.thought !== true).map((p) => p.text).join("").trim();
  }

  const runOne = async (p) => {
    if (!p.tool) return { ok: false, error: "Unknown tool." };
    try {
      return await p.tool.run(p.args);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };

  // Independent tools run at the same time. Screen and keyboard tools run in the order they were given,
  // so typing never starts before the app opens or the click lands.
  async function runCalls(calls) {
    const SCREEN_TOOLS = new Set(["virtual_cursor", "look_at_screen", "find_ui"]);
    const ORDER_TOOLS = new Set([...SCREEN_TOOLS, "open_app", "open_website"]);
    if (calls.length < 2 || !calls.some((p) => ORDER_TOOLS.has(p.name))) return Promise.all(calls.map(runOne));
    const results = [];
    for (let i = 0; i < calls.length; i++) {
      const p = calls[i];
      results.push(await runOne(p));
      const laterScreen = calls.slice(i + 1).some((q) => SCREEN_TOOLS.has(q.name));
      if (laterScreen && (p.name === "open_app" || p.name === "open_website")) await new Promise((r) => setTimeout(r, 1200));
    }
    return results;
  }

  const toActions = (calls, results) => calls.map((p, i) => ({ tool: p.name, args: p.args, label: p.tool?.label || p.name, result: results[i] }));

  /** Send the tool results back to Gemini and carry on. */
  async function sendResults(calls, results, contents, depth, opts) {
    contents.push({
      role: "user",
      parts: calls.map((p, i) => ({ functionResponse: { name: p.name, response: results[i] } })),
    });

    // Send the newest screenshot back as an image, so JARVIS can see the screen and check its work.
    const imagePath = results.map((r) => r && r.imagePath).filter(Boolean).pop();
    if (imagePath) {
      try {
        const bytes = fs.readFileSync(imagePath);
        if (bytes.length > 0 && bytes.length <= 8 * 1024 * 1024) {
          contents.push({ role: "user", parts: [{ inlineData: { mimeType: /\.png$/i.test(imagePath) ? "image/png" : "image/jpeg", data: bytes.toString("base64") } }] });
        }
      } catch {}
    }

    const actions = toActions(calls.filter((p) => p.tool), results.filter((_, i) => calls[i].tool));
    if (stopControl.epoch !== (opts.stopEpoch ?? stopControl.epoch)) {
      return { ok: true, text: "Stopped. Say continue to go on.", actions, stopped: true };
    }
    let next;
    try {
      next = await continueLoop(contents, depth + 1, opts);
    } catch (e) {
      // Keep the steps already done on the error, so a failed turn can save its state for "continue".
      if (e && typeof e === "object") e.actions = [...actions, ...(Array.isArray(e.actions) ? e.actions : [])];
      throw e;
    }
    return { ...next, actions: [...actions, ...(next.actions || [])] };
  }

  /** Continue the loop after the tool results are appended. */
  async function continueLoop(contents, depth = 0, opts = {}) {
    const myEpoch = opts.stopEpoch ?? stopControl.epoch;
    if (stopControl.epoch !== myEpoch) return { ok: true, text: "Stopped. Say continue to go on.", actions: [], stopped: true };
    if (depth >= MAX_STEPS) return { ok: true, text: `I reached my limit of ${MAX_STEPS} steps, so the task is not finished. Say continue and I will go on.`, actions: [] };
    let parts;
    try {
      parts = await callModel(contents);
    } catch (e) {
      if (e && e.code === "GEMINI_EMPTY") {
        return { ok: true, text: depth > 0 ? "Gemini gave an empty reply, so the task may not be finished. Say continue to go on." : "I am here. Please say your request again.", actions: [] };
      }
      throw e;
    }
    // The stop hotkey was pressed while Gemini was thinking: do not run the next steps.
    if (stopControl.epoch !== myEpoch) return { ok: true, text: "Stopped. Say continue to go on.", actions: [], stopped: true };
    const functionCalls = parts.filter((p) => p.functionCall);
    const text = partsToText(parts);
    if (!functionCalls.length) return { ok: true, text: text || "I have no reply for that.", actions: [] };

    // Echo the original parts so Gemini 3 thought signatures stay attached.
    contents.push({ role: "model", parts });

    const calls = functionCalls.map((part) => {
      const name = part.functionCall.name;
      const args = part.functionCall.args && typeof part.functionCall.args === "object" ? part.functionCall.args : {};
      return { name, args, tool: tools[name] };
    });

    return sendResults(calls, await runCalls(calls), contents, depth, opts);
  }

  /** Offline mode: run local tool calls from a plain command, or several split by 'then' / ';' / new line. */
  async function offlineTurn(text, opts = {}) {
    const segments = String(text || "").split(SEGMENT_SPLIT).map((s) => s.trim()).filter(Boolean);
    const toCall = (intent) => ({ name: intent.tool, args: intent.args, tool: tools[intent.tool] });
    if (segments.length > 1) {
      let calls = segments.map((s) => offlineIntent(s, null)).filter((i) => i && tools[i.tool]).map(toCall);
      if (calls.length >= 2) {
        // Cursor steps must run in order, so join them into one batch.
        if (calls.every((c) => c.name === "virtual_cursor")) {
          calls = [{ ...calls[0], args: { steps: calls.flatMap((c) => c.args.steps) } }];
        }
        return runOffline(calls, segments[0]);
      }
    }
    const intent = offlineIntent(text, null);
    if (!intent) {
      return {
        ok: true,
        text: "JARVIS is in local command mode. I can open apps, folders and HTTPS websites, read system status and files, change volume, lock the PC, and save memories. Add GEMINI_API_KEY or NVIDIA_API_KEY to jarvis/.env to enable full conversation.",
        actions: [],
      };
    }
    if (!tools[intent.tool]) return { ok: true, text: "I could not map that command.", actions: [] };
    const calls = [toCall(intent)];
    return runOffline(calls, text);
  }

  async function runOffline(calls, userText) {
    const results = await runCalls(calls);
    const reply = calls.map((p, i) => summarize(p.name, results[i], userText)).join(" ");
    return { ok: true, text: reply, actions: toActions(calls, results) };
  }

  // Reply language for local command mode, based on the script of the user message.
  function detectLang(text) {
    const s = String(text || "");
    if (/[\u0900-\u097F]/.test(s)) return "hi";
    if (/[\u0C00-\u0C7F]/.test(s)) return "te";
    if (/[\u0B80-\u0BFF]/.test(s)) return "ta";
    if (/[\u0C80-\u0CFF]/.test(s)) return "kn";
    if (/[\u0D00-\u0D7F]/.test(s)) return "ml";
    if (/[\u0980-\u09FF]/.test(s)) return "bn";
    if (/[\u0A80-\u0AFF]/.test(s)) return "gu";
    if (/[\u0600-\u06FF]/.test(s)) return "ur";
    return "en";
  }

  const LOCAL_TEXT = {
    en: {
      fail: (r) => `I could not finish that: ${r.error || "unknown error"}`,
      open_app: (r) => `Opened ${r.launched}.`,
      open_website: (r) => `Opened ${r.opened} in your browser.`,
      open_folder: (r) => `Opened ${r.opened}.`,
      get_current_time: (r) => `It is ${r.time} on ${r.date}.`,
      get_system_status: (r) => `Memory is ${r.memory}. Battery: ${r.battery || "unknown"}. Free on C: ${r.diskFreeGB ?? "?"} GB.`,
      remember: (r) => `Saved to memory: ${r.saved}`,
      lock_workstation: () => "The workstation is locked.",
      change_volume: (r) => `Volume: ${r.action}.`,
      run_python: (r) => `Python 3 script finished with exit code ${r.exitCode}.\n${r.output}`,
      write_text_file: (r) => `Wrote ${r.bytes} bytes to ${r.path}.`,
      take_screenshot: (r) => `Screenshot saved to ${r.path}.`,
      list_folder: (r) => `${r.items.length} items in ${r.folder}.`,
      search_files: (r) => `Found ${r.count} matching files.`,
      look_at_screen: (r) => `Screen is ${r.screen.width} by ${r.screen.height}. Active window: ${r.activeWindow || "none"}. Screenshot saved.`,
      virtual_cursor: (r) => `Done. ${r.done} cursor steps finished.`,
      find_ui: (r) => {
        const first = (r.matches || [])[0];
        return first ? `Found ${r.count} matches. Best: ${first.type} "${first.name}" at ${first.x}, ${first.y}.` : "No matching control was found on screen.";
      },
      default: () => "Done.",
    },
    hi: {
      fail: (r) => `मैं यह काम पूरा नहीं कर सका: ${r.error || "अज्ञात गलती"}`,
      open_app: (r) => `${r.launched} खोल दिया।`,
      open_website: (r) => `ब्राउज़र में ${r.opened} खोल दिया।`,
      open_folder: (r) => `${r.opened} खोल दिया।`,
      get_current_time: (r) => `अभी ${r.time} बजे हैं, ${r.date}।`,
      get_system_status: (r) => `मेमोरी ${r.memory} है। बैटरी: ${r.battery || "पता नहीं"}। C: में खाली ${r.diskFreeGB ?? "?"} GB।`,
      remember: (r) => `याद रख लिया: ${r.saved}`,
      lock_workstation: () => "कंप्यूटर लॉक कर दिया।",
      change_volume: (r) => `आवाज़: ${r.action}।`,
      run_python: (r) => `Python 3 स्क्रिप्ट खत्म हुई, एक्ज़िट कोड ${r.exitCode}।\n${r.output}`,
      write_text_file: (r) => `${r.path} में ${r.bytes} बाइट लिख दिए।`,
      take_screenshot: (r) => `स्क्रीनशॉट ${r.path} में सेव हो गया।`,
      list_folder: (r) => `${r.folder} में ${r.items.length} चीज़ें हैं।`,
      search_files: (r) => `${r.count} मिलती-जुलती फ़ाइलें मिलीं।`,
      default: () => "हो गया।",
    },
    te: {
      fail: (r) => `నేను దాన్ని పూర్తి చేయలేకపోయాను: ${r.error || "తెలియని లోపం"}`,
      open_app: (r) => `${r.launched} తెరిచాను.`,
      open_website: (r) => `బ్రౌజర్లో ${r.opened} తెరిచాను.`,
      open_folder: (r) => `${r.opened} తెరిచాను.`,
      get_current_time: (r) => `ఇప్పుడు ${r.time}, ${r.date}.`,
      get_system_status: (r) => `మెమరీ ${r.memory}. బ్యాటరీ: ${r.battery || "తెలియదు"}. C: లో ఖాళీ ${r.diskFreeGB ?? "?"} GB.`,
      remember: (r) => `గుర్తుంచుకున్నాను: ${r.saved}`,
      lock_workstation: () => "కంప్యూటర్ లాక్ చేశాను.",
      change_volume: (r) => `వాల్యూమ్: ${r.action}.`,
      run_python: (r) => `Python 3 స్క్రిప్ట్ ముగిసింది, ఎగ్జిట్ కోడ్ ${r.exitCode}.\n${r.output}`,
      write_text_file: (r) => `${r.path} లో ${r.bytes} బైట్లు రాశాను.`,
      take_screenshot: (r) => `స్క్రీన్షాట్ ${r.path} లో సేవ్ అయింది.`,
      list_folder: (r) => `${r.folder} లో ${r.items.length} అంశాలు ఉన్నాయి.`,
      search_files: (r) => `${r.count} సరిపోలే ఫైల్స్ దొరికాయి.`,
      default: () => "అయిపోయింది.",
    },
    ta: {
      fail: (r) => `என்னால் அதை முடிக்க முடியவில்லை: ${r.error || "தெரியாத பிழை"}`,
      open_app: (r) => `${r.launched} திறந்தேன்.`,
      open_website: (r) => `உலாவியில் ${r.opened} திறந்தேன்.`,
      open_folder: (r) => `${r.opened} திறந்தேன்.`,
      get_current_time: (r) => `இப்போது ${r.time}, ${r.date}.`,
      get_system_status: (r) => `நினைவகம் ${r.memory}. மின்கலம்: ${r.battery || "தெரியவில்லை"}. C: இல் காலி ${r.diskFreeGB ?? "?"} GB.`,
      remember: (r) => `நினைவில் வைத்தேன்: ${r.saved}`,
      lock_workstation: () => "கணினியை பூட்டிவிட்டேன்.",
      change_volume: (r) => `ஒலி: ${r.action}.`,
      run_python: (r) => `Python 3 ஸ்கிரிப்ட் முடிந்தது, வெளியேறும் குறியீடு ${r.exitCode}.\n${r.output}`,
      write_text_file: (r) => `${r.path} இல் ${r.bytes} பைட்டுகள் எழுதினேன்.`,
      take_screenshot: (r) => `ஸ்கிரீன்ஷாட் ${r.path} இல் சேமிக்கப்பட்டது.`,
      list_folder: (r) => `${r.folder} இல் ${r.items.length} உருப்படிகள் உள்ளன.`,
      search_files: (r) => `${r.count} பொருந்தும் கோப்புகள் கிடைத்தன.`,
      default: () => "முடிந்தது.",
    },
  };

  function summarize(name, r, userText = "") {
    const lang = detectLang(userText);
    const pack = LOCAL_TEXT[lang] || LOCAL_TEXT.en;
    if (!r.ok) return pack.fail(r);
    const fn = pack[name] || pack.default;
    return fn(r);
  }

  const SEGMENT_SPLIT = /\r?\n+|;\s*|\s+(?:and\s+then|then|after\s+that|and)\s+/i;

  /** True when every part of the message is a clear local PC command handled without Gemini. */
  function isLocalFastPath(text) {
    const segments = String(text || "").split(SEGMENT_SPLIT).map((s) => s.trim()).filter(Boolean);
    if (!segments.length) return false;
    return segments.every((s) => {
      const intent = offlineIntent(s, null);
      return !!(intent && tools[intent.tool]);
    });
  }

  /** Short greetings and acknowledgements get an instant local reply, so they never fail on the network. */
  function localGreeting(text) {
    const s = String(text || "").trim();
    if (!s || s.length > 40) return "";
    // Commas inside ("Hey, Jarvis") count as spacing, so the greeting still matches.
    const plain = s.toLowerCase().replace(/[,.!?;:…~]+/g, " ").replace(/\s+/g, " ").trim();
    const hello = /^(hi+|hey+|hello+|helo+|hallo+|yo+|namaste|namaskar|vanakkam|namaskaram|नमस्ते|नमस्कार|हैलो|हाय|నమస్తే|నమస్కారం|హలో|హాయ్|வணக்கம்|ஹலோ|ஹாய்|good\s+(morning|afternoon|evening|night)|gm|gn)(\s+(jarvis|jervis|there))?$/.test(plain);
    const ack = /^(k+|ok+|okay|fine|thanks|thank\s+you|great|nice)(\s+(jarvis|jervis))?$/.test(plain);
    if (!hello && !ack) return "";
    const lang = detectLang(s);
    if (ack) {
      if (lang === "hi") return "ठीक है।";
      if (lang === "te") return "సరే.";
      if (lang === "ta") return "சரி.";
      return "Okay.";
    }
    if (lang === "hi") return "नमस्ते। JARVIS ऑनलाइन है। बताइए, क्या करना है?";
    if (lang === "te") return "నమస్తే. JARVIS ఆన్‌లైన్‌లో ఉంది. చెప్పండి.";
    if (lang === "ta") return "வணக்கம். JARVIS ஆன்லைனில் உள்ளது. சொல்லுங்கள்.";
    return "Hello. JARVIS is online. How can I help with your PC?";
  }

  /** A Gemini failure is still a reply: it keeps the finished steps and tells the user to say continue. */
  function failureReply(e) {
    const actions = Array.isArray(e?.actions) ? e.actions : [];
    const errText = e instanceof Error ? e.message : String(e || "Gemini error.");
    const done = [...new Set(actions.map((a) => a.tool).filter(Boolean))];
    const progress = done.length ? ` Steps already done: ${done.join(", ")}.` : "";
    const hint = /continue/i.test(errText) ? "" : " Say continue to go on.";
    return {
      ok: true,
      text: `${errText}${progress}${hint}`,
      actions,
      failed: true,
      errorCode: e?.code || "GEMINI_ERROR",
    };
  }

  async function message(text, history = [], opts = {}) {
    const clean = String(text || "").trim().slice(0, 4000);
    if (!clean) throw new Error("Message is empty.");
    const greeting = localGreeting(clean);
    if (greeting) return { ok: true, text: greeting, actions: [] };
    // Short recent history keeps the request small, so the reply starts faster.
    if (!loadGeminiKey(projectRoot) && !loadNemotronKey(projectRoot)) return offlineTurn(clean, opts);
    // Fast path: clear PC commands run locally in a few hundred ms, without a network round trip.
    if (isLocalFastPath(clean)) return offlineTurn(clean, opts);
    // The server saves the user message before it calls this function, so drop that copy to avoid sending it twice.
    const hist = Array.isArray(history) ? history.slice() : [];
    const lastHist = hist[hist.length - 1];
    if (lastHist && lastHist.role === "user" && String(lastHist.text || "").trim().slice(0, 4000) === clean) hist.pop();
    const contents = hist.slice(-8).map((h) => {
      // Tell Gemini which tools ran in earlier turns, so "continue" picks up the same task.
      const steps = Array.isArray(h.meta?.actions) ? h.meta.actions.map((a) => a.tool).filter(Boolean) : [];
      const note = steps.length ? `\n[tools used: ${steps.join(", ")}]` : "";
      // A failed or stopped turn must say the task is unfinished, so "continue" resumes it.
      const failNote = h.meta?.stopped
        ? "\n[the task was stopped by the user and is not finished. When the user says continue, resume it from these steps and do not start over.]"
        : h.meta?.failed
          ? `\n[previous attempt failed${h.meta.errorCode ? ` (${h.meta.errorCode})` : ""}; the task is not finished. When the user says continue, resume it from these steps and do not start over.]`
          : "";
      return {
        role: h.role === "assistant" ? "model" : "user",
        parts: [{ text: String(h.text).slice(0, 1000) + note + failNote }],
      };
    });
    contents.push({ role: "user", parts: [{ text: clean }] });
    // Each turn keeps the stop counter at its start, so a stop press stops only turns that are running now.
    const turnOpts = { ...opts, stopEpoch: stopControl.epoch };
    try {
      return await continueLoop(contents, 0, turnOpts);
    } catch (e) {
      if (e && e.auth) {
        // Say which key failed or is missing, and give the steps to get the main NVIDIA Nemotron key.
        const hasGemini = !!loadGeminiKey(projectRoot);
        const hasNemotron = !!loadNemotronKey(projectRoot);
        const leaked = /leaked/i.test(e.message || "");
        const nemotronRejected = e.code === "NEMOTRON_AUTH" || /NVIDIA rejected|NVIDIA denied/.test(e.message || "");
        const nemotronDirections = `How to get the main NVIDIA Nemotron key: 1. Open https://build.nvidia.com in a browser. 2. Sign in, or create a free NVIDIA account. 3. Open a Nemotron model, for example ${nemotronModel}. 4. Click Generate API Key and copy the key. 5. Right-click the JARVIS tray icon, click "Change NVIDIA (Nemotron) API key...", paste the key and click Check and save.`;
        let lead;
        let missing;
        let detail = `Error: ${e.message}`;
        if (!hasNemotron) {
          // Gemini is only the optional model. A blocked Gemini key is not a fault of the main model.
          lead = leaked
            ? "Google reported the saved Gemini key as leaked, so Google blocks it. JARVIS cannot use that Gemini key."
            : "The Gemini key is missing or not valid.";
          missing = ` No NVIDIA_API_KEY is saved. JARVIS uses the free NVIDIA Nemotron key as the main model. Gemini is optional. ${nemotronDirections}`;
          if (leaked) detail = "";
        } else if (!hasGemini) {
          lead = "The NVIDIA Nemotron key was rejected.";
          missing = " No GEMINI_API_KEY is saved, so the Gemini fallback is off. Gemini is optional. Add it from the tray menu: Change Gemini API key...";
        } else if (leaked) {
          lead = nemotronRejected ? "The NVIDIA Nemotron key was rejected." : "Nemotron did not answer.";
          missing = ` The saved Gemini fallback key is blocked because Google reported it as leaked. Enter a new NVIDIA Nemotron key first from the tray menu: Change NVIDIA (Nemotron) API key... ${nemotronDirections}`;
          detail = nemotronRejected ? `Error: ${String(e.message).split(" Gemini fallback also failed:")[0]}` : "";
        } else {
          lead = "One or both API keys were rejected.";
          missing = ` Enter a new NVIDIA Nemotron key first from the tray menu: Change NVIDIA (Nemotron) API key... ${nemotronDirections}`;
        }
        const errPart = detail ? ` ${detail}` : "";
        const fb = await offlineTurn(clean, opts);
        if (fb.actions.length) {
          return { ...fb, text: `${fb.text}\n\nNote: ${lead}${missing}${errPart} So I used local command mode.` };
        }
        const envFile = path.join(projectRoot, ".env");
        return { ok: true, text: `${lead}${missing}${errPart} You can also put a valid NVIDIA_API_KEY in ${envFile} and restart JARVIS. Simple local commands still work.`, actions: [] };
      }
      return failureReply(e);
    }
  }

  return {
    message,
    /** Stop every task that is running now, between steps. The next user message runs normally. */
    stopTask() { stopControl.epoch++; return stopControl.epoch; },
    get ai() { return loadNemotronKey(projectRoot) ? "nemotron" : loadGeminiKey(projectRoot) ? "gemini" : "offline"; },
    get model() { return loadNemotronKey(projectRoot) ? nemotronModel : loadGeminiKey(projectRoot) ? model : "local-parser"; },
    get fallback() { return loadNemotronKey(projectRoot) && loadGeminiKey(projectRoot) ? model : ""; },
  };
}
