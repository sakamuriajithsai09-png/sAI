// Agent loop: Gemini function calling with an approval gate, plus a local parser when no key is set.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { geminiToolDeclarations } from "./tools.mjs";
import { offlineIntent } from "./policy.mjs";

const MAX_STEPS = 8;
const APPROVAL_TTL_MS = 5 * 60 * 1000;

export function loadGeminiKey(projectRoot) {
  // Test hook: force local command mode even when a key exists.
  if (process.env.JARVIS_GEMINI_OFFLINE === "1") return "";
  // The key in jarvis/.env wins over any key in the shell environment.
  for (const file of [path.join(projectRoot, ".env"), path.join(projectRoot, "agent", ".env")]) {
    try {
      const text = fs.readFileSync(file, "utf8");
      const line = text.split(/\r?\n/).find((l) => /^\s*GEMINI_API_KEY\s*=/.test(l));
      if (line) {
        const value = line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
        if (value) return value;
      }
    } catch {}
  }
  return (process.env.GEMINI_API_KEY || "").trim();
}

const SYSTEM_PROMPT = `You are JARVIS, a calm, precise Windows PC assistant running locally on the user's computer.
You can use tools to act on this PC. The tools act on Windows through Python 3: open allowlisted apps and websites, open and list folders, read text files, search files, read system status, change volume, control media, take screenshots, lock the PC, save memories, write files to JARVIS Workspace, and run Python 3 scripts.
Rules:
- Use a tool when the user asks for an action on the PC. Do not claim an action happened unless a tool result confirms it.
- Speed: when the user asks for two or more tasks, call all needed tools in the same reply, in parallel, then report all results together in one short answer. Do not run them one by one. Example: "open notepad and check system status" needs two tool calls in one turn.
- All tools run automatically without asking the user. Call the tool directly when it is needed. The policy blocks destructive system commands before they run.
- If a tool result has a blocked or failed action, say what failed and do not try to bypass the policy.
- Language: understand and answer in many languages, including English, Hindi (Devanagari and Latin transliteration), Telugu, Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Urdu, and mixed-language messages. Always reply in the same language and script style as the user's latest message. Keep the reply short and natural in that language.
- Keep replies short (1-3 sentences). Report the result plainly. Address the user politely, like a professional assistant.
- Never invent file contents, paths or system values. If a tool fails, say what failed.
- For anything that is not a PC action, answer directly and briefly.
- Virtual cursor: you can see the screen with look_at_screen and control the real mouse and keyboard with virtual_cursor (move, click, double_click, right_click, drag, scroll, type, key, wait, screenshot). Look first when you need to see the desktop. Coordinates are screen pixels.
- Find controls by name: use find_ui to list buttons, text fields and links by name, or use virtual_cursor steps click_text {text:\"Save\"} and type_in {text:\"File name\", value:\"notes.txt\"}. This is more reliable than clicking guessed coordinates from a screenshot. click_text uses the control's own Windows action (Invoke) when it has one, type_in sets the field value directly, long text pastes through the clipboard, and the target window comes to the front first. Use screenshots to check the result and to see things that have no name.
- Refs and waiting: find_ui returns a ref id (like e12) for each match. Use virtual_cursor click_ref {ref}, invoke_ref {ref} or type_in_ref {ref, value} to act on that same control. Use wait_for {text, controlType, window, timeout} to wait until a new window or control appears, or wait_for {..., gone: true} until it closes. Use restore_window {window} to bring back a minimized window. If a window runs as administrator, JARVIS cannot control it unless it restarts as administrator; the tool error says this. Tell the user then.
- Large tasks: work fast and automatic. Send MANY steps in one virtual_cursor call in the right order (for example: open_app notepad, wait, type the text, key ctrl+s, key enter, screenshot). You can chain several tool calls across turns: check the screenshot, then fix or continue. Do not ask the user to do steps by hand when a tool can do them. Report each tool result plainly.`;

