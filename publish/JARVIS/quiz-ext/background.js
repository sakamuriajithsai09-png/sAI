const sleep = ms => new Promise(r => setTimeout(r, ms));

let originTab = null;
const report = text => { if (originTab != null) chrome.tabs.sendMessage(originTab, { type: 'STATUS', text }).catch(() => {}); };

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'GPT_STATUS') { report(msg.text); return; }
  if (msg.type === 'ASK_GPT') {
    originTab = sender.tab ? sender.tab.id : null;
    askGpt(msg.prompt, msg.expected).then(sendResponse).catch(e => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
});

async function getSettings() {
  try { return await chrome.storage.local.get({ visibleGpt: true, fsRestore: true }); }
  catch (e) { return { visibleGpt: true, fsRestore: true }; }
}

// ---------------- fullscreen helpers ----------------
async function pageFullscreen(tabId) {
  try { const r = await chrome.tabs.sendMessage(tabId, { type: 'FS_CHECK' }); return !!(r && r.fs); }
  catch (e) { return false; }
}
// a real "user gesture" is needed for requestFullscreen(); the debugger protocol can provide it
async function fsViaDebugger(tabId) {
  const target = { tabId };
  try { await chrome.debugger.attach(target, '1.3'); } catch (e) { return false; }
  try {
    await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
      expression: 'document.documentElement.requestFullscreen().then(()=>true).catch(e=>String(e))',
      awaitPromise: true, userGesture: true, returnByValue: true
    });
  } catch (e) {}
  try { await chrome.debugger.detach(target); } catch (e) {}
  await sleep(500);
  return pageFullscreen(tabId);
}
async function enterFullscreen(tabId, windowId) {
  if (await pageFullscreen(tabId)) return 'already';
  try { const w = await chrome.windows.get(windowId); if (w && w.state === 'fullscreen') return 'window-already'; } catch (e) {}
  try { const r = await chrome.tabs.sendMessage(tabId, { type: 'FS_ENTER' }); if (r && r.fs) return 'page'; } catch (e) {}
  if (await fsViaDebugger(tabId)) return 'debugger';
  try { await chrome.windows.update(windowId, { state: 'fullscreen' }); return 'window'; } catch (e) {}
  return 'failed';
}
async function backToOrigin(tabId, windowId) {
  try { await chrome.tabs.update(tabId, { active: true }); } catch (e) {}
  try { if (windowId != null) await chrome.windows.update(windowId, { focused: true }); } catch (e) {}
  await sleep(500);
}

// ---------------- ask ChatGPT ----------------
async function askGpt(prompt, expected) {
  const ka = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 15000);   // keep service worker alive
  const st = await getSettings();
  let windowId = null;
  try { if (originTab != null) windowId = (await chrome.tabs.get(originTab)).windowId; } catch (e) {}
  let lastErr = 'unknown';
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      let tab = null, success = false, result = null;
      try {
        report('ChatGPT tab open chestundi (try ' + attempt + ')...');
        const opts = { url: 'https://chatgpt.com/', active: !!st.visibleGpt };
        if (windowId != null) opts.windowId = windowId;
        tab = await chrome.tabs.create(opts);
        let ready = false;
        for (let i = 0; i < 80 && !ready; i++) {                    // up to ~40s for the page to load
          try { const r = await chrome.tabs.sendMessage(tab.id, { type: 'PING' }); ready = !!(r && r.ok); }
          catch (e) { await sleep(500); }
        }
        if (!ready) throw new Error('ChatGPT tab load avaledu (internet/login check cheyyandi)');
        const r = await chrome.tabs.sendMessage(tab.id, { type: 'ASK', prompt, expected });
        if (r && r.ok) { success = true; result = r; }
        else lastErr = (r && r.error) || 'empty response';
      } catch (e) {
        lastErr = String((e && e.message) || e);
      }
      if (tab) {
        if (success && st.visibleGpt && originTab != null) {
          report('Answer vachindi, RateEd ki tirigi vastundi...');
          await backToOrigin(originTab, windowId);               // switch back first, then close ChatGPT
        }
        if (!success && attempt === 3) chrome.tabs.update(tab.id, { active: true }).catch(() => {});   // leave it open for the user to see
        else await chrome.tabs.remove(tab.id).catch(() => {});
      }
      if (success) {
        if (st.visibleGpt && st.fsRestore && originTab != null) {
          const how = await enterFullscreen(originTab, windowId);
          report('Fullscreen: ' + how);
          await sleep(400);
        }
        return result;
      }
    }
    return { ok: false, error: lastErr };
  } finally {
    clearInterval(ka);
  }
}
