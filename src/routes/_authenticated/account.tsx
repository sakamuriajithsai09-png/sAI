import { createFileRoute } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { UserRound, Save } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Shell, Page } from '@/components/jarvis/Shell';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';

export const Route = createFileRoute('/_authenticated/account')({
  head: () => ({ meta: [
    { title: 'Your Account — JARVIS' },
    { name: 'description', content: 'Manage your personal JARVIS profile.' },
    { property: 'og:title', content: 'Your Account — JARVIS' },
    { property: 'og:description', content: 'Manage your personal JARVIS profile.' },
    { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' },
  ] }),
  component: Account,
});

function Account() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const profile = useQuery({ queryKey: ['profile', user.id], queryFn: async () => {
    const { data, error } = await supabase.from('profiles').select('display_name').eq('id', user.id).single();
    if (error) throw error;
    return data;
  } });
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const { error } = await supabase.from('profiles').update({ display_name: (name ?? profile.data?.display_name ?? '').trim() }).eq('id', user.id).select('id').single();
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['profile', user.id] });
      setMessage('Profile saved.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to save your profile.'); }
    finally { setBusy(false); }
  }
  return <Shell><Page title="YOUR ACCOUNT" subtitle="Personal profile">
    <div className="max-w-lg space-y-6">
      <UserRound className="size-12 text-cyan" />
      <div><p className="text-sm text-muted-foreground">Email</p><p className="break-all">{user.email}</p></div>
      {profile.isPending ? <p role="status">Loading profile…</p> : profile.isError ? <div role="alert"><p>Unable to load your profile.</p><Button variant="outline" onClick={() => profile.refetch()}>Try again</Button></div> :
      <form onSubmit={save} className="space-y-4">
        <div className="space-y-2"><Label htmlFor="profile-name">Display name</Label><Input id="profile-name" autoComplete="name" maxLength={100} value={name ?? profile.data.display_name} onChange={e => setName(e.target.value)} /></div>
        <Button type="submit" disabled={busy}><Save />{busy ? 'Saving…' : 'Save profile'}</Button>
        {message && <p role="status" className="text-sm text-cyan">{message}</p>}
      </form>}
    </div>
  </Page></Shell>;
}