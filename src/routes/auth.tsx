import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { Heart, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { lovable } from '@/integrations/lovable';
import { useAuth } from '@/components/jarvis/AuthProvider';
import { Shell } from '@/components/jarvis/Shell';
import { GoogleIcon } from '@/components/jarvis/GoogleIcon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const Route = createFileRoute('/auth')({
  head: () => ({ meta: [
    { title: 'Sign In — JARVIS' }, { name: 'description', content: 'Sign in or create your personal JARVIS account.' },
    { property: 'og:title', content: 'Sign In — JARVIS' }, { property: 'og:description', content: 'Sign in or create your personal JARVIS account.' },
    { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' },
  ] }), component: Auth,
});

function Auth() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => { if (user) void navigate({ to: '/account', replace: true }); }, [user, navigate]);
  function switchMode(value: typeof mode) { setMode(value); setError(''); setMessage(''); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
        if (error) throw error;
        setMessage('If an account exists, a password reset link has been sent. Check your email.');
      } else if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: window.location.origin, data: { display_name: name.trim() } } });
        if (error) throw error;
        setMessage('Check your email to confirm your account before signing in.');
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        await navigate({ to: '/account', replace: true });
      }
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to complete this request.'); }
    finally { setBusy(false); }
  }
  async function social(provider: 'google' | 'lovable') {
    setBusy(true); setError('');
    try {
      const result = await lovable.auth.signInWithOAuth(provider, { redirect_uri: window.location.origin });
      if (result.error) throw result.error;
      if (result.redirected) return;
      await navigate({ to: '/account', replace: true });
    } catch (error) { setError(error instanceof Error ? error.message : 'Sign-in failed. Please try again.'); }
    finally { setBusy(false); }
  }
  return <Shell><section className="mx-auto w-full max-w-md px-5 py-10 md:py-16">
    <p className="font-display text-xs text-cyan mb-4">JARVIS · PERSONAL ACCESS</p>
    <h1 className="font-display text-3xl text-gradient mb-8">{mode === 'signup' ? 'CREATE ACCOUNT' : mode === 'forgot' ? 'RESET ACCESS' : 'WELCOME BACK'}</h1>
    {mode !== 'forgot' && <>
      <div className="flex border-b border-border mb-6">
        <Button variant="ghost" className={`flex-1 rounded-none ${mode === 'signin' ? 'border-b-2 border-cyan text-cyan' : 'text-muted-foreground'}`} onClick={() => switchMode('signin')} disabled={busy}>Sign in</Button>
        <Button variant="ghost" className={`flex-1 rounded-none ${mode === 'signup' ? 'border-b-2 border-cyan text-cyan' : 'text-muted-foreground'}`} onClick={() => switchMode('signup')} disabled={busy}>Sign up</Button>
      </div>
      <div className="space-y-3">
        <Button className="google-auth w-full h-11 gap-2.5 px-3" onClick={() => social('google')} disabled={busy || loading}><GoogleIcon />Continue with Google</Button>
        <Button variant="outline" className="w-full h-11" onClick={() => social('lovable')} disabled={busy || loading}><Heart />Continue with Lovable</Button>
      </div>
      <div className="flex items-center gap-3 my-6 text-xs text-muted-foreground"><span className="h-px bg-border flex-1" />OR<span className="h-px bg-border flex-1" /></div>
    </>}
    <form onSubmit={submit} className="space-y-5">
      {mode === 'signup' && <div className="space-y-2"><Label htmlFor="name">Display name</Label><Input id="name" autoComplete="name" required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></div>}
      <div className="space-y-2"><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></div>
      {mode !== 'forgot' && <div className="space-y-2"><Label htmlFor="password">Password</Label><div className="relative"><Input id="password" className="pr-11" type={show ? 'text' : 'password'} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required minLength={mode === 'signup' ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} /><Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff /> : <Eye />}</Button></div>{mode === 'signup' && <p className="text-xs text-muted-foreground">Use at least 8 characters.</p>}</div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {message && <p role="status" className="text-sm text-cyan">{message}</p>}
      <Button type="submit" className="w-full h-11" disabled={busy || loading}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}<ArrowRight /></Button>
    </form>
    <div className="mt-5 text-center"><Button variant="link" disabled={busy} onClick={() => switchMode(mode === 'forgot' ? 'signin' : 'forgot')}>{mode === 'forgot' ? 'Back to sign in' : 'Forgot password?'}</Button></div>
    <Link to="/" className="block mt-5 text-center text-sm text-muted-foreground">Return to JARVIS</Link>
  </section></Shell>;
}