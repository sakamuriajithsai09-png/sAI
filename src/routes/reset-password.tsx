import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Shell } from '@/components/jarvis/Shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const Route = createFileRoute('/reset-password')({
  head: () => ({ meta: [
    { title: 'Reset Password — JARVIS' }, { name: 'description', content: 'Set a new password for your JARVIS account.' },
    { property: 'og:title', content: 'Reset Password — JARVIS' }, { property: 'og:description', content: 'Set a new password for your JARVIS account.' },
    { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' },
  ] }), component: ResetPassword,
});
function ResetPassword() {
  const navigate = useNavigate();
  const [valid, setValid] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const recovery = new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery';
    async function check() {
      const { data } = await supabase.auth.getUser();
      if (active) setValid(recovery && Boolean(data.user));
    }
    void check();
    return () => { active = false; };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    if (!valid) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      await navigate({ to: '/account', replace: true });
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to update password.'); }
    finally { setBusy(false); }
  }
  return <Shell><section className="mx-auto w-full max-w-md px-5 py-12"><h1 className="font-display text-2xl text-gradient mb-8">NEW PASSWORD</h1>
    {valid === null ? <p role="status">Checking reset link…</p> : !valid ? <div><p role="alert" className="mb-4 text-muted-foreground">This reset link is invalid or has expired. Request a new link.</p><Button asChild><Link to="/auth">Return to sign in</Link></Button></div> :
    <form onSubmit={submit} className="space-y-5">
      <div className="space-y-2"><Label htmlFor="new-password">New password</Label><Input id="new-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></div>
      <div className="space-y-2"><Label htmlFor="confirm-password">Confirm password</Label><Input id="confirm-password" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={e => setConfirm(e.target.value)} /></div>
      {error && <p role="alert" className="text-destructive">{error}</p>}<Button type="submit" disabled={busy} className="w-full">{busy ? 'Updating…' : 'Update password'}</Button>
    </form>}
  </section></Shell>;
}