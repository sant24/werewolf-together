"use client";
 
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createRoom, joinRoom, saveSession, type JoinResult } from "@/lib/client-api";
 
export default function Home() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
 
  async function enter(action: () => Promise<JoinResult>) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      saveSession(result.code, { playerId: result.playerId, token: result.token });
      router.push(`/room/${result.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  }
 
  const inputClass =
    "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-neutral-100 placeholder-neutral-500 outline-none focus:border-neutral-400";
  const buttonClass =
    "w-full rounded-lg bg-neutral-100 px-4 py-2 font-medium text-neutral-900 hover:bg-white disabled:opacity-50";
 
  return (
    <main className="flex min-h-screen flex-1 items-center justify-center bg-neutral-950 p-6 text-neutral-100">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <h1 className="text-3xl font-bold">Werewolf Together</h1>
          <p className="mt-1 text-sm text-neutral-400">Play with friends, right in your browser.</p>
        </div>
 
        <input
          className={inputClass}
          placeholder="Your name"
          maxLength={20}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
 
        <button className={buttonClass} disabled={busy || !name.trim()} onClick={() => enter(() => createRoom(name))}>
          Create a room
        </button>
 
        <div className="flex items-center gap-3 text-xs text-neutral-500">
          <span className="h-px flex-1 bg-neutral-800" />
          or join one
          <span className="h-px flex-1 bg-neutral-800" />
        </div>
 
        <input
          className={`${inputClass} text-center font-mono uppercase tracking-widest`}
          placeholder="ROOM CODE"
          maxLength={4}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
 
        <button
          className={buttonClass}
          disabled={busy || !name.trim() || code.length !== 4}
          onClick={() => enter(() => joinRoom(code, name))}
        >
          Join room
        </button>
 
        {error && <p className="text-center text-sm text-red-400">{error}</p>}
      </div>
    </main>
  );
}