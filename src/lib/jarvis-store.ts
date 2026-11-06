import { useEffect, useState } from "react";

// Phase 1: browser-local storage. Phase 2 moves these to the secure database.
export function useLocal<T>(key: string, initial: T) {
  const [val, setVal] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setVal(JSON.parse(raw));
    } catch {}
    setReady(true);
  }, [key]);
  useEffect(() => {
    if (ready) localStorage.setItem(key, JSON.stringify(val));
  }, [key, val, ready]);
  return [val, setVal] as const;
}

export type ChatMsg = { id: string; role: "user" | "assistant" | "system"; text: string; at: number; error?: boolean };
export type Memory = { id: string; text: string; category: string; at: number };
export type Settings = {
  model: string;
  instructions: string;
  voiceEnabled: boolean;
  voiceName: string;
  rate: number;
  dailyLimit: number;
};

export const defaultSettings: Settings = {
  model: "gemini-2.5-flash",
  instructions: "You are JARVIS: professional, calm, intelligent and concise.",
  voiceEnabled: true,
  voiceName: "",
  rate: 1,
  dailyLimit: 100,
};

export const uid = () => Math.random().toString(36).slice(2, 10);
