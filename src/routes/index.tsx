import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send, Volume2, VolumeX, Trash2 } from "lucide-react";
import { Shell } from "@/components/jarvis/Shell";
import { Orb, type CoreState } from "@/components/jarvis/Orb";
import { useAuth } from "@/components/jarvis/AuthProvider";
import {
  useLocal,
  uid,
  defaultSettings,
  type ChatMsg,
  type Settings,
} from "@/lib/jarvis-store";
import {
  createCloudConversation,
  getCloudConversations,
  getCloudConversationMessages,
  saveCloudMessage,
} from "@/lib/jarvis-cloud";
import { supabase } from "@/integrations/supabase/client";
import { useSpeechRecognition, speak } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { usePersonalization } from '@/hooks/use-personalization';
import { shouldSpeak } from '@/lib/jarvis-personalization';
import { Button } from '@/components/ui/button';

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "JARVIS Core — Personal AI Assistant" },
      { name: "description", content: "Talk to JARVIS by voice or text through the cosmic AI core." },
      { property: "og:title", content: "JARVIS Core — Personal AI Assistant" },
      { property: "og:description", content: "Talk to JARVIS by voice or text through the cosmic AI core." },
      { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: Index,
});

const ACTIVE_CONVERSATION_KEY = "jarvis.activeConversationId";
const ASSISTANT_FAILURE_MARKER_PREFIX = "[[JARVIS_ASSISTANT_FAILURE:v1]]";
const ASSISTANT_FAILURE_MESSAGE =
  "JARVIS couldn't complete this response. Please try again.";

async function verifyConversationOwnership(
  conversationId: string,
  expectedUserId: string,
) {
  const { data, error } = await supabase.auth.getUser();
  if (error || data.user?.id !== expectedUserId) {
    throw new Error("The signed-in account changed. Please try again.");
  }

  const conversations = await getCloudConversations();
  if (!conversations.some((conversation) => conversation.id === conversationId)) {
    throw new Error("This conversation is not available for the signed-in account.");
  }

  const { data: currentData, error: currentError } = await supabase.auth.getUser();
  if (currentError || currentData.user?.id !== expectedUserId) {
    throw new Error("The signed-in account changed. Please try again.");
  }
}

