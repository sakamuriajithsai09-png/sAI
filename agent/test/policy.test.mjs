import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { validateWebsite, appTarget, resolveInside, checkPythonCode, offlineIntent, workspaceRoot } from "../policy.mjs";

test("website validation allows public HTTPS only", () => {
  assert.equal(validateWebsite("https://www.wikipedia.org"), "https://www.wikipedia.org/");
  for (const bad of ["http://example.com", "javascript:alert(1)", "file:///C:/Windows", "https://user:pass@wikipedia.org", "https://localhost", "https://127.0.0.1", "https://example.local", "https://wikipedia.org:444", "https://[::1]"]) {
    assert.throws(() => validateWebsite(bad), undefined, bad);
  }
});

test("app allowlist accepts known apps and rejects others", () => {
  assert.equal(appTarget("notepad").target, "notepad.exe");
  assert.equal(appTarget(" Calculator ").id, "calculator");
  for (const bad of ["cmd", "powershell", "explorer.exe & calc", "../evil.exe", ""]) {
    assert.throws(() => appTarget(bad), undefined, bad);
  }
});

test("paths stay inside allowed roots", () => {
  const home = "C:\\Users\\test";
  const ws = workspaceRoot(home);
  assert.equal(resolveInside([ws], path.join(ws, "notes", "a.txt")), path.join(ws, "notes", "a.txt"));
  assert.throws(() => resolveInside([ws], path.join(home, "Desktop", "x.txt")));
  assert.throws(() => resolveInside([ws], path.join(ws, "..", "..", "Windows", "system.ini")));
});

test("destructive Python 3 code is blocked", () => {
  for (const bad of ["os.system('format C:')", "os.system('diskpart')", "import shutil; shutil.rmtree('C:\\\\')", "shutil.rmtree('C:/')", "os.system('shutdown /s /t 0')", "subprocess.run('format C:')", "reg delete HKLM\\Software\\X", "powershell -EncodedCommand AAA"]) {
    assert.throws(() => checkPythonCode(bad), undefined, bad);
  }
  assert.equal(checkPythonCode("print('jarvis-ok')"), "print('jarvis-ok')");
  assert.equal(checkPythonCode("import os; print(os.getcwd())"), "import os; print(os.getcwd())");
});

test("offline parser maps plain commands to tools", () => {
  assert.deepEqual(offlineIntent("open notepad", "C:\\Users\\test"), { tool: "open_app", args: { app: "notepad" } });
  assert.deepEqual(offlineIntent("Open the calculator please", "C:\\Users\\test"), { tool: "open_app", args: { app: "calculator" } });
  assert.deepEqual(offlineIntent("open https://www.wikipedia.org", "C:\\Users\\test"), { tool: "open_website", args: { url: "https://www.wikipedia.org" } });
  assert.equal(offlineIntent("what time is it", "C:\\Users\\test").tool, "get_current_time");
  assert.equal(offlineIntent("check system status", "C:\\Users\\test").tool, "get_system_status");
  assert.equal(offlineIntent("open my downloads folder", "C:\\Users\\test").tool, "open_folder");
  assert.equal(offlineIntent("remember that I like tea", "C:\\Users\\test").tool, "remember");
  assert.equal(offlineIntent("lock the pc", "C:\\Users\\test").tool, "lock_workstation");
  assert.deepEqual(offlineIntent("run python: print('hi')", "C:\\Users\\test"), { tool: "run_python", args: { code: "print('hi')" } });
  assert.equal(offlineIntent("tell me a joke", "C:\\Users\\test"), null);
});

test("offline parser maps wait for commands", () => {
  const home = "C:\\Users\\test";
  assert.deepEqual(offlineIntent("wait for button Save", home), { tool: "virtual_cursor", args: { steps: [{ op: "wait_for", text: "Save", controlType: "button", timeout: 10000 }] } });
  assert.deepEqual(offlineIntent("wait for window Notepad", home), { tool: "virtual_cursor", args: { steps: [{ op: "wait_for", window: "Notepad", timeout: 10000 }] } });
  assert.deepEqual(offlineIntent("wait for the dialog to close", home), { tool: "virtual_cursor", args: { steps: [{ op: "wait_for", text: "dialog", controlType: "", timeout: 10000, gone: true }] } });
  assert.equal(offlineIntent("wait for 5 seconds", home), null);
});

