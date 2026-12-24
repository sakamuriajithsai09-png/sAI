// Pure policy helpers for the JARVIS Windows agent. No I/O, easy to test.
import path from "node:path";

export const APP_ALLOWLIST = {
  notepad: { target: "notepad.exe", label: "Notepad" },
  calculator: { target: "calc.exe", label: "Calculator" },
  paint: { target: "mspaint.exe", label: "Paint" },
  explorer: { target: "explorer.exe", label: "File Explorer" },
  settings: { target: "ms-settings:", label: "Windows Settings" },
  taskmgr: { target: "taskmgr.exe", label: "Task Manager" },
  snippingtool: { target: "snippingtool.exe", label: "Snipping Tool" },
  terminal: { target: "wt.exe", label: "Windows Terminal" },
  edge: { target: "msedge.exe", label: "Microsoft Edge" },
  chrome: { target: "chrome.exe", label: "Google Chrome" },
  vscode: { target: "code.cmd", label: "Visual Studio Code" },
  word: { target: "winword.exe", label: "Microsoft Word" },
  excel: { target: "excel.exe", label: "Microsoft Excel" },
  powerpoint: { target: "powerpnt.exe", label: "Microsoft PowerPoint" },
  spotify: { target: "spotify:", label: "Spotify" },
};

export const FOLDER_NAMES = ["home", "desktop", "documents", "downloads", "pictures", "music", "videos"];

export const READ_EXTENSIONS = new Set([
  ".txt", ".md", ".csv", ".tsv", ".json", ".log", ".ini", ".xml", ".yaml", ".yml",
  ".html", ".htm", ".css", ".js", ".mjs", ".ts", ".tsx", ".jsx", ".py", ".ps1", ".toml", ".sql",
]);

const BLOCKED_HOST = /(^|\.)(localhost|local|internal|test|invalid|example|home\.arpa)$/i;

/** Only public HTTPS addresses without credentials or custom ports. */
export function validateWebsite(value) {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Enter a website address.");
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error("That is not a valid web address."); }
  if (url.protocol !== "https:") throw new Error("Only HTTPS websites are allowed.");
  if (url.username || url.password) throw new Error("Website links with a login are not allowed.");
  if (url.port) throw new Error("Custom ports are not allowed.");
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || BLOCKED_HOST.test(host)) {
    throw new Error("Enter a public website address.");
  }
  return url.href;
}

export function appTarget(id) {
  if (typeof id !== "string") throw new Error("Choose an app name.");
  const key = id.trim().toLowerCase();
  const entry = APP_ALLOWLIST[key];
  if (!entry) throw new Error(`App "${id}" is not in the allowlist. Allowed: ${Object.keys(APP_ALLOWLIST).join(", ")}.`);
  return { id: key, ...entry };
}

export function folderRoot(kind, home) {
  const key = String(kind || "home").trim().toLowerCase();
  if (!FOLDER_NAMES.includes(key)) throw new Error(`Unknown folder "${kind}". Allowed: ${FOLDER_NAMES.join(", ")}.`);
  const map = {
    home, desktop: path.join(home, "Desktop"), documents: path.join(home, "Documents"),
    downloads: path.join(home, "Downloads"), pictures: path.join(home, "Pictures"),
    music: path.join(home, "Music"), videos: path.join(home, "Videos"),
  };
  return map[key];
}

export function readRoots(home) {
  return FOLDER_NAMES.map((k) => path.resolve(folderRoot(k, home)));
}

export function workspaceRoot(home) {
  return path.join(home, "JARVIS Workspace");
}

/** Resolve a target and make sure it stays inside one of the roots. */
export function resolveInside(roots, target) {
  const candidate = path.resolve(target);
  const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const ok = roots.some((root) => {
    const r = norm(path.resolve(root));
    const c = norm(candidate);
    return c === r || c.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
  });
  if (!ok) throw new Error("That path is outside the folders JARVIS is allowed to use.");
  return candidate;
}

export function assertReadableFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!READ_EXTENSIONS.has(ext)) throw new Error(`JARVIS does not read ${ext || "files without an extension"} files.`);
  if (path.basename(filePath).toLowerCase().startsWith(".env")) throw new Error("JARVIS does not read .env files.");
  return filePath;
}

