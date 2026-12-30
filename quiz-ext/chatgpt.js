(() => {
  if (window.__qa_gpt) return; window.__qa_gpt = true;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function waitFor(fn, timeout, what) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { const v = fn(); if (v) return v; await sleep(100); }
    throw new Error('Timeout: ' + what);
  }
  async function tryWait(fn, timeout) { try { return await waitFor(fn, timeout, ''); } catch (e) { return null; } }

  const ASSIST = '[data-message-author-role="assistant"]';
  const USER = '[data-message-author-role="user"]';
  const STOP = '[data-testid="stop-button"], button[aria-label*="Stop" i]';
  const BOX = ['#prompt-textarea', 'div.ProseMirror[contenteditable="true"]', 'textarea[placeholder]', '[contenteditable="true"]'];
  const SEND = ['[data-testid="send-button"]', 'button[aria-label*="Send" i]'];

  const findBox = () => { for (const s of BOX) { const e = document.querySelector(s); if (e) return e; } return null; };
  const findSend = () => {
    for (const s of SEND) {
      const e = document.querySelector(s);
      if (e && !e.disabled && e.getAttribute('aria-disabled') !== 'true') return e;
    }
    return null;
  };
  const boxText = b => ((b.tagName === 'TEXTAREA' ? b.value : b.innerText) || '').trim();

  function fillBox(box, text) {
    box.focus();
    if (box.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    try {
      document.execCommand('selectAll'); document.execCommand('delete');
      const dt = new DataTransfer(); dt.setData('text/plain', text);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch (e) {}
    if (boxText(box).length > 10) return;
    try { box.focus(); document.execCommand('selectAll'); document.execCommand('insertText', false, text); } catch (e) {}
    if (boxText(box).length > 10) return;
    box.innerHTML = '';
    text.split('\n').forEach(line => { const p = document.createElement('p'); p.textContent = line; box.appendChild(p); });
    box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }

  function pressEnter(box) {
    box.focus();
    ['keydown', 'keypress', 'keyup'].forEach(t =>
      box.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })));
  }

  const status = text => { try { chrome.runtime.sendMessage({ type: 'GPT_STATUS', text }); } catch (e) {} };

  // find the last JSON object {"1":"X",...} anywhere in the page text with >= expected valid letters
  function findAnswerJson(expected) {
    const text = document.body.innerText || '';
    const matches = text.match(/\{[^{}]*\}/g) || [];
    for (let i = matches.length - 1; i >= 0; i--) {
      try {
        const o = JSON.parse(matches[i]);
        const keys = Object.keys(o);
        if (keys.length >= (expected || 1) &&
            keys.every(k => /^[A-F]$/i.test(String(o[k]).trim()))) return matches[i];
      } catch (e) {}
    }
    return null;
  }

  async function ask(prompt, expected) {
    status('ChatGPT tab open ayindi, textbox vetukutundi...');
    const box = await waitFor(findBox, 40000, 'ChatGPT textbox dorakaledu (login/captcha check cheyyandi)');
    await sleep(400);
    const beforeA = document.querySelectorAll(ASSIST).length;
    const beforeU = document.querySelectorAll(USER).length;

    fillBox(box, prompt);
    await waitFor(() => boxText(box).length > 10, 4000, 'prompt textbox lo insert avaledu');
    await sleep(200);
    status('Prompt paste ayindi, send chestundi...');

    let sent = false;
    for (let attempt = 0; attempt < 4 && !sent; attempt++) {
      const btn = await tryWait(findSend, 2500);
      if (btn) btn.click(); else pressEnter(box);
      sent = !!(await tryWait(() =>
        document.querySelectorAll(USER).length > beforeU ||
        document.querySelectorAll(ASSIST).length > beforeA ||
        document.querySelector(STOP) ||
        boxText(box) === '', 3000));
    }
    if (!sent) throw new Error('Prompt send avvaledu');
    status('Send ayindi, reply kosam wait chestundi...');

    // The prompt itself never contains a complete answer JSON, so any match is ChatGPT's reply.
    const t0 = Date.now(); let last = null, since = 0;
    while (Date.now() - t0 < 240000) {
      await sleep(200);
      const found = findAnswerJson(expected);
      if (found) {
        if (found !== last) { last = found; since = Date.now(); }
        else if (Date.now() - since > 900) { status('Answer vachindi'); return found; }
      }
    }
    throw new Error('Timeout: ChatGPT answer JSON raledu');
  }

  chrome.runtime.onMessage.addListener((msg, _s, send) => {
    if (msg.type === 'PING') { send({ ok: true }); return; }
    if (msg.type === 'ASK') {
      ask(msg.prompt, msg.expected).then(text => send({ ok: true, text })).catch(e => send({ ok: false, error: e.message }));
      return true;
    }
  });
})();
