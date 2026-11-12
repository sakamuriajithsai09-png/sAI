import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell, Page, Panel, btnGhost } from "@/components/jarvis/Shell";
import {
  getCloudConversations,
  getCloudConversationMessages,
  deleteAllCloudConversations,
} from "@/lib/jarvis-cloud";

type Conversation = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

type CloudMessage = {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  created_at: string;
};

export const Route = createFileRoute("/history")({
  head: () => ({
    meta: [
      { title: "Conversation History — JARVIS" },
      { name: "description", content: "Review your conversations with JARVIS." },
      { property: 'og:title', content: 'Conversation History — JARVIS' },
      { property: 'og:description', content: 'Review your conversations with JARVIS.' },
      { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: HistoryPage,
});

function HistoryPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<CloudMessage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadConversations() {
    setLoading(true);
    setError(null);

    try {
      const data = await getCloudConversations();
      setConversations(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load history.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadConversations();
  }, []);

  async function openConversation(id: string) {
    setSelectedId(id);
    setMessages([]);
    setError(null);
    setBusy(true);

    try {
      const data = await getCloudConversationMessages(id);
      setMessages(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load messages.");
    } finally {
      setBusy(false);
    }
  }

  async function clearHistory() {
    if (!confirm("Delete all your saved conversations permanently?")) return;

    setBusy(true);
    setError(null);

    try {
      await deleteAllCloudConversations();
      setConversations([]);
      setMessages([]);
      setSelectedId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clear history.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <Page
        title="HISTORY"
        subtitle="Your conversations, securely stored in Lovable Cloud."
      >
        <div className="flex flex-wrap gap-2">
          <button
            className={btnGhost}
            disabled={!conversations.length || busy}
            onClick={() => void clearHistory()}
          >
            Clear history
          </button>
          <button
            className={btnGhost}
            disabled={loading || busy}
            onClick={() => void loadConversations()}
          >
            Refresh
          </button>
        </div>

        {error && (
          <Panel>
            <p className="text-destructive">{error}</p>
          </Panel>
        )}

        {loading && (
          <Panel>
            <p className="text-muted-foreground">Loading cloud history...</p>
          </Panel>
        )}

        {!loading && conversations.length === 0 && (
          <Panel>
            <p className="text-muted-foreground">
              No saved conversations yet.{" "}
              <Link to="/" className="text-cyan">Talk to JARVIS</Link>.
            </p>
          </Panel>
        )}

        {conversations.map((conversation) => (
          <Panel key={conversation.id} className="!p-4">
            <button
              className="w-full text-left"
              disabled={busy}
              onClick={() => void openConversation(conversation.id)}
            >
              <p className="font-medium text-foreground">
                {conversation.title}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {new Date(conversation.updated_at).toLocaleString()}
              </p>
              <p className="mt-2 text-xs text-cyan">
                {selectedId === conversation.id ? "Selected" : "Open conversation"}
              </p>
            </button>
          </Panel>
        ))}

        {selectedId && (
          <section className="space-y-3 mt-4">
            <h2 className="text-sm font-semibold tracking-wider text-cyan">
              CONVERSATION MESSAGES
            </h2>

            {busy && (
              <Panel>
                <p className="text-muted-foreground">Loading messages...</p>
              </Panel>
            )}

            {!busy && messages.length === 0 && (
              <Panel>
                <p className="text-muted-foreground">No messages found.</p>
              </Panel>
            )}

            {messages.map((message) => (
              <Panel key={message.id} className="!p-4">
                <div className="flex justify-between text-xs text-muted-foreground uppercase">
                  <span>
                    {message.role === "user" ? "You" : "JARVIS"}
                  </span>
                  <span>{new Date(message.created_at).toLocaleString()}</span>
                </div>
                <p className="mt-1 text-sm whitespace-pre-wrap">
                  {message.content}
                </p>
              </Panel>
            ))}
          </section>
        )}
      </Page>
    </Shell>
  );
}
