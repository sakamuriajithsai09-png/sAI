(() => {
  if (window.__qa_main) return; window.__qa_main = true;
  const VERSION = 'v9';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let running = false, stopFlag = false;

  // ======================= logging + diagnostics =======================
  const LOG = [], SNAPS = [];
  let box;
  function log(msg) {
    LOG.push(new Date().toISOString().slice(11, 23) + ' ' + msg);
    if (LOG.length > 500) LOG.shift();
    console.log('[QA]', msg);
    try {
      if (!box) {
        box = document.createElement('div');
        box.style.cssText = 'position:fixed;right:12px;bottom:70px;z-index:2147483647;background:#111;color:#fff;font:13px Arial;padding:8px 12px;border-radius:8px;max-width:360px;opacity:.93;pointer-events:none';
        document.documentElement.appendChild(box);
      }
      box.textContent = '🤖 ' + msg;
    } catch (e) {}
  }
  function snapshot(reason) {
    try {
      const root = modalRoot();
      SNAPS.push({
        reason, time: new Date().toISOString(), url: location.href,
        question: readQ(), selected: selectedLetter(),
        modalHtml: (root && root !== document.body ? root.outerHTML : '').slice(0, 14000),
        bodyText: (document.body.innerText || '').slice(0, 3500)
      });
      if (SNAPS.length > 6) SNAPS.shift();
    } catch (e) { SNAPS.push({ reason, error: String(e) }); }
  }

  // ======================= DOM helpers =======================
  const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const leaves = () => [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && visible(e));

  function findByText(text) {
    const all = [...document.querySelectorAll('button,a,div,span,p')]
      .filter(e => visible(e) && e.innerText && e.innerText.trim().toUpperCase() === text);
    if (!all.length) return null;
    return all.find(e => e.tagName === 'BUTTON') || all.find(e => !all.some(o => o !== e && e.contains(o))) || all[0];
  }
  async function clickText(text, timeout = 8000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const el = findByText(text);
      if (el) { el.click(); return true; }
      await sleep(100);
    }
    return false;
  }

  // ======================= question reading =======================
  const LABEL_RE = /^QUESTION\s+\d+\s+OF\s+\d+$/i;
  // number of option sets on screen (2+ means an old card is still animating out)
  const labelCount = () => Math.max(
    leaves().filter(e => LABEL_RE.test(e.textContent.trim())).length,
    leaves().filter(e => e.textContent.trim() === 'A').length);

  function readQ() {
    const lines = (document.body.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
    const s = lines.findIndex(l => LABEL_RE.test(l));
    if (s < 0) return null;
    const m = lines[s].match(/(\d+)\s+OF\s+(\d+)/i);
    let i = s + 1; const q = [];
    while (i < lines.length && lines[i] !== 'A') q.push(lines[i++]);
    const opts = {}; let cur = null;
    for (; i < lines.length; i++) {
      const l = lines[i];
      if (/^(CANCEL|BACK|NEXT|SUBMIT)$/i.test(l)) break;
      if (/^[A-F]$/.test(l) && 'ABCDEF'.indexOf(l) === Object.keys(opts).length) { cur = l; opts[l] = ''; }
      else if (cur) opts[cur] += (opts[cur] ? ' ' : '') + l;
    }
    return { n: +m[1], total: +m[2], question: q.join(' '), options: opts };
  }

  // wait until question n is on screen AND stable (single card, no animation, no half-rendered state)
  async function waitQ(n, timeout = 9000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const q = readQ();
      if (q && q.n === n && Object.keys(q.options).length >= 2 && labelCount() === 1) {
        const a = JSON.stringify(q);
        await sleep(230);
        const q2 = readQ();
        if (q2 && JSON.stringify(q2) === a && labelCount() === 1) { await sleep(150); return q2; }
      } else await sleep(80);
    }
    return null;
  }

  // ======================= option selection (verified) =======================
  function modalRoot() {
    const lab = leaves().find(e => LABEL_RE.test(e.textContent.trim()));
    if (!lab) return document.body;
    let el = lab;
    while (el.parentElement && !/CANCEL/i.test(el.innerText || '')) el = el.parentElement;
    return el;
  }
  function optionLeaf(letter) {
    const c = [...modalRoot().querySelectorAll('*')].filter(e =>
      e.children.length === 0 && visible(e) && e.textContent.trim() === letter);
    return c.length ? c[c.length - 1] : null;
  }
  function rowInfo(L) {
    let el = optionLeaf(L); if (!el) return null;
    let sig = '', dark = false;
    for (let i = 0; el && i < 5; i++, el = el.parentElement) {
      const cs = getComputedStyle(el);
      sig += cs.backgroundColor + '|' + cs.color + ';';
      if (i >= 1 && i <= 3) {
        const m = cs.backgroundColor.match(/[\d.]+/g);
        if (m && m.length >= 3 && (m.length < 4 || +m[3] > 0.6) &&
            (0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]) / 255 < 0.35) dark = true;
      }
    }
    return { sig, dark };
  }
  // letter that is selected | null (nothing selected) | '?' (cannot tell)
  function selectedLetter() {
    const q = readQ(); if (!q) return '?';
    const info = {};
    Object.keys(q.options).forEach(L => { const r = rowInfo(L); if (r) info[L] = r; });
    const letters = Object.keys(info);
    if (letters.length < 3) return '?';
    const cnt = {}; letters.forEach(L => cnt[info[L].sig] = (cnt[info[L].sig] || 0) + 1);
    const sel = letters.filter(L => cnt[info[L].sig] === 1 && info[L].dark);   // hover alone is never dark
    if (sel.length === 1) return sel[0];
    if (sel.length === 0) return null;
    return '?';
  }
  async function ensureSelected(letter) {
    for (let i = 0; i < 5; i++) {
      if (selectedLetter() === letter) return true;
      const leaf = optionLeaf(letter);
      if (!leaf) throw new Error('Option ' + letter + ' dorakaledu');
      leaf.click();
      await sleep(300);
    }
    const sel = selectedLetter();
    if (sel === letter) return true;
    if (sel === null) return false;          // style detection unusable: continue, Next/Submit verify
    throw new Error('Option ' + letter + ' select avvaledu (selected: ' + sel + ')');
  }
  async function selectAndNext(n, letter, isLast, quick) {
    const ok = await ensureSelected(letter);
    if (!quick) {
      await sleep(200);
      if (ok && selectedLetter() !== letter) await ensureSelected(letter);   // re-verify right before moving on
    }
    if (isLast) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      await clickText('NEXT', 3000);
      if (await waitQ(n + 1, 3000)) return;
      await ensureSelected(letter);
    }
    throw new Error('Next click chesina munduku vellaledu (Q' + n + ')');
  }

  // ======================= ChatGPT =======================
  function parseAnswers(text, total) {
    const m = text.match(/\{[^{}]*\}/g);
    if (!m) throw new Error('JSON dorakaledu');
    let obj = null;
    for (let i = m.length - 1; i >= 0 && !obj; i--) { try { obj = JSON.parse(m[i]); } catch (e) {} }
    if (!obj) throw new Error('JSON parse avvaledu');
    const out = {};
    for (let i = 1; i <= total; i++) {
      const v = String(obj[i] ?? obj['Q' + i] ?? obj['q' + i] ?? '').trim().toUpperCase()[0];
      if (!v || !'ABCDEF'.includes(v)) throw new Error('Answer missing Q' + i);
      out[i] = v;
    }
    return out;
  }
  async function askGpt(prompt, expected) {
    if (!chrome.runtime || !chrome.runtime.id) throw new Error('Extension reload ayindi - ee page ni F5 cheyyandi');
    const r = await chrome.runtime.sendMessage({ type: 'ASK_GPT', prompt, expected });
    if (!r || !r.ok) throw new Error((r && r.error) || 'ChatGPT error');
    return r.text;
  }
  function buildPrompt(items, total, history) {
    const key = items.map(i => i.question).join('|');
    const rel = history.filter(h => h.key === key);
    const body = items.map(it =>
      'Q' + it.n + '. ' + it.question + '\n' +
      Object.entries(it.options).map(([k, v]) => k + ') ' + v).join('\n')).join('\n\n');
    let p = 'Think carefully about each question and choose the single best answer. ' +
      'Reply ONLY with a JSON object mapping question number to the correct option letter, ' +
      'with exactly ' + total + ' entries in this shape: {"1":"<letter>","2":"<letter>"}. No explanation, no extra text.\n\n';
    if (rel.length) {
      p += 'IMPORTANT: these exact questions were already attempted. Results (answers shown by option text, because option letters may be shuffled):\n';
      rel.forEach((h, i) => {
        p += 'Attempt ' + (i + 1) + ': ' + h.chosen.map((t, j) => 'Q' + (j + 1) + '="' + t + '"').join('; ') +
          ' -> scored ' + h.correct + '/' + h.total + ' (so exactly ' + (h.total - h.correct) + ' of those answers were WRONG).\n';
      });
      p += 'Your new answers must be consistent with these scores: change the answers you are least sure about, ' +
        'and never repeat an attempt that already failed.\n\n';
    }
    return p + body;
  }

  // ======================= topic list =======================
  function pendingCheckLabels() {
    return leaves().filter(e => e.textContent.trim().toUpperCase() === 'CHECK').filter(e => {
      const m = getComputedStyle(e).color.match(/[\d.]+/g);
      if (!m || m.length < 3) return true;
      const [r, g, b] = m.map(Number);
      return !(g > b && g > r);                // completed topics have a green CHECK
    });
  }
  function topicTitleOf(label) {
    let el = label;
    for (let i = 0; el && i < 8; i++, el = el.parentElement) {
      if (/START LEARNING/i.test(el.innerText || '')) {
        const line = el.innerText.split('\n').map(s => s.trim()).filter(Boolean).find(s => !/^(CHECK|START LEARNING)$/i.test(s));
        return line || '';
      }
    }
    return '';
  }
  function topicDone(title) {
    if (!title) return false;
    return leaves().some(e => {
      if (e.textContent.trim().toUpperCase() !== 'CHECK') return false;
      if (topicTitleOf(e) !== title) return false;
      const m = getComputedStyle(e).color.match(/[\d.]+/g);
      return m && +m[1] > +m[2] && +m[1] > +m[0];
    });
  }
  async function waitPending(timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (pendingCheckLabels().length) return true;
      await sleep(200);
    }
    return false;
  }
  async function tryNextChapter() {
    const cands = leaves().filter(e => /^\d+\s*OF\s*\d+$/i.test(e.textContent.trim()));
    for (const l of cands) {
      const m = l.textContent.trim().match(/(\d+)\s*OF\s*(\d+)/i);
      if (+m[1] < +m[2]) {
        l.click();
        if (await waitPending(4000)) return true;
      }
    }
    return false;
  }

  // ======================= result screen =======================
  const SCORE_RE = /(\d+)\s*\/\s*(\d+)\s*Correct/i;
  async function waitOutcome(timeout) {
    const t0 = Date.now(); let closedSince = 0;
    while (Date.now() - t0 < timeout) {
      const m = (document.body.innerText || '').match(SCORE_RE);
      if (m) return { type: 'score', correct: +m[1], total: +m[2] };
      if (!readQ()) {
        if (!closedSince) closedSince = Date.now();
        else if (Date.now() - closedSince > 2500) return { type: 'closed' };
      } else closedSince = 0;
      await sleep(200);
    }
    return null;
  }
  async function dismissResult() {
    const gone = () => !SCORE_RE.test(document.body.innerText || '');
    if (gone()) return;
    for (const t of ['CONTINUE', 'DONE', 'OK', 'CLOSE', 'FINISH', 'PROCEED', 'GOT IT']) {
      const el = findByText(t);
      if (el) { el.click(); await sleep(600); if (gone()) return; }
    }
    // the little "x" at the top-right corner of the result card
    const lab = leaves().find(e => SCORE_RE.test(e.textContent));
    if (lab) {
      let card = lab;
      while (card.parentElement && card.parentElement !== document.body &&
             (card.getBoundingClientRect().width < 380 || card.getBoundingClientRect().height < 200)) card = card.parentElement;
      const cr = card.getBoundingClientRect();
      const x = [...card.querySelectorAll('button,svg,[role="button"],i,span,div')].filter(e => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.width < 60 && r.top < cr.top + 70 && r.right > cr.right - 80;
      }).sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width)[0];
      if (x) { x.click(); await sleep(600); if (gone()) return; }
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    await sleep(500); if (gone()) return;
    const closeBtn = document.querySelector('[aria-label*="close" i], button[class*="close" i]');
    if (closeBtn) { closeBtn.click(); await sleep(500); if (gone()) return; }
    const ov = document.elementFromPoint(8, 8);          // click on the dark backdrop
    if (ov) { ov.click(); await sleep(500); }
    if (!gone()) { snapshot('result popup not closed'); throw new Error('Result popup close avvaledu (× / Continue dorakaledu)'); }
  }

  // ======================= one attempt / one topic / all topics =======================
  async function attempt(history, ctx) {
    if (!readQ()) {
      log('CHECK click chestundi...');
      if (!(await waitPending(8000))) throw new Error('Pending CHECK dorakaledu');
      const lab = pendingCheckLabels()[0];
      ctx.title = topicTitleOf(lab);
      lab.click();
    }
    let q = await waitQ(1, 15000);
    if (!q) throw new Error('Question 1 load avaledu');
    const total = q.total;
    const items = [];

    for (let n = 1; n <= total; n++) {                       // pass 1: read everything
      if (stopFlag) throw new Error('Stopped');
      q = await waitQ(n); if (!q) throw new Error('Q' + n + ' read avaledu');
      items.push(q);
      log('Reading Q' + n + '/' + total);
      await selectAndNext(n, 'A', n === total, true);   // dummy click, only needed to unlock Next
    }

    const prompt = buildPrompt(items, total, history);
    let answers, lastErr;
    for (let tries = 1; tries <= 3 && !answers; tries++) {
      log('ChatGPT nundi answers teeskuntundi (try ' + tries + ')...');
      try { answers = parseAnswers(await askGpt(prompt, total), total); }
      catch (e) { lastErr = e; if (/F5/.test(e.message)) throw e; }
    }
    if (!answers) throw lastErr;
    log('Answers: ' + Object.values(answers).join(' '));
    if (stopFlag) throw new Error('Stopped');

    for (let i = 0; i < total; i++) {                        // back to Q1
      const cur = readQ();
      if (!cur || cur.n === 1) break;
      await clickText('BACK'); await waitQ(cur.n - 1);
    }

    let lastLetter = answers[total];
    for (let n = 1; n <= total; n++) {                       // pass 2: select the real answers
      if (stopFlag) throw new Error('Stopped');
      const cq = await waitQ(n);
      if (!cq) throw new Error('Q' + n + ' dorakaledu (pass 2)');
      if (cq.question !== items[n - 1].question) throw new Error('Q' + n + ' question text marindi, aagindi');
      const want = items[n - 1].options[answers[n]];         // map by option TEXT, never by letter alone
      const letter = Object.keys(cq.options).find(k => cq.options[k] === want) || answers[n];
      log('Q' + n + ' -> ' + letter + ': ' + String(want).slice(0, 40));
      lastLetter = letter;
      await selectAndNext(n, letter, n === total);
    }
    await sleep(300);

    let out = null;
    for (let k = 0; k < 5 && !out; k++) {
      if (readQ()) {
        await ensureSelected(lastLetter).catch(() => {});
        await sleep(200);
        await clickText('SUBMIT', 3000);
      }
      out = await waitOutcome(k === 0 ? 15000 : 9000);
    }
    return { items, answers, total, out, key: items.map(i => i.question).join('|') };
  }

  async function solveTopic() {
    const history = [], ctx = { title: '' }, MAX = 6;
    for (let a = 1; a <= MAX; a++) {
      if (stopFlag) throw new Error('Stopped');
      const r = await attempt(history, ctx);
      const out = r.out;
      if (!out) { snapshot('no outcome'); throw new Error('Submit tarvata result raledu'); }
      if (out.type === 'closed') {                            // no score screen: decide from the topic list
        await sleep(800);
        if (topicDone(ctx.title) || /congrat|passed|well done|great job/i.test(document.body.innerText || '')) {
          log('✅ Pass (attempt ' + a + ')'); return 'pass';
        }
        snapshot('closed-unknown'); throw new Error('Quiz close ayindi kani pass/fail teliyaledu');
      }
      if (out.correct / out.total >= 0.8) { log('✅ Pass ' + out.correct + '/' + out.total + ' (attempt ' + a + ')'); return 'pass'; }
      log('Score ' + out.correct + '/' + out.total + ' - retry ' + a + '/' + (MAX - 1));
      history.push({
        key: r.key, correct: out.correct, total: out.total,
        chosen: r.items.map((it, j) => it.options[r.answers[j + 1]] || r.answers[j + 1])
      });
      if (a === MAX) throw new Error('Max retries ayipoyayi, last score ' + out.correct + '/' + out.total);
      await sleep(500);
      if (!(await clickText('RETRY', 6000))) throw new Error('RETRY button dorakaledu');
      const t0 = Date.now();
      while (Date.now() - t0 < 6000 && !readQ()) await sleep(150);
    }
  }

  async function run() {
    if (running) return; running = true; stopFlag = false;
    let done = 0, fails = 0;
    log(VERSION + ' start');
    try {
      while (!stopFlag) {
        try {
          if (!readQ()) {
            let ok = await waitPending(3000);
            if (!ok) ok = await tryNextChapter();
            if (!ok) { log('🏁 Emi pending CHECK dorakaledu. Topics done: ' + done); return; }
          }
          await solveTopic();
          done++; fails = 0;
          log('Topic ' + done + ' complete, next daniki veltundi...');
          await dismissResult();
          await sleep(1500);
        } catch (e) {
          if (stopFlag || e.message === 'Stopped' || /F5/.test(e.message)) throw e;
          fails++;
          snapshot('error: ' + e.message);
          log('⚠️ ' + e.message + ' - recover ' + fails + '/3');
          if (fails >= 3) throw e;
          if (readQ()) await clickText('CANCEL', 2000);
          await dismissResult();
          await sleep(2500);
        }
      }
      log('Stopped. Topics done: ' + done);
    } catch (e) {
      snapshot('fatal: ' + e.message);
      log('❌ ' + e.message + ' (topics done: ' + done + ')');
    } finally { running = false; }
  }

  try {
    chrome.runtime.onMessage.addListener((msg, _s, send) => {
      if (msg.type === 'STATUS' && running) log(msg.text);
      if (msg.type === 'START') run();
      if (msg.type === 'STOP') { stopFlag = true; log('Stopping...'); }
      if (msg.type === 'GET_REPORT') { send({ version: VERSION, url: location.href, log: LOG, snapshots: SNAPS }); return true; }
      if (msg.type === 'FS_CHECK') { send({ fs: !!document.fullscreenElement }); return true; }
      if (msg.type === 'FS_ENTER') {
        (async () => {
          try { await document.documentElement.requestFullscreen(); } catch (e) {}
          await sleep(400);
          send({ fs: !!document.fullscreenElement });
        })();
        return true;
      }
    });
  } catch (e) {}
  window.__qa = { run, LOG, SNAPS, readQ, selectedLetter };   // for debugging
})();
