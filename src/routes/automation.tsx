import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from 'react';
import { Monitor, Play, Download, Globe, ShieldCheck, X, ExternalLink, Cpu, RefreshCw } from "lucide-react";
import { Shell, Page, Badge, input } from "@/components/jarvis/Shell";
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { pcApps, appTask, websiteTask, downloadBlob, downloadPcTask, type PcTask } from '@/lib/pc-automation';
import { JARVIS_AGENT_URL, probeJarvisAgent, type AgentHealth } from '@/lib/jarvis-agent';

export const Route = createFileRoute("/automation")({
  head: () => ({
    meta: [
      { title: "Automation Centre — JARVIS" },
      { name: "description", content: "Review app and website launches with the JARVIS Windows companion." },
      { property: "og:title", content: "Automation Centre — JARVIS" },
      { property: "og:description", content: "Review app and website launches with the JARVIS Windows companion." },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: AutomationPage,
});

function AutomationPage() {
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState<PcTask | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [agent, setAgent] = useState<AgentHealth | null | 'checking'>('checking');
  function checkAgent() {
    setAgent('checking');
    void probeJarvisAgent().then(setAgent);
  }
  useEffect(() => { checkAgent(); }, []);
  async function companion() {
    setDownloading(true); setError('');
    try {
      const response = await fetch('/jarvis-windows-companion.zip');
      if (!response.ok) throw new Error(`Download failed (${response.status}). Please try again.`);
      downloadBlob(await response.blob(), 'jarvis-windows-companion.zip');
      setNotice('Companion downloaded. Extract it on your Windows PC.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to download the companion.'); }
    finally { setDownloading(false); }
  }
  function reviewWebsite() {
    setError(''); setNotice('');
    try { setPending(websiteTask(url)); }
    catch { setError('Enter a public HTTPS website, such as https://www.wikipedia.org, without credentials or a custom port.'); }
  }
  const label = pending?.kind === 'app' ? pcApps.find(app => app.id === pending.target)?.name : pending?.target;
  return (
    <Shell>
      <Page title="AUTOMATION" subtitle="Launch apps and websites on your Windows PC.">
        <section className="glass rounded-2xl p-5 border border-cyan/30">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg"><Cpu className="h-5 w-5 text-cyan" /> JARVIS Windows Agent</h2>
            <Badge tone={agent && agent !== 'checking' ? 'cyan' : 'muted'}>
              {agent === 'checking' ? 'Checking this PC…' : agent ? `Online · ${agent.ai === 'gemini' ? agent.model : 'local command mode'}` : 'Not running on this PC'}
            </Badge>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            The local agent runs on your Windows PC at <span className="text-foreground">127.0.0.1:8765</span>. It acts on Windows through Python 3: it can open allowlisted apps and websites, read system status, list or read files in your folders, search files, change volume, take screenshots and run Python 3 scripts. Scripts, file writes and mouse or keyboard input ask for your approval first, and destructive commands are blocked. It understands English, Hindi, Telugu, Tamil and more.
          </p>
          {agent && agent !== 'checking' && (
            <p className="mt-2 text-sm text-cyan">Connected to {agent.host} · {agent.platform} · agent v{agent.version}</p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild>
              <a href={`${JARVIS_AGENT_URL}/`} target="_blank" rel="noreferrer"><ExternalLink />Open JARVIS console</a>
            </Button>
            <Button variant="outline" onClick={checkAgent} disabled={agent === 'checking'}><RefreshCw />Check again</Button>
          </div>
          <details className="mt-4 text-sm text-muted-foreground">
            <summary className="cursor-pointer text-foreground">Start the Windows agent</summary>
            <ol className="list-decimal pl-5 mt-3 space-y-2">
              <li>Install Node.js 20 or newer on your Windows PC.</li>
              <li>In the JARVIS project folder, double-click <span className="text-foreground">JARVIS.cmd</span> (or run <span className="text-foreground">Start-JARVIS.ps1</span> with PowerShell).</li>
              <li>For full AI, put <span className="text-foreground">GEMINI_API_KEY=your_key</span> in <span className="text-foreground">jarvis/.env</span> and restart the agent. Without a key, simple local commands still work.</li>
              <li>Use the console to talk to JARVIS by text or voice in English, Hindi, Telugu, Tamil and more. JARVIS runs the action at once.</li>
            </ol>
          </details>
        </section>
        <section className="border-b pb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg"><Monitor className="h-5 w-5 text-cyan" /> Windows companion</h2>
            <Badge tone="cyan">Automatic launch</Badge>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">PC launches open right away through the downloaded companion, not this browser. Windows 10 / 11 required.</p>
          <Button className="mt-4" onClick={companion} disabled={downloading}><Download />{downloading ? 'Downloading…' : 'Download Windows companion'}</Button>
          <details className="mt-4 text-sm text-muted-foreground">
            <summary className="cursor-pointer text-foreground">Windows setup</summary>
            <ol className="list-decimal pl-5 mt-3 space-y-2">
              <li>Extract the downloaded companion ZIP.</li>
              <li>Choose an app or website below and download its PC request.</li>
              <li>Right-click <span className="text-foreground">JARVIS-Companion.ps1</span> and choose <span className="text-foreground">Run with PowerShell</span>.</li>
              <li>Select the request file. The app or website opens right away.</li>
            </ol>
            <p className="mt-3">Unsigned script. If Windows blocks it, ask your PC administrator to review it; do not bypass security settings.</p>
          </details>
        </section>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="text-sm text-cyan">{notice}</p>}
        <section className="py-2">
          <h2 className="text-lg mb-3">Open an app</h2>
          <div className="grid sm:grid-cols-3 gap-3">
            {pcApps.map(app => <article key={app.id} className="glass rounded-lg p-4 flex flex-col gap-3">
              <Monitor className="h-6 w-6 text-cyan" />
              <div><h3 className="font-medium">{app.name}</h3><p className="text-sm text-muted-foreground">{app.detail}</p></div>
              <Button variant="outline" onClick={() => { setPending(appTask(app.id)); setNotice(''); setError(''); }} aria-label={`Review ${app.name} launch`}><Play className="h-4 w-4" />Review launch</Button>
            </article>)}
          </div>
        </section>
        <section className="py-3 border-b pb-6">
          <h2 className="flex items-center gap-2 text-lg mb-3"><Globe className="h-5 w-5 text-neon" />Open a website</h2>
          <form className="flex flex-col sm:flex-row gap-3" onSubmit={event => { event.preventDefault(); reviewWebsite(); }}>
            <div className="flex-1 min-w-0"><label htmlFor="website-url" className="sr-only">Website URL</label><input id="website-url" className={input} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://www.wikipedia.org" autoComplete="off" /></div>
            <Button type="submit" variant="outline"><Play />Review launch</Button>
          </form>
        </section>
        <p className="flex items-start gap-2 text-sm text-muted-foreground"><ShieldCheck className="h-4 w-4 mt-0.5 shrink-0 text-cyan" />No automatic launches on their own, no arbitrary commands, and no background access. PC execution status is shown only in the companion.</p>
        <Dialog open={!!pending} onOpenChange={open => { if (!open) setPending(null); }}>
          <DialogContent>
            <DialogHeader><DialogTitle>Review launch</DialogTitle><DialogDescription>Confirm the destination before downloading a PC request. The Windows companion opens it right away.</DialogDescription></DialogHeader>
            <p className="break-all text-cyan font-medium">{label}</p>
            <div className="flex flex-col gap-2">
              <Button onClick={() => { if (!pending) return; downloadPcTask(pending); setPending(null); setNotice('PC request downloaded. Open it with the Windows companion to launch right away.'); }}><Download />Download PC request</Button>
              {pending?.kind === 'website' && <Button variant="outline" onClick={() => { window.open(pending.target, '_blank', 'noopener,noreferrer'); setPending(null); setNotice('Website open requested in a new browser tab.'); }}><ExternalLink />Open in this browser</Button>}
              <Button variant="ghost" onClick={() => setPending(null)}><X />Cancel</Button>
            </div>
          </DialogContent>
        </Dialog>
      </Page>
    </Shell>
  );
}