const DANGEROUS = [
  /\bformat(\.com)?\s+[a-z]:/i, /\bdiskpart\b/i, /cipher\s+\/w/i, /\bvssadmin\b/i, /\bbcdedit\b/i,
  /\breg(\.exe)?\s+delete\b/i, /\bshutdown\b[^\n]*\/[srp]/i, /\btakeown\b/i,
  /\bschtasks\s+\/create\b/i, /\bsc\s+delete\b/i, /\b(lsass|mimikatz|sam\.hive)\b/i,
  /invoke-expression/i, /downloadstring/i, /-enc(odedcommand)?\b/i, /\bwmic\b/i, /\bnet\s+user\b/i,
  /\brd\s+\/s\s+\/q\s+[a-z]:\\/i, /\bdel\s+\/[a-z]*[sfq][a-z]*\s+[a-z]:\\/i,
  /remove-item\b[^\n]*-recurse[^\n]*([a-z]:\\|\$env:windir|windows)/i,
  /remove-item\b[^\n]*(\$home|\$env:userprofile|~\\)/i,
  /(?:shutil\.rmtree|os\.(?:remove|unlink|rmdir|removedirs))\s*\(\s*[rRbBfFuU]?["'`](?:[a-z]:[\\/]?|[\\/]|[a-z]:[\\/](?:windows|users|program)|\$home|~)[\\/"'`]/i,
  /(?:os\.system|os\.popen|subprocess\.[a-z]+)\s*\([^\n]*(?:format\s+[a-z]:|diskpart|shutdown\s+\/[sr]|rm\s+-rf\s+\/[\s"'])/i,
];

/** Blocks clearly destructive Python 3 code. Approval is still required for the rest. */
export function checkPythonCode(command) {
  if (typeof command !== "string" || !command.trim()) throw new Error("The script is empty.");
  if (command.length > 4000) throw new Error("The script is too long.");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(command)) throw new Error("The script has control characters.");
  for (const rule of DANGEROUS) {
    if (rule.test(command)) throw new Error("That command is blocked because it can change or delete system data.");
  }
  return command.trim();
}

// Common command words in Indian languages and their Latin forms, for local command mode.
// Gemini mode understands any language without these lists.
const MULTI = {
  open: ["open", "launch", "start", "खोलो", "खोलें", "खोल", "खोल दो", "चालू करो", "शुरू करो", "ओपन", "ఓపెన్", "తెరవు", "తెరవండి", "తెరిచి", "ప్రారంభించు", "திற", "திறக்க", "திறந்து", "ஓபன்", "ಓಪನ್", "ತೆರೆ", "ഓപ്പൺ", "തുറക്കുക", "ওপেন", "খুলে দাও", "ખોલો", "ਖੋਲ੍ਹ", "کھولو", "اوپن"],
  show: ["show", "दिखाओ", "दिखाएं", "చూపించు", "காட்டு", "ತೋರಿಸು", "കാണിക്കുക", "দেখাও", "બતાવો", "دکھاؤ"],
  apps: {
    notepad: ["नोटपैड", "నోట్‌ప్యాడ్", "నోట్ప్యాడ్", "நோட்பேட்", "ನೋಟ್‌ಪ್ಯಾಡ್", "നോട്ട്പാഡ്", "নোটপ্যাড", "નોટપેડ", "نوٹ پیڈ"],
    calculator: ["कैलकुलेटर", "కాలిక్యులేటర్", "கால்குலேட்டர்", "ಕ್ಯಾಲ್ಕುಲೇಟರ್", "കാൽക്കുലേറ്റർ", "ক্যালকুলেটর", "કેલ્ક્યુલેટર", "کیلکولیٹر"],
    paint: ["पेंट", "పెయింట్", "பெயிண்ட்", "ಪೇಂಟ್", "പെയിന്റ്", "পেইন্ট", "પેઇન્ટ"],
    explorer: ["फाइल एक्सप्लोरर", "फ़ाइल एक्सप्लोरर", "ఫైల్ ఎక్స్‌ప్లోరర్", "பைல் எக்ஸ்ப்ளோரர்", "ಫೈಲ್ ಎಕ್ಸ್‌ಪ್ಲೋರರ್"],
    settings: ["सेटिंग्स", "सेटिंग", "సెట్టింగ్స్", "సెట్టింగ్", "செட்டிங்ஸ்", "அமைப்புகள்", "ಸೆಟ್ಟಿಂಗ್ಸ್", "സെറ്റിംഗ്സ്", "সেটিংস", "સેટિંગ્સ", "سیٹنگز"],
    taskmgr: ["टास्क मैनेजर", "టాస్క్ మేనేజర్", "டாஸ்க் மேனேஜர்", "ಟಾಸ್ಕ್ ಮ್ಯಾನೇಜರ್"],
    snippingtool: ["स्निपिंग टूल", "స్నిప్పింగ్ టూల్", "ஸ்னிப்பிங் டூல்"],
    terminal: ["टर्मिनल", "టెర్మినల్", "டெர்மினல்", "ಟರ್ಮినಲ್", "ടെർമിനൽ", "টার্মিনাল"],
    edge: ["एज", "ఎడ్జ్", "எட்ஜ்", "ಎಡ್ಜ್"],
    chrome: ["क्रोम", "క్రోమ్", "க்ரோம்", "ಕ್ರೋಮ್"],
    vscode: ["वीएस कोड", "వీఎస్ కోడ్", "விஎஸ் கோட்", "vs code"],
    word: ["वर्ड", "వర్డ్", "வேர்ட்", "ವರ್ಡ್", "വേഡ്"],
    excel: ["एक्सेल", "ఎక్సెల్", "எக்செல்", "ಎಕ್ಸೆಲ್", "എക്സൽ"],
    powerpoint: ["पावरपॉइंट", "పవర్‌పాయింట్", "பவர்பாய்ண்ட்"],
    spotify: ["स्पॉटिफाई", "స్పాటిఫై", "ஸ்பாட்டிஃபை", "ಸ್ಪಾಟಿಫೈ"],
  },
  folders: {
    home: ["होम", "హోమ్", "ஹோம்", "ಮನೆ", "ഹോം", "হোম", "હોમ", "ہوم"],
    desktop: ["डेस्कटॉप", "డెస్క్‌టాప్", "டெஸ்க்டாப்", "ಡೆಸ್ಕ್‌ಟಾಪ್", "ডেস্কটপ", "ડેસ્કટોપ", "ڈیسک ٹاپ"],
    documents: ["दस्तावेज़", "दस्तावेज", "डॉक्यूमेंट", "डॉक्यूमेंट्स", "డాక్యుమెంట్స్", "పత్రాలు", "ஆவணங்கள்", "ஆவணம்", "ಡಾಕ್ಯುಮೆಂಟ್ಸ್", "ഡോക്യുമെന്റുകൾ", "নথি", "নথিপত্র", "દસ્તાવેજો"],
    downloads: ["डाउनलोड", "डाउनलोड्स", "డౌన్‌లోడ్స్", "డౌన్‌లోడ్", "பதிவிறக்கம்", "பதிவிறக்கங்கள்", "டவுன்லோட்", "ಡೌನ್‌ಲೋಡ್ಸ್", "ഡൗൺലോഡ്", "ডাউনলোড", "ડાઉનલોડ", "ڈاؤن لوڈ"],
    pictures: ["तस्वीरें", "तस्वीर", "फोटो", "फ़ोटो", "ఫోటోలు", "చిత్రాలు", "படங்கள்", "படம்", "ಚಿತ್ರಗಳು", "ചിത്രങ്ങൾ", "ছবি", "ફોટા", "تصاویر"],
    music: ["संगीत", "म्यूजिक", "సంగీతం", "మ్యూజిక్", "இசை", "ಸಂಗೀತ", "സംഗീതം", "গান", "સંગીત", "موسیقی"],
    videos: ["वीडियो", "వీడియోలు", "వీడియో", "வீடியோக்கள்", "வீடியோ", "ವಿಡಿಯೋ", "വീഡിയോ", "ভিডিও", "વિડિયો", "ویڈیوز"],
  },
  time: ["what time", "time now", "कितने बजे", "समय", "टाइम", "वेळ", "किती वाजले", "సమయం", "టైమ్", "ఎంత సమయం", "நேரம்", "டைம்", "மணி", "ಸಮಯ", "ಗಂಟೆ", "സമയം", "সময়", "কয়টা বাজে", "સમય", "وقت"],
  status: ["system status", "status", "battery", "cpu", "memory", "ram", "disk space", "सिस्टम स्टेटस", "स्टेटस", "स्थिति", "बैटरी", "సిస్టమ్ స్టేటస్", "స్టేటస్", "స్థితి", "బ్యాటరీ", "சிஸ்டம் ஸ்டேட்டஸ்", "நிலை", "பேட்டரி", "ಸ್ಥಿತಿ", "ಬ್ಯಾಟರಿ", "സ്റ്റാറ്റസ്", "ബാറ്ററി", "স্ট্যাটাস", "ব্যাটারি", "સ્થિતિ", "બેટરી", "اسٹیٹس", "بیٹری"],
  lock: ["lock", "लॉक", "ताला", "లాక్", "తాళం", "பூட்டு", "லாக்", "ಲಾಕ್", "ലോക്ക്", "লক", "લોક", "لاک"],
  volume: ["volume", "sound", "आवाज़", "आवाज", "वॉल्यूम", "ध्वनि", "వాల్యూమ్", "సౌండ్", "శబ్దం", "ஒலி", "வால்யூம்", "சத்தம்", "ಧ್ವನಿ", "വോളിയം", "ശബ്ദം", "ভলিউম", "শব্দ", "અવાજ", "વોલ્યુમ", "آواز", "والیوم"],
  volUp: ["up", "louder", "turn up", "तेज़", "बढ़ाओ", "ज़्यादा", "పెంచు", "పెంచండి", "జోరుగా", "கூட்டு", "அதிகரி", "ಹೆಚ್ಚಿಸು", "കൂട്ടുക", "বাড়াও", "વધારો", "بڑھاؤ"],
  volDown: ["down", "quieter", "turn down", "कम", "घटाओ", "धीमा", "తగ్గించు", "తగ్గించండి", "குறை", "குறைக்க", "ಕಡಿಮೆ", "കുറയ്ക്കുക", "কমাও", "ઘટાડો", "کم"],
  mute: ["mute", "म्यूट", "आवाज़ बंद", "మ్యూట్", "సైలెంట్", "ம்யூட்", "ஒலியை நிறுத்து", "ಮ್ಯೂಟ್", "മ്യൂട്ട്", "মিউট", "મ્યુટ", "میوٹ"],
  media: ["play", "pause", "resume", "गाना", "संगीत चलाओ", "म्यूजिक चलाओ", "प्ले", "పాట", "ప్లే", "మ్యూజిక్", "பாடல்", "இசை", "ப்ளே", "ಹಾಡು", "പാട്ട്", "গান", "ગીત", "گانا"],
  screenshot: ["screenshot", "screen shot", "स्क्रीनशॉट", "स्क्रीन शॉट", "స్క్రీన్‌షాట్", "స్క్రీన్ షాట్", "ஸ்கிரீன்ஷாட்", "ஸ்கிரீன் ஷாட்", "ಸ್ಕ್ರೀನ್‌ಶಾಟ್", "സ്ക്രീൻഷോട്ട്", "স্ক্রিনশট", "સ્ક્રીનશોટ", "اسکرین شاٹ"],
  remember: ["याद रखो", "याद रखना", "याद रखें", "గుర్తుంచుకో", "గుర్తుంచుకోండి", "గుర్తు పెట్టుకో", "நினைவில் வை", "நினைவில் வைத்துக்கொள்", "ஞாபகம் வை", "ನೆನಪಿಡು", "ഓർത്തുവയ്ക്കുക", "মনে রাখো", "યાદ રાખો", "یاد رکھو"],
};

const ASCII_WORD = /^[\x00-\x7F]+$/;

/** Lowercase and drop zero-width joiners so Telugu, Hindi and other scripts match reliably. */
function normText(value) {
  return String(value || "").toLowerCase().replace(/[\u200c\u200d]/g, "");
}

/** True when any word or phrase appears in the text (whole word for Latin text, substring for other scripts). */
function mentions(text, words) {
  const lower = normText(text);
  for (const raw of words) {
    const w = normText(raw);
    if (ASCII_WORD.test(w)) {
      const re = new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i");
      if (re.test(lower)) return true;
    } else if (lower.includes(w)) {
      return true;
    }
  }
  return false;
}

/** Find the earliest mention. Returns index and word, or null. */
function findWord(text, words) {
  const lower = normText(text);
  let best = null;
  for (const raw of words) {
    const w = normText(raw);
    const i = lower.indexOf(w);
    if (i < 0) continue;
    if (ASCII_WORD.test(w) && /[a-z0-9]/i.test(w.charAt(0))) {
      const before = i > 0 ? lower.charAt(i - 1) : " ";
      const after = lower.charAt(i + w.length) || " ";
      if (/[a-z0-9]/.test(before) || /[a-z0-9]/.test(after)) continue;
    }
    if (!best || i < best.index) best = { index: i, word: w };
  }
  return best;
}

/** Simple local command parser used when no Gemini key is set. Not an AI model. */
export function offlineIntent(text, home) {
  const t = String(text || "").trim();
  if (!t) return null;
  const lower = t.toLowerCase();

  const url = t.match(/https:\/\/[^\s"']+/);
  if (url && (mentions(lower, ["open", "visit", "go to", "launch"]) || mentions(t, MULTI.open))) 
    return { tool: "open_website", args: { url: url[0] } };

  const openVerb = mentions(t, MULTI.open);

  // Open an allowlisted app. App names work in English and in Indian languages.
  if (openVerb) {
    for (const [key, aliases] of Object.entries(MULTI.apps)) {
      if (mentions(t, [key, ...aliases])) return { tool: "open_app", args: { app: key } };
    }
    const appMatch = lower.match(/\b(?:open|launch|start)\s+(?:the\s+)?([a-z ]+?)(?:\s+(?:app|please))?$/);
    if (appMatch) {
      const words = appMatch[1].trim().split(/\s+/);
      for (let i = words.length - 1; i >= 0; i--) {
        const candidate = words.slice(i).join(" ");
        const joined = candidate.replace(/\s+/g, "");
        if (APP_ALLOWLIST[candidate]) return { tool: "open_app", args: { app: candidate } };
        if (APP_ALLOWLIST[joined]) return { tool: "open_app", args: { app: joined } };
      }
    }
  }

  // Open a known folder. Folder names work in English and in Indian languages.
  if (openVerb || mentions(t, MULTI.show)) {
    for (const [folder, aliases] of Object.entries(MULTI.folders)) {
      if (mentions(t, [folder, ...aliases])) return { tool: "open_folder", args: { folder } };
    }
    const folderMatch = lower.match(/\b(?:open|show)\s+(?:my\s+|the\s+)?(home|desktop|documents|downloads|pictures|music|videos)(?:\s+folder)?\b/);
    if (folderMatch) return { tool: "open_folder", args: { folder: folderMatch[1] } };
  }

  if (/\b(what(?:'s| is)? the )?time\b|\bwhat time is it\b/.test(lower) || mentions(t, MULTI.time)) return { tool: "get_current_time", args: {} };
  if (/\b(system|pc|laptop|computer)\s+(status|health|info)|battery|cpu|memory|ram|disk space|how is (my|the) (pc|computer|system)\b/.test(lower) || mentions(t, MULTI.status)) {
    return { tool: "get_system_status", args: {} };
  }
  if (/\b(lock|secure)\b.*\b(pc|computer|workstation|screen|windows)\b|\block (it|the pc|the computer)\b/.test(lower) || mentions(t, MULTI.lock)) {
    return { tool: "lock_workstation", args: {} };
  }
  if (/\bmute\b/.test(lower) || mentions(t, MULTI.mute)) return { tool: "change_volume", args: { action: "mute" } };
  if (/\b(volume|sound)\b.*\bup\b|\bturn (it )?up\b|\blouder\b/.test(lower) || (mentions(t, MULTI.volume) && mentions(t, MULTI.volUp))) return { tool: "change_volume", args: { action: "up" } };
  if (/\b(volume|sound)\b.*\bdown\b|\bturn (it )?down\b|\bquieter\b/.test(lower) || (mentions(t, MULTI.volume) && mentions(t, MULTI.volDown))) return { tool: "change_volume", args: { action: "down" } };
  if ((/\b(play|pause|resume)\b.*\b(music|media|song|video)?\b/.test(lower) && /\b(play|pause|music|media)\b/.test(lower)) || mentions(t, MULTI.media)) {
    return { tool: "media_control", args: { action: "play_pause" } };
  }
  if (/\b(take|capture|grab|save)\b[^\n]*\b(screenshot|screen shot|screen)\b/i.test(lower) || mentions(t, MULTI.screenshot)) return { tool: "take_screenshot", args: {} };
  if (/\bwhat(?:'s| is) (?:on|in) (?:my |the )?(?:screen|desktop)\b|\b(?:look at|check|see|read) (?:my |the )?(?:screen|desktop)\b/.test(lower)) return { tool: "look_at_screen", args: {} };

  // Virtual cursor: simple English commands run locally, without Gemini.
  const dragMouse = lower.match(/\b(?:drag|move)\s+(?:the\s+)?(?:mouse|cursor|pointer)?\s*from\s+(-?\d{1,5})\s*[, ]\s*(-?\d{1,5})\s+to\s+(-?\d{1,5})\s*[, ]\s*(-?\d{1,5})\b/);
  if (dragMouse) return { tool: "virtual_cursor", args: { steps: [{ op: "drag", fromX: Number(dragMouse[1]), fromY: Number(dragMouse[2]), toX: Number(dragMouse[3]), toY: Number(dragMouse[4]) }] } };
  const moveMouse = lower.match(/\b(?:move|put|bring)\s+(?:the\s+|my\s+)?(?:mouse|cursor|pointer)(?:\s+to)?\s+(-?\d{1,5})\s*[, ]\s*(-?\d{1,5})\b/);
  if (moveMouse) return { tool: "virtual_cursor", args: { steps: [{ op: "move", x: Number(moveMouse[1]), y: Number(moveMouse[2]) }] } };
  const dblClick = lower.match(/\bdouble[\s-]?click(?:\s+(?:at|on))?\s+(-?\d{1,5})\s*[, ]\s*(-?\d{1,5})\b/);
  if (dblClick) return { tool: "virtual_cursor", args: { steps: [{ op: "double_click", x: Number(dblClick[1]), y: Number(dblClick[2]) }] } };
  const rightClick = lower.match(/\bright[\s-]?click(?:\s+(?:at|on))?\s+(-?\d{1,5})\s*[, ]\s*(-?\d{1,5})\b/);
  if (rightClick) return { tool: "virtual_cursor", args: { steps: [{ op: "right_click", x: Number(rightClick[1]), y: Number(rightClick[2]) }] } };
  const clickAt = lower.match(/\bclick(?:\s+(?:at|on))?\s+(-?\d{1,5})\s*[, ]\s*(-?\d{1,5})\b/);
  if (clickAt) return { tool: "virtual_cursor", args: { steps: [{ op: "click", x: Number(clickAt[1]), y: Number(clickAt[2]) }] } };
  const clickNamed = t.match(/^\s*click\s+(?:on\s+)?(?:the\s+)?(?:(button|link|tab|menu item|checkbox)\s+)?(.+?)(?:\s+(button|link|tab|menu item|checkbox))?\s*$/i);
  if (clickNamed && !/^-?\d/.test(clickNamed[2].trim())) {
    const kinds = { button: "button", link: "link", tab: "tab", "menu item": "menuitem", checkbox: "checkbox" };
    const kind = (clickNamed[1] || clickNamed[3] || "button").toLowerCase();
    return { tool: "virtual_cursor", args: { steps: [{ op: "click_text", text: clickNamed[2].trim(), controlType: kinds[kind] || "button" }] } };
  }
  const waitFor = t.match(/^\s*wait\s+for\s+(?:the\s+)?(?:(button|link|tab|menu item|text field|text box|edit|checkbox|control|window)\s+)?(.+?)(?:\s+to\s+(?:appear|show|open|close|disappear))?\s*$/i);
  if (waitFor && !/^\d/.test(waitFor[2].trim()) && !/\b(seconds?|secs?|minutes?)\b/i.test(waitFor[2])) {
    const kinds = { button: "button", link: "link", tab: "tab", "menu item": "menuitem", "text field": "edit", "text box": "edit", edit: "edit", checkbox: "checkbox", control: "", window: "" };
    const kind = waitFor[1] ? waitFor[1].toLowerCase() : "control";
    const name = waitFor[2].replace(/^["']|["']$/g, "").trim();
    const gone = /\b(close|closes|closed|disappear|disappears|gone)\b/i.test(t);
    if (kind === "window") return { tool: "virtual_cursor", args: { steps: [{ op: "wait_for", window: name, timeout: 10000, ...(gone ? { gone: true } : {}) }] } };
    return { tool: "virtual_cursor", args: { steps: [{ op: "wait_for", text: name, controlType: kinds[kind] ?? "button", timeout: 10000, ...(gone ? { gone: true } : {}) }] } };
  }
  const findUi = t.match(/^\s*find\s+(?:the\s+)?(button|link|tab|menu item|text field|text box|edit|checkbox|control)\s+(.+?)\s*$/i);
  if (findUi) {
    const kinds = { button: "button", link: "link", tab: "tab", "menu item": "menuitem", "text field": "edit", "text box": "edit", edit: "edit", checkbox: "checkbox", control: "" };
    return { tool: "find_ui", args: { query: findUi[2].replace(/^["']|["']$/g, "").trim(), controlType: kinds[findUi[1].toLowerCase()] || "" } };
  }
  const scrollAt = lower.match(/\bscroll\s+(up|down)(?:\s+(\d{1,3}))?\b/);
  if (scrollAt) { const n = Number(scrollAt[2] || 3); return { tool: "virtual_cursor", args: { steps: [{ op: "scroll", amount: scrollAt[1] === "up" ? n : -n }] } }; }
  const pressCmd = lower.match(/^\s*(?:press|hit)\s+(?:the\s+)?(?:key\s+)?([a-z0-9]+(?:\+[a-z0-9]+)*)\s*(?:key)?\s*$/);
  if (pressCmd) return { tool: "virtual_cursor", args: { steps: [{ op: "key", keys: pressCmd[1] }] } };
  const typeCmd = t.match(/^\s*type\s+(?:this\s+)?(?:text\s+)?["']?([\s\S]+?)["']?\s*$/i);
  if (typeCmd && typeCmd[1].trim()) return { tool: "virtual_cursor", args: { steps: [{ op: "type", text: typeCmd[1].replace(/^["']|["']$/g, "") }] } };
  const writeFile = t.match(/^\s*(?:create|write|make|save)\s+(?:a\s+)?(?:text\s+)?file\s+(?:named\s+|called\s+)?["']?([^"':]+?)["']?(?:\s+(?:with(?:\s+(?:the\s+)?(?:content|text))?|containing|saying)\s+([\s\S]+))?$/i);
  if (writeFile) return { tool: "write_text_file", args: { path: writeFile[1].trim(), content: (writeFile[2] ?? "").trim() } };
  const script = t.match(/^\s*(?:run|execute)\s+(?:this\s+)?(?:python(?:\s*3)?|py)\s*(?:code|script|command)?\s*:?\s*([\s\S]+)$/i);
  if (script) return { tool: "run_python", args: { code: script[1].trim() } };
  const remember = t.match(/^\s*(?:jarvis[,\s]+)?remember(?:\s+that)?\s+(.+)$/i);
  if (remember) return { tool: "remember", args: { fact: remember[1].trim().replace(/\.$/, ""), category: "Fact" } };
  const remWord = findWord(t, MULTI.remember);
  if (remWord) {
    const fact = t.slice(remWord.index + remWord.word.length).replace(/^[\s:,-]+/, "").replace(/^(कि|ಎಂದು|అని|என்று)\s*/, "").trim().replace(/\.$/, "");
    if (fact) return { tool: "remember", args: { fact, category: "Fact" } };
  }
  const search = lower.match(/\bfind\s+(?:files?\s+)?(?:named\s+|called\s+)?(.+?)(?:\s+in\s+(home|desktop|documents|downloads|pictures|music|videos))?$/);
  if (search && /\b(find|search)\b/.test(lower)) return { tool: "search_files", args: { query: search[1].trim(), folder: search[2] || "documents" } };
  const list = lower.match(/\b(?:list|show)\s+(?:the\s+)?files(?:\s+in\s+(?:my\s+)?(home|desktop|documents|downloads|pictures|music|videos))?/);
  if (list) return { tool: "list_folder", args: { folder: list[1] || "documents" } };
  return null;
}