function Index() {
  const { user, loading: authLoading } = useAuth();
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [settings] = useLocal<Settings>("jarvis.settings", defaultSettings);
  const [text, setText] = useState("");
  const [state, setState] = useState<CoreState>("idle");
  const [muted, setMuted] = useState(false);
  const personalization = usePersonalization();
  const spokenReplies = personalization.ready && !!personalization.query.data && shouldSpeak(personalization.query.data, muted);
  const speechEnabledRef = useRef(spokenReplies);
  speechEnabledRef.current = spokenReplies;
  useEffect(() => {
    setMuted(false);
    window.speechSynthesis?.cancel();
    return () => { window.speechSynthesis?.cancel(); };
  }, [user?.id]);
  useEffect(() => { if (!spokenReplies) window.speechSynthesis?.cancel(); }, [spokenReplies]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [authRevision, setAuthRevision] = useState(1);
  const [verifiedAuth, setVerifiedAuth] = useState<{
    revision: number;
    userId: string | null;
    error: boolean;
  } | null>(null);
  const conversationRef = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const authRevisionRef = useRef(authRevision);
  const userIdRef = useRef(user?.id ?? null);
  const requestIdRef = useRef(0);
  const inFlightRequestRef = useRef<symbol | null>(null);
  authRevisionRef.current = authRevision;
  userIdRef.current = user?.id ?? null;

  const sessionVerified =
    !authLoading &&
    verifiedAuth?.revision === authRevision &&
    !verifiedAuth.error &&
    verifiedAuth.userId === (user?.id ?? null);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (
        event !== "SIGNED_IN" &&
        event !== "SIGNED_OUT" &&
        event !== "USER_UPDATED"
      ) {
        return;
      }

      authRevisionRef.current += 1;
      requestIdRef.current += 1;
      inFlightRequestRef.current = null;
      setVerifiedAuth(null);
      setMsgs([]);
      conversationRef.current = null;
      setConversationId(null);
      setState("idle");
      setRestoreError(null);
      setRestoring(true);
      setAuthRevision(authRevisionRef.current);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (authRevision === 0) return;

    let active = true;
    void supabase.auth
      .getUser()
      .then(({ data, error }) => {
        if (!active) return;
        setVerifiedAuth({
          revision: authRevision,
          userId: error ? null : data.user?.id ?? null,
          error: !!error,
        });
      })
      .catch(() => {
        if (!active) return;
        setVerifiedAuth({
          revision: authRevision,
          userId: null,
          error: true,
        });
      });

    return () => {
      active = false;
    };
  }, [authRevision]);

  useEffect(() => {
    let active = true;

    conversationRef.current = null;
    setConversationId(null);
    setMsgs([]);
    setRestoreError(null);
    setRestoring(true);

    if (authLoading) {
      return () => {
        active = false;
      };
    }

    if (authRevision > 0 && verifiedAuth?.revision !== authRevision) {
      return () => {
        active = false;
      };
    }

    if (authRevision > 0 && verifiedAuth?.error) {
      setRestoreError("Unable to verify your sign-in. Please try again.");
      setRestoring(false);
      return () => {
        active = false;
      };
    }

    if (
      authRevision > 0 &&
      verifiedAuth?.userId !== (user?.id ?? null)
    ) {
      return () => {
        active = false;
      };
    }

    if (!user) {
      setRestoreError("Sign in to restore or start a conversation.");
      setRestoring(false);
      return () => {
        active = false;
      };
    }

    const restoringUserId = user.id;
    const restoringAuthRevision = authRevision;

    void (async () => {
      try {
        const activeId = localStorage.getItem(
          `${ACTIVE_CONVERSATION_KEY}:${restoringUserId}`,
        );
        if (!activeId) return;

        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            activeId,
          )
        ) {
          throw new Error("Invalid active conversation ID.");
        }

        const messages = await getCloudConversationMessages(activeId);
        if (
          !active ||
          userIdRef.current !== restoringUserId ||
          authRevisionRef.current !== restoringAuthRevision
        ) {
          return;
        }

        conversationRef.current = activeId;
        setConversationId(activeId);
        setMsgs(
          messages.map((message) => {
            const role =
              message.role === "user"
                ? "user"
                : message.role === "system"
                  ? "system"
                  : "assistant";
            const isFailureMarker =
              message.role === "assistant" &&
              message.content.startsWith(ASSISTANT_FAILURE_MARKER_PREFIX);

            return {
              id: message.id,
              role,
              text: isFailureMarker
                ? message.content
                    .slice(ASSISTANT_FAILURE_MARKER_PREFIX.length)
                    .trim()
                : message.content,
              at: Date.parse(message.created_at),
              ...(isFailureMarker ? { error: true } : {}),
            };
          }),
        );
      } catch {
        if (
          active &&
          userIdRef.current === restoringUserId &&
          authRevisionRef.current === restoringAuthRevision
        ) {
          setRestoreError(
            "Unable to restore the previous conversation. Clear the session to start a new one.",
          );
        }
      } finally {
        if (
          active &&
          userIdRef.current === restoringUserId &&
          authRevisionRef.current === restoringAuthRevision
        ) {
          setRestoring(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [authLoading, authRevision, verifiedAuth, user]);

  const send = async (value: string) => {
    const t = value.trim();
    if (
      !t ||
      inFlightRequestRef.current !== null ||
      state === "thinking" ||
      restoring ||
      restoreError ||
      !sessionVerified ||
      !personalization.ready ||
      !user
    ) {
      return;
    }
    const guardToken = Symbol();
    inFlightRequestRef.current = guardToken;
    const requestUserId = user.id;
    const requestAuthRevision = authRevision;
    const requestId = ++requestIdRef.current;
    const isCurrentSession = () =>
      requestIdRef.current === requestId &&
      authRevisionRef.current === requestAuthRevision &&
      userIdRef.current === requestUserId;
    let activeId = conversationRef.current;
    let userMessageSaved = false;
    let geminiRequestFailed = false;

    try {
      setText("");
      setRestoreError(null);
      const userMessage: ChatMsg = {
        id: uid(),
        role: "user",
        text: t,
        at: Date.now(),
      };

      setMsgs((m) => [...m, userMessage]);
      setState("thinking");

      if (!activeId) {
        const conversation = await createCloudConversation(t.slice(0, 80));
        if (!isCurrentSession()) return;
        if (conversation.user_id !== requestUserId) {
          throw new Error("The signed-in account changed. Please try again.");
        }
        activeId = conversation.id;
        localStorage.setItem(
          `${ACTIVE_CONVERSATION_KEY}:${requestUserId}`,
          activeId,
        );
        conversationRef.current = activeId;
        setConversationId(activeId);
      }

      await verifyConversationOwnership(activeId, requestUserId);
      if (!isCurrentSession()) return;
      await saveCloudMessage(activeId, "user", t);
      if (!isCurrentSession()) return;
      userMessageSaved = true;

      let assistantReply: string;
      try {
        const { data, error } = await supabase.functions.invoke<{
          reply?: unknown;
        }>("gemini-chat", {
          body: { conversationId: activeId, message: t },
        });
        if (!isCurrentSession()) return;

        if (error) throw new Error(error.message || "Gemini request failed.");

        const reply = data?.reply;
        if (typeof reply !== "string" || !reply.trim()) {
          throw new Error("Gemini returned no reply.");
        }

        assistantReply = reply.trim();
      } catch (error) {
        if (!isCurrentSession()) return;
        geminiRequestFailed = true;
        throw error;
      }

      await verifyConversationOwnership(activeId, requestUserId);
      if (!isCurrentSession()) return;
      await saveCloudMessage(activeId, "assistant", assistantReply);
      if (!isCurrentSession()) return;
      setMsgs((m) => [
        ...m,
        {
          id: uid(),
          role: "assistant",
          text: assistantReply,
          at: Date.now(),
        },
      ]);

      if (speechEnabledRef.current) {
        speak(assistantReply, {
          voiceName: settings.voiceName,
          rate: settings.rate,
          onStart: () => {
            if (isCurrentSession()) setState("speaking");
          },
          onEnd: () => {
            if (isCurrentSession()) setState("idle");
          },
        });
      } else {
        setState("idle");
      }
    } catch (error) {
      if (!isCurrentSession()) return;
      console.error("JARVIS chat request failed:", error);

      if (geminiRequestFailed && userMessageSaved && activeId) {
        try {
          await verifyConversationOwnership(activeId, requestUserId);
          if (!isCurrentSession()) return;
          await saveCloudMessage(
            activeId,
            "assistant",
            `${ASSISTANT_FAILURE_MARKER_PREFIX} ${ASSISTANT_FAILURE_MESSAGE}`,
          );
        } catch {
          if (!isCurrentSession()) return;
          console.error("Unable to save JARVIS failure marker.");
        }
      }

      if (!isCurrentSession()) return;
      const errorMessage =
        error instanceof Error ? error.message : "Unable to process your request.";

      setMsgs((m) => [
        ...m,
        {
          id: uid(),
          role: "assistant",
          text: `JARVIS error: ${errorMessage}`,
          at: Date.now(),
          error: true,
        },
      ]);

      setState("error");
      setTimeout(() => {
        if (isCurrentSession()) setState("idle");
      }, 2500);
    } finally {
      if (inFlightRequestRef.current === guardToken) {
        inFlightRequestRef.current = null;
      }
    }
  };

  const sr = useSpeechRecognition((t) => void send(t));

  useEffect(() => {
    if (sr.listening) setState("listening");
    else setState((s) => (s === "listening" ? "idle" : s));
  }, [sr.listening]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs.length]);

  useEffect(() => {
    taRef.current?.focus();
  }, []);

  const label = {
    idle: "STANDBY",
    listening: "LISTENING",
    thinking: "PROCESSING",
    speaking: "SPEAKING",
    error: "CORE OFFLINE",
  }[state];

  return (
    <Shell>
      <div className="mx-auto w-full max-w-4xl flex-1 flex flex-col px-4 md:px-8 pb-4 gap-4">
        <section className="glow-border glass rounded-3xl flex flex-col items-center py-6 md:py-10">
          <div className="hidden md:block">
            <Orb state={state} level={sr.level} size={300} />
          </div>
          <div className="md:hidden">
            <Orb state={state} level={sr.level} size={190} />
          </div>
          <h1 className="mt-4 font-display text-3xl md:text-5xl font-black tracking-[0.25em] text-gradient">
            JARVIS CORE
          </h1>
          <p className="mt-2 font-display text-[10px] md:text-xs tracking-[0.4em] text-muted-foreground">
            ALL SYSTEMS OPERATIONAL
          </p>
          <div className="mt-4 flex gap-3 text-[10px] md:text-xs font-display tracking-widest">
            <span className={cn(
              "flex items-center gap-2 rounded-full border px-3 py-1",
              sr.listening ? "border-cyan text-cyan" : "text-muted-foreground"
            )}>
              <span className={cn(
                "h-1.5 w-1.5 rounded-full",
                sr.listening ? "bg-cyan animate-pulse" : "bg-muted-foreground"
              )} />
              {label}
            </span>
            <span className={cn(
              "flex items-center gap-2 rounded-full border px-3 py-1",
              spokenReplies
                ? "border-neon/60 text-neon"
                : "text-muted-foreground"
            )}>
              <span className={cn(
                "h-1.5 w-1.5 rounded-full",
                spokenReplies
                  ? "bg-neon animate-pulse"
                  : "bg-muted-foreground"
              )} />
              {spokenReplies ? "VOICE ACTIVE" : "VOICE MUTED"}
            </span>
          </div>
        </section>

        {user && !personalization.ready && <div className="text-sm text-muted-foreground" role={personalization.query.isError ? 'alert' : 'status'}>
          {personalization.query.isError ? <><span>Unable to load your preferences. </span><Button variant="outline" size="sm" onClick={() => void personalization.query.refetch()}>Try again</Button></> : 'Loading preferences…'}
        </div>}
        {(msgs.length > 0 || restoring || restoreError) && (
          <section className="glass rounded-2xl p-4 max-h-72 overflow-y-auto space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs uppercase tracking-widest text-muted-foreground">
                Session
              </span>
              <button
                onClick={() => {
                  requestIdRef.current += 1;
                  try {
                    if (!user || !sessionVerified) return;
                    localStorage.removeItem(
                      `${ACTIVE_CONVERSATION_KEY}:${user.id}`,
                    );
                    setMsgs([]);
                    conversationRef.current = null;
                    setConversationId(null);
                    setRestoreError(null);
                  } catch {
                    setRestoreError(
                      "Unable to clear the conversation. Please try again.",
                    );
                  }
                }}
                disabled={
                  restoring || state === "thinking" || !sessionVerified || !user
                }
                className="text-muted-foreground hover:text-cyan"
                aria-label="Clear conversation"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {restoring && (
              <div className="text-sm text-muted-foreground">
                Restoring conversation...
              </div>
            )}
            {restoreError && (
              <div className="text-sm text-destructive">{restoreError}</div>
            )}
            {msgs.map((m) => (
              <div
                key={m.id}
                className={cn(
                  "flex",
                  m.role === "user" ? "justify-end" : "justify-start"
                )}
              >
                <div className={cn(
                  "max-w-[85%] text-sm whitespace-pre-wrap",
                  m.role === "user"
                    ? "rounded-2xl rounded-br-sm bg-primary text-primary-foreground px-4 py-2"
                    : "text-foreground",
                  m.error && "border-l-2 border-destructive pl-3 text-muted-foreground"
                )}>
                  {m.text}
                </div>
              </div>
            ))}
            {state === "thinking" && (
              <div className="text-sm text-cyan animate-pulse">
                JARVIS is processing…
              </div>
            )}
            <div ref={endRef} />
          </section>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
          className="glow-border glass rounded-2xl p-3 flex items-end gap-2 mt-auto"
        >
          <textarea
            ref={taRef}
            rows={1}
            value={sr.listening ? sr.interim || text : text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send(text);
              }
            }}
            placeholder={sr.listening ? "Listening…" : "Ask JARVIS anything…"}
            className="flex-1 resize-none bg-transparent px-2 py-2 text-foreground placeholder:text-muted-foreground focus:outline-none max-h-40"
          />
          <button
            type="button"
            onClick={() => setMuted(!muted)}
            className="p-2.5 rounded-xl text-muted-foreground hover:text-cyan"
            aria-label={muted ? "Unmute voice" : "Mute voice"}
          >
            {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={() => (sr.listening ? sr.stop() : sr.start())}
            disabled={
              !sr.supported ||
              !personalization.ready ||
              restoring ||
              !!restoreError ||
              !sessionVerified ||
              !user
            }
            title={sr.supported ? "Voice input" : "Voice input not supported in this browser"}
            className={cn(
              "p-2.5 rounded-xl border transition-all disabled:opacity-30",
              sr.listening
                ? "border-cyan text-cyan shadow-[0_0_16px_var(--cyan)]"
                : "text-muted-foreground hover:text-cyan"
            )}
            aria-label={sr.listening ? "Stop listening" : "Start listening"}
          >
            {sr.listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>
          <button
            type="submit"
            disabled={
              !text.trim() ||
              !personalization.ready ||
              state === "thinking" ||
              restoring ||
              !!restoreError ||
              !sessionVerified ||
              !user
            }
            className="p-2.5 rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
            aria-label="Send"
          >
            <Send className="h-5 w-5" />
          </button>
        </form>

        {(sr.error || !sr.supported) && (
          <p className="text-xs text-muted-foreground text-center">
            {sr.error ?? "Voice input isn't available in this browser — type instead, or use Chrome/Edge."}
          </p>
        )}

        <p className="text-[11px] text-muted-foreground/70 text-center">
          AI responses powered by Gemini.{" "}
          <Link to="/status" className="text-cyan">System status</Link>
        </p>
      </div>
    </Shell>
  );
}
