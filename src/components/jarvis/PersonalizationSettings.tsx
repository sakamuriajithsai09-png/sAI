import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Save, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { usePersonalization } from '@/hooks/use-personalization';
import { defaultPersonalization, preferenceOptions, type Personalization } from '@/lib/jarvis-personalization';
import { input } from './Shell';

const labels: Record<string, string> = {
  automatic: 'Automatic language matching', english: 'English', telugu: 'Telugu',
  'telugu-transliteration': 'Telugu transliteration', hindi: 'Hindi', 'hindi-transliteration': 'Hindi transliteration',
  tamil: 'Tamil', kannada: 'Kannada', malayalam: 'Malayalam', marathi: 'Marathi',
  bengali: 'Bengali', gujarati: 'Gujarati', punjabi: 'Punjabi', urdu: 'Urdu',
  concise: 'Concise', balanced: 'Balanced', detailed: 'Detailed', professional: 'Professional',
  friendly: 'Friendly', technical: 'Technical', simple: 'Simple and beginner-friendly',
  beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced',
};
const fieldLabels = { language: 'Preferred language', responseLength: 'Response length', communicationStyle: 'Communication style', technicalLevel: 'Technical explanation level' };

export function PersonalizationSettings() {
  const preferences = usePersonalization();
  if (preferences.authLoading) return <p role="status">Loading settings…</p>;
  if (!preferences.userId) return <Button asChild variant="outline"><Link to="/auth">Sign in to personalize JARVIS</Link></Button>;
  if (preferences.query.isPending) return <p role="status">Loading settings…</p>;
  if (preferences.query.isError || !preferences.query.data) return <div role="alert" className="space-y-2"><p>Unable to load your preferences.</p><Button variant="outline" onClick={() => void preferences.query.refetch()}>Try again</Button></div>;
  return <PreferenceForm key={preferences.userId} saved={preferences.query.data} save={preferences.save} />;
}

function PreferenceForm({ saved, save }: { saved: Personalization; save: (p: Personalization) => Promise<Personalization> }) {
  const [draft, setDraft] = useState<Personalization | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const active = useRef(true);
  const saving = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const value = draft ?? saved;
  const dirty = JSON.stringify(value) !== JSON.stringify(saved);
  async function persist(next: Personalization) {
    if (saving.current) return;
    saving.current = true; setBusy(true); setMessage(''); setError('');
    try {
      await save(next);
      if (active.current) { setDraft(null); setMessage('Preferences saved.'); }
    } catch { if (active.current) setError('Unable to save your preferences. Refresh and try again.'); }
    finally { saving.current = false; if (active.current) setBusy(false); }
  }
  return <form onSubmit={e => { e.preventDefault(); void persist(value); }} className="space-y-5">
    <h2 className="font-display text-lg text-cyan">PERSONALIZATION</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      {(Object.keys(preferenceOptions) as (keyof typeof preferenceOptions)[]).map(key => <div key={key} className="min-w-0 space-y-2">
        <Label htmlFor={`preference-${key}`}>{fieldLabels[key]}</Label>
        <select id={`preference-${key}`} className={input} disabled={busy} value={value[key]} onChange={e => { setDraft({ ...value, [key]: e.target.value } as Personalization); setMessage(''); setError(''); }}>
          {preferenceOptions[key].map(option => <option key={option} value={option}>{labels[option]}</option>)}
        </select>
      </div>)}
    </div>
    <div className="flex items-center gap-3"><Switch id="preference-voice" checked={value.voiceEnabled} disabled={busy} onCheckedChange={voiceEnabled => { setDraft({ ...value, voiceEnabled }); setMessage(''); }} /><Label htmlFor="preference-voice">Speak replies aloud</Label></div>
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={busy || !dirty}><Save />{busy ? 'Saving…' : 'Save preferences'}</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void persist({ ...defaultPersonalization })}><RotateCcw />Reset to defaults</Button>
      {dirty && !busy && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
    </div>
    {message && <p role="status" className="text-sm text-cyan">{message}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}