test("offline parser understands Hindi, Telugu and Tamil commands", () => {
  const home = "C:\\Users\\test";
  assert.deepEqual(offlineIntent("नोटपैड खोलो", home), { tool: "open_app", args: { app: "notepad" } });
  assert.deepEqual(offlineIntent("कैलकुलेटर खोलें", home), { tool: "open_app", args: { app: "calculator" } });
  assert.deepEqual(offlineIntent("डाउनलोड फोल्डर खोलो", home), { tool: "open_folder", args: { folder: "downloads" } });
  assert.deepEqual(offlineIntent("నోట్‌ప్యాడ్ తెరవండి", home), { tool: "open_app", args: { app: "notepad" } });
  assert.deepEqual(offlineIntent("నా డౌన్‌లోడ్స్ ఫోల్డర్ తెరవండి", home), { tool: "open_folder", args: { folder: "downloads" } });
  assert.deepEqual(offlineIntent("நோட்பேட் திற", home), { tool: "open_app", args: { app: "notepad" } });
  assert.deepEqual(offlineIntent("ஆவணங்கள் காட்டு", home), { tool: "open_folder", args: { folder: "documents" } });
  assert.equal(offlineIntent("कितने बजे हैं", home).tool, "get_current_time");
  assert.equal(offlineIntent("ఇప్పుడు సమయం ఎంత", home).tool, "get_current_time");
  assert.equal(offlineIntent("என்ன நேரம்", home).tool, "get_current_time");
  assert.equal(offlineIntent("सिस्टम स्टेटस बताओ", home).tool, "get_system_status");
  assert.equal(offlineIntent("బ్యాటరీ ఎంత ఉంది", home).tool, "get_system_status");
  assert.equal(offlineIntent("பேட்டரி நிலை", home).tool, "get_system_status");
  assert.equal(offlineIntent("कंप्यूटर लॉक करो", home).tool, "lock_workstation");
  assert.equal(offlineIntent("కంప్యూటర్ లాక్ చేయి", home).tool, "lock_workstation");
  assert.equal(offlineIntent("கணினியை பூட்டு", home).tool, "lock_workstation");
  assert.deepEqual(offlineIntent("आवाज़ बढ़ाओ", home), { tool: "change_volume", args: { action: "up" } });
  assert.deepEqual(offlineIntent("వాల్యూమ్ తగ్గించు", home), { tool: "change_volume", args: { action: "down" } });
  assert.deepEqual(offlineIntent("ஒலியை ம்யூட் செய்", home), { tool: "change_volume", args: { action: "mute" } });
  assert.equal(offlineIntent("स्क्रीनशॉट लो", home).tool, "take_screenshot");
  assert.equal(offlineIntent("స్క్రీన్‌షాట్ తీసుకో", home).tool, "take_screenshot");
  assert.equal(offlineIntent("ஸ்கிரீன்ஷாட் எடு", home).tool, "take_screenshot");
  assert.equal(offlineIntent("పాట ప్లే చేయి", home).tool, "media_control");
  assert.deepEqual(offlineIntent("याद रखो कि मुझे चाय पसंद है", home), { tool: "remember", args: { fact: "मुझे चाय पसंद है", category: "Fact" } });
  assert.deepEqual(offlineIntent("గుర్తుంచుకో నాకు టీ ఇష్టం", home), { tool: "remember", args: { fact: "నాకు టీ ఇష్టం", category: "Fact" } });
  assert.deepEqual(offlineIntent("நினைவில் வை எனக்கு தேநீர் பிடிக்கும்", home), { tool: "remember", args: { fact: "எனக்கு தேநீர் பிடிக்கும்", category: "Fact" } });
});
