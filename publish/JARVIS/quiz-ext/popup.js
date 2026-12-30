async function tab() { return (await chrome.tabs.query({ active: true, currentWindow: true }))[0]; }
const msg = t => document.getElementById('msg').textContent = t;

async function send(type) {
  try { await chrome.tabs.sendMessage((await tab()).id, { type }); window.close(); }
  catch (e) { msg('Ee page ni F5 (refresh) chesi malli try cheyyandi.'); }
}
document.getElementById('start').onclick = () => send('START');
document.getElementById('stop').onclick = () => send('STOP');

// settings
const vis = document.getElementById('visible'), fs = document.getElementById('fs');
chrome.storage.local.get({ visibleGpt: true, fsRestore: true }).then(s => { vis.checked = s.visibleGpt; fs.checked = s.fsRestore; });
vis.onchange = () => chrome.storage.local.set({ visibleGpt: vis.checked });
fs.onchange = () => chrome.storage.local.set({ fsRestore: fs.checked });

// debug report: log + snapshots of the page, copied to clipboard
document.getElementById('report').onclick = async () => {
  try {
    const r = await chrome.tabs.sendMessage((await tab()).id, { type: 'GET_REPORT' });
    const text = JSON.stringify(r, null, 1);
    await navigator.clipboard.writeText(text);
    msg('Report copy ayindi (' + Math.round(text.length / 1024) + ' KB). Chat lo paste cheyyandi.');
  } catch (e) { msg('Report dorakaledu. Page F5 chesi okasari Start nokkandi.'); }
};
