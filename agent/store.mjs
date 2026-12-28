// Local JSON storage for the Windows agent. Data stays on this PC.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export class JsonStore {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.memoryFile = path.join(dir, "memory.json");
    this.historyFile = path.join(dir, "history.json");
    this.configFile = path.join(dir, "agent.config.json");
  }

  read(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
  }

  write(file, value, pretty = true) {
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(value, null, pretty ? 2 : 0), "utf8");
    fs.renameSync(tmp, file);
  }

  /** Loads or creates the local agent config with a random pairing token. */
  config() {
    const existing = this.read(this.configFile, null);
    const cfg = existing && typeof existing === "object" ? existing : {};
    let changed = false;
    if (typeof cfg.token !== "string" || cfg.token.length < 24) { cfg.token = crypto.randomBytes(24).toString("hex"); changed = true; }
    const RETIRED_MODELS = ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro", "gemini-flash-latest", "gemini-pro-latest"];
    if (typeof cfg.model !== "string" || RETIRED_MODELS.includes(cfg.model)) { cfg.model = "gemini-3.5-flash-lite"; changed = true; }
    if (!Array.isArray(cfg.allowedOrigins)) {
      cfg.allowedOrigins = ["http://localhost:8080", "http://127.0.0.1:8080", "http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3000", "http://127.0.0.1:3000"];
      changed = true;
    }
    if (changed) this.write(this.configFile, cfg);
    return cfg;
  }

  memory() { const m = this.read(this.memoryFile, []); return Array.isArray(m) ? m : []; }
  addMemory(text, category = "Fact") {
    const clean = String(text || "").trim().slice(0, 500);
    if (!clean) throw new Error("Memory text is empty.");
    const list = this.memory();
    if (list.some((m) => m.text.toLowerCase() === clean.toLowerCase())) return list.find((m) => m.text.toLowerCase() === clean.toLowerCase());
    const item = { id: crypto.randomUUID(), text: clean, category: String(category || "Fact").slice(0, 40), at: Date.now() };
    list.unshift(item);
    this.write(this.memoryFile, list.slice(0, 200));
    return item;
  }
  deleteMemory(id) {
    const list = this.memory();
    const next = list.filter((m) => m.id !== id);
    this.write(this.memoryFile, next);
    return next.length !== list.length;
  }

  // History is kept in memory after the first read, so each message does not parse the file again.
  history() {
    if (!Array.isArray(this._history)) {
      const h = this.read(this.historyFile, []);
      this._history = Array.isArray(h) ? h : [];
    }
    return this._history.slice();
  }
  addHistory(role, text, meta) {
    const list = this.history();
    list.push({ role, text, at: Date.now(), ...(meta ? { meta } : {}) });
    this._history = list.slice(-200);
    this.write(this.historyFile, this._history, false);
  }
  clearHistory() { this._history = []; this.write(this.historyFile, []); }
}
