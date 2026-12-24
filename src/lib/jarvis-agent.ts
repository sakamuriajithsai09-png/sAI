// Client helper for the local JARVIS Windows Agent (127.0.0.1:8765).
export const JARVIS_AGENT_URL = "http://127.0.0.1:8765";

export type AgentHealth = {
  ok: boolean;
  name: string;
  version: string;
  platform: string;
  ai: "gemini" | "offline";
  model: string;
  host: string;
};

/** Returns agent health when the local Windows agent is running, otherwise null. */
export async function probeJarvisAgent(timeoutMs = 1500): Promise<AgentHealth | null> {
  if (typeof window === "undefined") return null;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${JARVIS_AGENT_URL}/api/health`, { signal: ctrl.signal, mode: "cors", cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<AgentHealth>;
    return data && data.ok === true && data.name === "JARVIS" ? (data as AgentHealth) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}