export function createAgent({ store, tools, config, projectRoot }) {
  const apiKey = loadGeminiKey(projectRoot);
  const model = config.model || "gemini-3.5-flash-lite";
  const pending = new Map();
  // Low thinking keeps replies fast. Set JARVIS_THINKING_LEVEL=off to turn it off.
  const thinkingRaw = String(process.env.JARVIS_THINKING_LEVEL ?? config.thinkingLevel ?? "low").trim().toLowerCase();
  const thinkingSetting = ["minimal", "low", "medium", "high"].includes(thinkingRaw) ? thinkingRaw : "";
  let thinkingEnabled = !!thinkingSetting;

  const toolList = `${Object.entries(tools).map(([n, t]) => `${n}: ${t.description}`).join("\n")}`;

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

  async function callGemini(contents) {
    let lastError = "";
    let useThinking = thinkingEnabled;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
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
          // Gemini sometimes sends HTTP 200 with no text. Retry once without thinking, then stop with a clear code.
          lastError = `empty reply${candidate?.finishReason ? ` (${candidate.finishReason})` : ""}`;
          if (attempt === 1) {
            if (useThinking) { useThinking = false; attempt--; continue; }
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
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
        thinkingEnabled = false;
        attempt--;
        continue;
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        const why = /API key not valid/i.test(text) ? "The API key is not valid." : "Check GEMINI_API_KEY in jarvis/.env.";
        const err = new Error(`Gemini rejected the request (${res.status}). ${why}`);
        err.code = "GEMINI_AUTH";
        throw err;
      }
      if (attempt === 1) await new Promise((r) => setTimeout(r, 900));
    }
    throw new Error(`Gemini is not available now (${lastError}).`);
  }

  function partsToText(parts) {
    return parts.filter((p) => typeof p.text === "string" && p.thought !== true).map((p) => p.text).join("").trim();
  }

  function describeCall(name, args) {
    const parts = Object.entries(args || {}).map(([k, v]) => `${k}: ${String(v).slice(0, 300)}`);
    return `${name}(${parts.join(", ")})`;
  }

  function confirmAsk(labels) {
    const names = [...new Set(labels)];
    return {
      ok: true,
      text: `This action needs your spoken confirmation: ${names.join(", ")}. Say yes to run it, or no to cancel.`,
      needsConfirm: { labels: names },
      actions: [],
    };
  }

  /** Continue the loop after the tool results are appended. Runs every call in one reply together. */
  async function continueLoop(contents, depth = 0, opts = {}) {
    if (depth >= MAX_STEPS) return { ok: true, text: "I stopped after several steps to stay safe. Tell me how to continue.", actions: [] };
    let parts;
    try {
      parts = await callGemini(contents);
    } catch (e) {
      if (e && e.code === "GEMINI_EMPTY") {
        return { ok: true, text: depth > 0 ? "Done." : "I am here. Please say your request again.", actions: [] };
      }
      throw e;
    }
    const calls = parts.filter((p) => p.functionCall);
    const text = partsToText(parts);
    if (!calls.length) return { ok: true, text: text || "I have no reply for that.", actions: [] };

    // Echo the original parts so Gemini 3 thought signatures stay attached.
    contents.push({ role: "model", parts });

    const parsed = calls.map((part) => {
      const name = part.functionCall.name;
      const args = part.functionCall.args && typeof part.functionCall.args === "object" ? part.functionCall.args : {};
      return { name, args, tool: tools[name] };
    });

    // Approval gate stays available for any future tool that sets approval: "always". All current tools are automatic.
    if (parsed.length === 1 && parsed[0].tool && parsed[0].tool.approval === "always") {
      const { name, args, tool } = parsed[0];
      const id = crypto.randomUUID();
      pending.set(id, { id, name, args, contents, expiresAt: Date.now() + APPROVAL_TTL_MS, depth });
      return {
        ok: true,
        text: text || `I need your approval to run this: ${describeCall(name, args)}`,
        pending: { id, tool: name, label: tool.label || name, description: describeCall(name, args), args },
        actions: [],
      };
    }

    // Background voice: ask before running a destructive tool. Nothing runs until the user says yes.
    const runnable = parsed.filter((p) => p.tool && p.tool.approval !== "always");
    if (opts.confirmDestructive) {
      const risky = runnable.filter((p) => p.tool.destructive);
      if (risky.length) {
        const ask = confirmAsk(risky.map((p) => p.tool.label || p.name));
        ask.needsConfirm.tools = risky.map((p) => p.name);
        return ask;
      }
    }

    // Independent tools run at the same time. Screen and keyboard tools run in the order the model sent them,
    // so typing never starts before the app opens or the click lands.
    const runOne = async (p) => {
      try {
        return await p.tool.run(p.args);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    };
    const SCREEN_TOOLS = new Set(["virtual_cursor", "look_at_screen", "find_ui"]);
    const ORDER_TOOLS = new Set(["virtual_cursor", "look_at_screen", "find_ui", "open_app", "open_website"]);
    let results;
    if (runnable.length > 1 && runnable.some((p) => ORDER_TOOLS.has(p.name))) {
      results = [];
      for (let i = 0; i < runnable.length; i++) {
        const p = runnable[i];
        results.push(await runOne(p));
        const laterScreen = runnable.slice(i + 1).some((q) => SCREEN_TOOLS.has(q.name));
        if (laterScreen && (p.name === "open_app" || p.name === "open_website")) await new Promise((r) => setTimeout(r, 1200));
      }
    } else {
      results = await Promise.all(runnable.map(runOne));
    }

    const responses = parsed.map((p) => {
      if (!p.tool) return { functionResponse: { name: p.name, response: { error: "Unknown tool." } } };
      if (p.tool.approval === "always") {
        return { functionResponse: { name: p.name, response: { ok: false, error: "This tool needs a single request. Ask for this task alone." } } };
      }
      const index = runnable.indexOf(p);
      return { functionResponse: { name: p.name, response: results[index] } };
    });
    contents.push({ role: "user", parts: responses });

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

    const actions = runnable.map((p) => ({
      tool: p.name, args: p.args, label: p.tool.label || p.name, result: results[runnable.indexOf(p)],
    }));
    const next = await continueLoop(contents, depth + 1, opts);
    return { ...next, actions: [...actions, ...(next.actions || [])] };
  }

  /** Offline mode: run local tool calls from a plain command, or several split by 'then' / ';' / new line. */
  async function offlineTurn(text, opts = {}) {
    const segments = String(text || "").split(SEGMENT_SPLIT).map((s) => s.trim()).filter(Boolean);
    if (segments.length > 1) {
      const jobs = segments.map((s) => ({ s, intent: offlineIntent(s, null) })).filter((j) => j.intent && tools[j.intent.tool] && tools[j.intent.tool].approval !== "always");
      if (jobs.length >= 2 && jobs.every((j) => j.intent.tool === "virtual_cursor")) {
        // Cursor steps must run in order, so join them into one batch.
        const steps = jobs.flatMap((j) => j.intent.args.steps);
        let result;
        try { result = await tools.virtual_cursor.run({ steps }); } catch (e) { result = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
        const actions = [{ tool: "virtual_cursor", args: { steps }, label: tools.virtual_cursor.label || "virtual_cursor", result }];
        return { ok: true, text: summarize("virtual_cursor", result, segments[0]), actions };
      }
      if (jobs.length >= 2) {
        if (opts.confirmDestructive) {
          const risky = jobs.filter((j) => tools[j.intent.tool].destructive);
          if (risky.length) {
            const ask = confirmAsk(risky.map((j) => tools[j.intent.tool].label || j.intent.tool));
            ask.needsConfirm.tools = risky.map((j) => j.intent.tool);
            return ask;
          }
        }
        const runJob = async (j) => {
          const tool = tools[j.intent.tool];
          let result;
          try { result = await tool.run(j.intent.args); } catch (e) { result = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
          return { intent: j.intent, tool, result };
        };
        let done;
        if (jobs.some((j) => j.intent.tool === "virtual_cursor")) {
          // Screen work must follow the order the user said it: open the app, give it a moment, then type or click.
          done = [];
          for (const j of jobs) {
            done.push(await runJob(j));
            if (j.intent.tool === "open_app") await new Promise((r) => setTimeout(r, 900));
          }
        } else {
          done = await Promise.all(jobs.map(runJob));
        }
        const actions = done.map((d) => ({ tool: d.intent.tool, args: d.intent.args, label: d.tool.label || d.intent.tool, result: d.result }));
        const reply = done.map((d) => summarize(d.intent.tool, d.result, segments[0])).join(" ");
        return { ok: true, text: reply, actions };
      }
    }
    const intent = offlineIntent(text, null);
    if (!intent) {
      return {
        ok: true,
        text: "JARVIS is in local command mode. I can open apps, folders and HTTPS websites, read system status and files, change volume, lock the PC, and save memories. Add GEMINI_API_KEY to jarvis/.env to enable full conversation.",
        actions: [],
      };
    }
    const tool = tools[intent.tool];
    if (!tool) return { ok: true, text: "I could not map that command.", actions: [] };
    if (tool.approval === "always") {
      const id = crypto.randomUUID();
      pending.set(id, { id, name: intent.tool, args: intent.args, contents: null, expiresAt: Date.now() + APPROVAL_TTL_MS, offline: true, userText: text });
      return {
        ok: true,
        text: `I need your approval to run this: ${describeCall(intent.tool, intent.args)}`,
        pending: { id, tool: intent.tool, label: tool.label || intent.tool, description: describeCall(intent.tool, intent.args), args: intent.args },
        actions: [],
      };
    }
    if (opts.confirmDestructive && tool.destructive) {
      const ask = confirmAsk([tool.label || intent.tool]);
      ask.needsConfirm.tools = [intent.tool];
      return ask;
    }
    let result;
    try { result = await tool.run(intent.args); } catch (e) { result = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    return { ok: true, text: summarize(intent.tool, result, text), actions: [{ tool: intent.tool, args: intent.args, label: tool.label || intent.tool, result }] };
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
      return !!(intent && tools[intent.tool] && tools[intent.tool].approval !== "always");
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

  async function message(text, history = [], opts = {}) {
    const clean = String(text || "").trim().slice(0, 4000);
    if (!clean) throw new Error("Message is empty.");
    const greeting = localGreeting(clean);
    if (greeting) return { ok: true, text: greeting, actions: [] };
    // Short recent history keeps the request small, so the reply starts faster.
    if (!apiKey) return offlineTurn(clean, opts);
    // Fast path: clear PC commands run locally in a few hundred ms, without a network round trip.
    if (isLocalFastPath(clean)) return offlineTurn(clean, opts);
    // The server saves the user message before it calls this function, so drop that copy to avoid sending it twice.
    const hist = Array.isArray(history) ? history.slice() : [];
    const lastHist = hist[hist.length - 1];
    if (lastHist && lastHist.role === "user" && String(lastHist.text || "").trim().slice(0, 4000) === clean) hist.pop();
    const contents = hist.slice(-8).map((h) => ({
      role: h.role === "assistant" ? "model" : "user",
      parts: [{ text: String(h.text).slice(0, 1000) }],
    }));
    contents.push({ role: "user", parts: [{ text: clean }] });
    try {
      return await continueLoop(contents, 0, opts);
    } catch (e) {
      if (e && e.code === "GEMINI_AUTH") {
        const fb = await offlineTurn(clean, opts);
        if (fb.actions.length || fb.pending) {
          return { ...fb, text: `${fb.text}\n\nNote: Gemini rejected the API key, so I used local command mode.` };
        }
        return { ok: true, text: "Gemini rejected the API key. Put a valid GEMINI_API_KEY in jarvis/.env and restart JARVIS. Simple local commands still work.", actions: [] };
      }
      throw e;
    }
  }

  async function approve(id, approve) {
    const item = pending.get(id);
    pending.delete(id);
    if (!item) throw new Error("This approval request has expired or was already answered.");
    const tool = tools[item.name];
    if (item.offline || !item.contents) {
      if (!approve) return { ok: true, text: "Cancelled. I did not run it.", actions: [{ tool: item.name, args: item.args, label: tool.label || item.name, result: { ok: false, denied: true } }] };
      let result;
      try { result = await tool.run(item.args); } catch (e) { result = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      return { ok: true, text: summarize(item.name, result, item.userText || ""), actions: [{ tool: item.name, args: item.args, label: tool.label || item.name, result }] };
    }
    if (!approve) {
      item.contents.push({ role: "user", parts: [{ functionResponse: { name: item.name, response: { ok: false, denied: true, error: "The user denied this action." } } }] });
      const next = await continueLoop(item.contents, item.depth);
      return { ...next, actions: [{ tool: item.name, args: item.args, label: tool.label || item.name, result: { ok: false, denied: true } }, ...(next.actions || [])] };
    }
    let result;
    try { result = await tool.run(item.args); } catch (e) { result = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    item.contents.push({ role: "user", parts: [{ functionResponse: { name: item.name, response: result } }] });
    const next = await continueLoop(item.contents, item.depth);
    return { ...next, actions: [{ tool: item.name, args: item.args, label: tool.label || item.name, result }, ...(next.actions || [])] };
  }

  function prunePending() {
    const now = Date.now();
    for (const [id, item] of pending) if (item.expiresAt < now) pending.delete(id);
  }

  return {
    message, approve, prunePending,
    ai: apiKey ? "gemini" : "offline",
    model: apiKey ? model : "local-parser",
  };
}
