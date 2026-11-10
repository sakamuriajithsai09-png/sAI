import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { Pencil, Trash2, Check, X } from "lucide-react";
import { Shell, Page, Panel, Badge, btnPrimary, input } from "@/components/jarvis/Shell";
import {
  addMemory,
  deleteMemory,
  getMemories,
  updateMemory,
} from "@/lib/jarvis-cloud";

export const Route = createFileRoute("/memory")({
  head: () => ({
    meta: [
      { title: "Personal Memory — JARVIS" },
      { name: "description", content: "View, edit and delete what JARVIS remembers about you." },
      { property: "og:title", content: "Personal Memory — JARVIS" },
      { property: "og:description", content: "View, edit and delete what JARVIS remembers about you." },
    ],
  }),
  component: MemoryPage,
});

const cats = ["Preference", "Fact", "Instruction", "Other"];

type CloudMemory = Awaited<ReturnType<typeof getMemories>>[number];

function MemoryPage() {
  const [mems, setMems] = useState<CloudMemory[]>([]);
  const [text, setText] = useState("");
  const [cat, setCat] = useState<string>("Preference");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    void getMemories()
      .then((data) => {
        if (active) setMems(data);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Could not load memories.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = text.trim();
    if (!value || busy) return;

    setBusy(true);
    setError(null);
    try {
      const memory = await addMemory(crypto.randomUUID(), value, cat);
      setMems((all) => [memory, ...all]);
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save memory.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdate(id: string) {
    if (busy) return;

    setBusy(true);
    setError(null);
    try {
      const memory = await updateMemory(id, { memory_value: draft });
      setMems((all) => all.map((item) => (item.id === id ? memory : item)));
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update memory.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (busy) return;

    setBusy(true);
    setError(null);
    try {
      await deleteMemory(id);
      setMems((all) => all.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete memory.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <Page title="MEMORY" subtitle="Only what you explicitly save is remembered. Nothing sensitive is stored automatically.">
        {error && (
          <Panel>
            <p className="text-destructive">{error}</p>
          </Panel>
        )}
        <Panel>
          <form
            className="flex flex-col md:flex-row gap-2"
            onSubmit={(event) => void handleAdd(event)}
          >
            <input className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. I prefer metric units" />
            <select className={`${input} md:w-40`} value={cat} onChange={(e) => setCat(e.target.value)}>
              {cats.map((c) => <option key={c}>{c}</option>)}
            </select>
            <button className={btnPrimary} disabled={!text.trim() || busy || loading}>Save memory</button>
          </form>
        </Panel>
        {loading && <Panel><p className="text-muted-foreground">Loading memories...</p></Panel>}
        {!loading && !mems.length && <Panel><p className="text-muted-foreground">No memories saved yet.</p></Panel>}
        {mems.map((m) => (
          <Panel key={m.id} className="!p-4 flex items-center gap-3">
            <Badge tone="neon">{m.category}</Badge>
            {editing === m.id ? (
              <input className={input} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus disabled={busy} />
            ) : (
              <p className="flex-1 text-sm">{m.memory_value}</p>
            )}
            {editing === m.id ? (
              <>
                <button type="button" aria-label="Save" className="text-cyan" disabled={busy} onClick={() => void handleUpdate(m.id)}><Check className="h-4 w-4" /></button>
                <button type="button" aria-label="Cancel" className="text-muted-foreground" disabled={busy} onClick={() => setEditing(null)}><X className="h-4 w-4" /></button>
              </>
            ) : (
              <>
                <button type="button" aria-label="Edit" className="text-muted-foreground hover:text-cyan" disabled={busy} onClick={() => { setEditing(m.id); setDraft(m.memory_value); }}><Pencil className="h-4 w-4" /></button>
                <button type="button" aria-label="Delete" className="text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => void handleDelete(m.id)}><Trash2 className="h-4 w-4" /></button>
              </>
            )}
          </Panel>
        ))}
      </Page>
    </Shell>
  );
}
