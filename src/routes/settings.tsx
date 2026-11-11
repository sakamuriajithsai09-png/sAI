import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell, Page, Panel, input } from "@/components/jarvis/Shell";
import { PersonalizationSettings } from '@/components/jarvis/PersonalizationSettings';
import { Button } from '@/components/ui/button';
import { Volume2 } from 'lucide-react';
import { useLocal, defaultSettings, type Settings } from "@/lib/jarvis-store";
import { speak } from "@/lib/voice";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "AI Settings — JARVIS" },
      { name: "description", content: "Configure JARVIS's model, personality, voice and usage limits." },
      { property: "og:title", content: "AI Settings — JARVIS" },
      { property: "og:description", content: "Configure JARVIS's model, personality, voice and usage limits." },
      { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const [s, setS] = useLocal<Settings>("jarvis.settings", defaultSettings);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!window.speechSynthesis) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS({ ...s, [k]: v });
  const label = "text-xs uppercase tracking-widest text-muted-foreground";

  return (
    <Shell>
      <Page title="SETTINGS" subtitle="Your JARVIS preferences">
        <section className="space-y-4 border-b border-border pb-6"><PersonalizationSettings /></section>
        <Panel className="space-y-4">
          <div>
            <p className={label}>Model</p>
            <select className={`${input} mt-1`} value={s.model} onChange={(e) => set("model", e.target.value)}>
              <option value="gemini-2.5-flash">Gemini Flash — fast</option>
              <option value="gemini-2.5-pro">Gemini Pro — deeper reasoning</option>
            </select>
          </div>
          <div>
            <p className={label}>Custom instructions</p>
            <textarea className={`${input} mt-1 min-h-24`} value={s.instructions} onChange={(e) => set("instructions", e.target.value)} />
          </div>
          <div>
            <p className={label}>Daily message limit: {s.dailyLimit}</p>
            <input type="range" min={10} max={500} step={10} value={s.dailyLimit} onChange={(e) => set("dailyLimit", +e.target.value)} className="w-full accent-[var(--cyan)]" />
          </div>
        </Panel>
        <Panel className="space-y-4">
          <div>
            <p className={label}>Voice</p>
            <select className={`${input} mt-1`} value={s.voiceName} onChange={(e) => set("voiceName", e.target.value)}>
              <option value="">System default</option>
              {voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}
            </select>
          </div>
          <div>
            <p className={label}>Speaking rate: {s.rate.toFixed(1)}×</p>
            <input type="range" min={0.6} max={1.6} step={0.1} value={s.rate} onChange={(e) => set("rate", +e.target.value)} className="w-full accent-[var(--cyan)]" />
          </div>
          <Button variant="outline" onClick={() => speak("Good evening. JARVIS voice systems are online.", { voiceName: s.voiceName, rate: s.rate })}>
            <Volume2 />Test voice
          </Button>
        </Panel>
      </Page>
    </Shell>
  );
}
