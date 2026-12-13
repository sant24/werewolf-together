// FILE: app/room/[code]/room-client.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@ably/pubsub-device";
import type { GameEvent, GameSettings, PlayerView, Role, RoleConfig, Team } from "@/game/types";
import { HUNTER_SHOT_TIMEOUT_MS, VOTE_TIMEOUT_MS } from "@/game/engine";
import {
  CATEGORIES,
  NIGHT_ORDER,
  ROLES,
  ROLE_INFO,
  configProblem,
  defaultConfig,
  isWolfPack,
  rolesIn,
  totalRoles,
} from "@/game/roles";
import {
  clearSession,
  fetchView,
  joinRoom,
  loadSession,
  saveSession,
  sendAction,
  type ClientAction,
  type Session,
} from "@/lib/client-api";

type Player = PlayerView["players"][number];

const ROLE_LABEL = Object.fromEntries(ROLES.map((role) => [role, ROLE_INFO[role].label])) as Record<Role, string>;

const MIN_PLAYERS = 4; // keep in sync with game/engine.ts
const MAX_PER_ROLE = 20; // keep in sync with MAX_PLAYERS in game/engine.ts

function winnerText(winner: Team | null, winners: string[] = []): string {
  if (winner === "good") return "The good team wins!";
  if (winner === "evil") return "The evil team wins!";
  if (winner === "arsonist") return "The Arsonist wins!";
  return winners.length > 1 ? "Neutral players win!" : "A neutral player wins!";
}

function describeEvent(event: GameEvent, nameOf: (id: string) => string): string | null {
  switch (event.type) {
    case "player_joined":
      return `${event.name} joined the room`;
    case "player_left":
      return `${nameOf(event.playerId)} left the room`;
    case "roles_updated":
    case "settings_updated":
      return null; // the lobby panel already shows the settings
    case "hitman_target":
      return `Your target is ${nameOf(event.targetId)}`;
    case "role_changed":
      return `Your role changed: you are now a ${ROLE_LABEL[event.role]}`;
    case "goal_completed":
      return `You completed your goal as the ${ROLE_LABEL[event.role]}: you win!`;
    case "game_started":
      return "The game has started";
    case "night_started":
      return `Night ${event.round} begins`;
    case "night_result":
      return event.killedId ? `${nameOf(event.killedId)} was killed in the night` : "Nobody died last night";
    case "seer_result":
      return `You inspected ${nameOf(event.targetId)}: ${ROLE_LABEL[event.role]}`;
    case "doused":
      return `You doused ${nameOf(event.targetId)}`;
    case "ignite_result":
      return event.killedIds.length > 0
        ? `${event.killedIds.map(nameOf).join(", ")} died in a fire`
        : "Nothing burned";
    case "hunter_died":
      return `${nameOf(event.hunterId)} was the hunter and takes one last shot`;
    case "hunter_shot":
      return `${nameOf(event.hunterId)} shot ${nameOf(event.targetId)}`;
    case "guess_result":
      return event.correct
        ? `${nameOf(event.guesserId)} correctly guessed ${nameOf(event.targetId)} as ${ROLE_LABEL[event.guessedRole]}`
        : `${nameOf(event.guesserId)} guessed wrong and died`;
    case "vote_started":
      return "Voting has begun";
    case "start_vote_updated":
      return null;
    case "wolf_votes_updated":
      return null;
    case "wolf_vote_tied":
      return "Wolf vote is tied — re-vote before time runs out";
    case "vote_result":
      return event.eliminatedId
        ? `${nameOf(event.eliminatedId)} was voted out`
        : "The vote was tied, so nobody is eliminated";
    case "game_ended":
      return winnerText(event.winner, event.winners);
    case "night_turn":
      return null; // only used to refresh the acting player's screen
    case "returned_to_lobby":
      return "The host returned everyone to the lobby";
    case "role_assigned":
      return null;
  }
}

export default function RoomClient({ code }: { code: string }) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null | undefined>(undefined); // undefined = still loading
  const [view, setView] = useState<PlayerView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [liveNote, setLiveNote] = useState<string | null>(null); // why realtime is offline, if known
  const [log, setLog] = useState<string[]>([]);
  const [inspected, setInspected] = useState<Record<string, Role>>({}); // seer results: player id -> their exact role
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const playersRef = useRef<Player[]>([]);

  useEffect(() => {
    setSession(loadSession(code));
  }, [code]);

  useEffect(() => {
    if (view) playersRef.current = view.players;
  }, [view]);

  // Load my view and keep it fresh: every realtime message triggers a re-fetch.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const token = session.token;

    async function refresh() {
      try {
        const data = await fetchView(code, token);
        if (cancelled) return;
        setView(data.view);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load the room");
      }
    }

    const nameOf = (id: string) => playersRef.current.find((p) => p.id === id)?.name ?? "Someone";

    function onMessage(message: { data?: unknown }) {
      const event = message.data as GameEvent | undefined;
      if (!event) return;
      if (event.type === "game_started") setInspected({}); // a new game: forget the last game's inspections
      if (event.type === "seer_result") {
        setInspected((prev) => ({ ...prev, [event.targetId]: event.role }));
      }
      const line = describeEvent(event, nameOf);
      if (line) setLog((prev) => [...prev.slice(-29), line]);
      void refresh();
    }

    // The device package declares this is a user's browser. Ably counts users by clientId,
    // so we pass the player's id (it matches the clientId inside the token our server issues).
    const realtime = createClient({
      clientId: session.playerId,
      // We fetch the token ourselves so any failure is visible (on screen and in the console).
      authCallback: async (_params, callback) => {
        try {
          const res = await fetch(`/api/ably-token?code=${code}`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });
          const body = await res.json().catch(() => null);
          if (!res.ok) throw new Error(body?.error ?? `Token request failed (${res.status})`);
          callback(null, body);
        } catch (e) {
          const message = e instanceof Error ? e.message : "Token request failed";
          console.error("Ably auth failed:", e);
          setLiveNote(message);
          callback(message, null);
        }
      },
    });
    realtime.connection.on((change) => {
      setLive(change.current === "connected");
      setLiveNote(change.current === "connected" ? null : (change.reason?.message ?? null));
      if (change.current === "connected") void refresh(); // catch up after (re)connecting
    });

    const publicChannel = realtime.channels.get(`room:${code}:public`);
    const privateChannel = realtime.channels.get(`room:${code}:player:${session.playerId}`);
    for (const channel of [publicChannel, privateChannel]) {
      channel.on((change) => {
        if (change.current === "failed") setLiveNote(change.reason?.message ?? "Could not listen to the room");
      });
      channel.subscribe(onMessage);
    }

    // Safety net: even if realtime is down, re-check every few seconds while the tab is visible.
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 4000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    void refresh();
    return () => {
      cancelled = true;
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      realtime.close();
    };
  }, [code, session]);

  async function act(action: ClientAction) {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const data = await sendAction(code, session.token, action);
      setView(data.view);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    await act({ type: "leave" });
    clearSession(code);
    router.push("/");
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/room/${code}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard may be blocked; the code is on screen anyway
    }
  }

  // ----- screens before we have a view -----

  if (session === undefined) return <Shell>Loading…</Shell>;

  if (session === null) {
    return (
      <Shell>
        <JoinPrompt
          code={code}
          onJoined={(s) => {
            setSession(s);
          }}
        />
      </Shell>
    );
  }

  if (!view) {
    return (
      <Shell>
        {error ? (
          <div className="space-y-3 text-center">
            <p className="text-red-400">{error}</p>
            <Link href="/" className="underline" onClick={() => clearSession(code)}>
              Back to home
            </Link>
          </div>
        ) : (
          "Connecting…"
        )}
      </Shell>
    );
  }

  // ----- main game screen -----

  const me = view.me;
  const players = view.players;
  const alivePlayers = players.filter((p) => p.alive);
  const isHost = !!me && view.hostId === me.id;
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? "Someone";

  if (!me) {
    return (
      <Shell>
        <div className="space-y-3 text-center">
          <p>You are not in this room.</p>
          <Link href="/" className="underline" onClick={() => clearSession(code)}>
            Back to home
          </Link>
        </div>
      </Shell>
    );
  }

  const others = alivePlayers.filter((p) => p.id !== me.id);
  const rolesProblem =
    players.length >= MIN_PLAYERS
      ? configProblem(players.length, view.roleConfig ?? defaultConfig(players.length))
      : null;

  function panel() {
    if (!me) return null;

    if (view!.phase === "lobby") {
      return (
        <div className="space-y-3">
          <RoleSettings
            playerCount={players.length}
            config={view!.roleConfig}
            isHost={isHost}
            busy={busy}
            onChange={(config) => act({ type: "setRoles", config })}
          />
          <GameSettingsPanel
            settings={view!.settings}
            isHost={isHost}
            busy={busy}
            onChange={(settings) => act({ type: "setSettings", settings })}
          />
          {isHost ? (
            <button
              className={primaryButton}
              disabled={busy || players.length < MIN_PLAYERS || !!rolesProblem}
              onClick={() => act({ type: "start" })}
            >
              {players.length < MIN_PLAYERS
                ? `Need ${MIN_PLAYERS - players.length} more player(s)`
                : rolesProblem
                  ? "Fix the role settings to start"
                  : "Start the game"}
            </button>
          ) : (
            <p className="text-neutral-400">Waiting for the host to start the game…</p>
          )}
        </div>
      );
    }

    if (view!.phase === "ended") {
      return (
        <div className="space-y-3 text-center">
          <p className="text-2xl font-bold">
            {winnerText(view!.winner, view!.winners)}
          </p>
          {isHost ? (
            <button className={primaryButton} disabled={busy} onClick={() => act({ type: "returnToLobby" })}>
              Return to lobby
            </button>
          ) : (
            <p className="text-neutral-400">Waiting for the host to return to the lobby…</p>
          )}
        </div>
      );
    }

    if (view!.phase === "hunterShot") {
      const hunterId = view!.hunterShot?.hunterId;
      const countdown = (
        <Countdown
          startedAt={view!.hunterShot?.shotStartedAt ?? null}
          durationMs={HUNTER_SHOT_TIMEOUT_MS}
          label="Shot ends in"
        />
      );
      if (me.id === hunterId) {
        return (
          <div className="space-y-2">
            {countdown}
            <Picker
              prompt="You were the hunter. Take your last shot:"
              players={alivePlayers}
              busy={busy}
              onPick={(id) => act({ type: "hunterAction", targetId: id })}
            />
          </div>
        );
      }
      return (
        <div className="space-y-1">
          {countdown}
          <p className="text-neutral-400">{hunterId ? nameOf(hunterId) : "The hunter"} is taking a last shot…</p>
        </div>
      );
    }

    if (!me.alive) {
      return <p className="text-neutral-400">You are dead. Watch in silence.</p>;
    }

    if (view!.phase === "night") {
      // Roles with a night action take turns, in the order set by NIGHT_ORDER (game/roles.ts).
      const nightRole = me.role ? (isWolfPack(me.role) ? "werewolf" : me.role) : null;
      if (nightRole && NIGHT_ORDER.includes(nightRole)) {
        if (!view!.myNightTurn) {
          return (
            <p className="text-neutral-400">
              {view!.hasActed ? "Done. Waiting for the night to end…" : "Night falls. Wait for your turn…"}
            </p>
          );
        }
        if (nightRole === "werewolf") {
          const targets = alivePlayers.filter((p) => !p.role || !isWolfPack(p.role));
          const wolfVoteEntries = Object.entries(view!.wolfVotes);
          return (
            <div className="space-y-2">
              {view!.nightStepDeadline && (
                <Countdown
                  startedAt={view!.nightStepDeadline.startedAt}
                  durationMs={view!.nightStepDeadline.durationMs}
                  label="Wolf step ends in"
                />
              )}
              {view!.wolfTied && (
                <p className="text-sm text-amber-400">Wolf vote is tied. Re-vote before time runs out.</p>
              )}
              <Picker
                prompt="Choose who the werewolves kill tonight:"
                players={targets}
                busy={busy}
                onPick={(id) => act({ type: "wolfVote", targetId: id })}
              />
              <button
                className={secondaryButton}
                disabled={busy}
                onClick={() => act({ type: "wolfVote", targetId: null })}
              >
                Skip kill (no kill)
              </button>
              {wolfVoteEntries.length > 0 && (
                <ul className="space-y-0.5 text-xs text-neutral-400">
                  {wolfVoteEntries.map(([wolfId, targetId]) => (
                    <li key={wolfId}>
                      {nameOf(wolfId)} → {targetId === null ? "No kill" : nameOf(targetId)}
                    </li>
                  ))}
                </ul>
              )}
              {view!.hasActed && (
                <p className="text-sm text-neutral-400">Vote sent. You can change it until the step ends.</p>
              )}
            </div>
          );
        }
        if (nightRole === "seer") {
          return view!.hasActed ? (
            <p className="text-neutral-400">You have inspected someone. Waiting for morning…</p>
          ) : (
            <div className="space-y-2">
              {view!.nightStepDeadline && (
                <Countdown
                  startedAt={view!.nightStepDeadline.startedAt}
                  durationMs={view!.nightStepDeadline.durationMs}
                  label="Your turn ends in"
                />
              )}
              <Picker
                prompt="Choose someone to inspect:"
                players={others}
                busy={busy}
                onPick={(id) => act({ type: "seerAction", targetId: id })}
              />
            </div>
          );
        }
        if (nightRole === "arsonist") {
          const dousable = others.filter((p) => !view!.myDoused.includes(p.id));
          return view!.hasActed ? (
            <p className="text-neutral-400">Done. Waiting for morning…</p>
          ) : (
            <div className="space-y-2">
              {view!.nightStepDeadline && (
                <Countdown
                  startedAt={view!.nightStepDeadline.startedAt}
                  durationMs={view!.nightStepDeadline.durationMs}
                  label="Your turn ends in"
                />
              )}
              <Picker
                prompt="Choose someone to douse tonight:"
                players={dousable}
                busy={busy}
                onPick={(id) => act({ type: "douse", targetId: id })}
              />
              <button
                className={secondaryButton}
                disabled={busy}
                onClick={() => act({ type: "douse", targetId: null })}
              >
                Skip dousing tonight
              </button>
            </div>
          );
        }
      }
      return <p className="text-neutral-400">Night falls. Stay quiet until morning…</p>;
    }

    if (view!.phase === "day") {
      return (
        <div className="space-y-3">
          <Countdown
            startedAt={view!.dayStartedAt}
            durationMs={view!.settings.dayDurationSeconds * 1000}
            label="Discussion ends in"
          />
          <p className="text-neutral-300">It is daytime. Discuss who the werewolf might be.</p>
          {me.alive && me.role === "arsonist" && view!.myDoused.length > 0 && (
            <button className={primaryButton} disabled={busy} onClick={() => act({ type: "ignite" })}>
              Ignite ({view!.myDoused.length})
            </button>
          )}
          {me.alive && view!.myGuesses > 0 && others.length > 0 && (
            <GuessPanel
              guessesLeft={view!.myGuesses}
              players={others}
              busy={busy}
              onGuess={(targetId, role) => act({ type: "guess", targetId, role })}
            />
          )}
          {view!.canStartVote && (
            <button
              className={view!.iVotedToStart ? secondaryButton : primaryButton}
              disabled={busy}
              onClick={() => act({ type: "startVote", retract: view!.iVotedToStart })}
            >
              {view!.iVotedToStart
                ? `Retract start vote (${view!.startVoteCount}/${view!.startVoteNeeded})`
                : `Vote to start voting (${view!.startVoteCount}/${view!.startVoteNeeded})`}
            </button>
          )}
        </div>
      );
    }

    // vote
    return (
      <div className="space-y-2">
        <Countdown
          startedAt={view!.voteStartedAt}
          durationMs={VOTE_TIMEOUT_MS}
          label="Voting ends in"
        />
        <Picker
          prompt="Vote to eliminate someone:"
          players={others}
          busy={busy}
          onPick={(id) => act({ type: "vote", targetId: id })}
        />
        <button
          className={secondaryButton}
          disabled={busy}
          onClick={() => act({ type: "vote", targetId: null })}
        >
          Skip vote
        </button>
        {view!.hasActed && <p className="text-sm text-neutral-400">Vote sent. You can change it until voting ends.</p>}
      </div>
    );
  }

  const seerNotes = Object.entries(inspected);

  return (
    <main className="min-h-screen flex-1 bg-neutral-950 p-4 text-neutral-100">
      <div className="mx-auto max-w-xl space-y-5">
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <button
              type="button"
              aria-label="Leave room"
              title="Leave room"
              disabled={busy}
              onClick={() => setConfirmLeave(true)}
              className="mt-1 rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200 disabled:opacity-50"
            >
              ←
            </button>
            <div>
              <p className="text-xs uppercase tracking-widest text-neutral-500">Room</p>
              <p className="font-mono text-3xl font-bold tracking-widest">{code}</p>
            </div>
          </div>
          <div className="space-y-1 text-right text-sm">
            <p className="flex items-center justify-end gap-2 text-neutral-400">
              <span className={`h-2 w-2 rounded-full ${live ? "bg-green-500" : "bg-neutral-600"}`} />
              {live ? "Live" : liveNote ? `Offline: ${liveNote}` : "Connecting"}
            </p>
            <button className="text-neutral-300 underline" onClick={copyLink}>
              {copied ? "Link copied!" : "Copy invite link"}
            </button>
          </div>
        </header>

        <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-4">
          <p className="text-xs uppercase tracking-widest text-neutral-500">
            {view.phase === "lobby" ? "Lobby" : view.phase === "ended" ? "Game over" : `Round ${view.round} · ${view.phase}`}
          </p>
          {me.role && (
            <div className="mt-1 space-y-1">
              <p className="text-lg">
                Your role: <strong>{ROLE_LABEL[me.role]}</strong>
                {!me.alive && " (dead)"}
              </p>
              <p className="text-sm text-neutral-400">{ROLE_INFO[me.role].description}</p>
              {me.role === "hitman" && view.myTargetId && (
                <p className="text-sm">
                  Your target: <strong>{nameOf(view.myTargetId)}</strong>
                </p>
              )}
              {me.alive && ROLE_INFO[me.role].canGuess && (
                <p className="text-sm">
                  Banked guesses: <strong>{view.myGuesses}</strong>
                </p>
              )}
              {me.role === "arsonist" && (
                <p className="text-sm">
                  Doused: <strong>{view.myDoused.length > 0 ? view.myDoused.map(nameOf).join(", ") : "None"}</strong>
                </p>
              )}
              {view.myGoalDone && <p className="text-sm text-green-400">You have completed your goal.</p>}
            </div>
          )}
          <div className="mt-3">{panel()}</div>
          {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        </section>

        <section>
          <h2 className="mb-2 text-sm font-semibold text-neutral-400">Players ({players.length})</h2>
          <ul className="space-y-1">
            {players.map((p) => (
              <li key={p.id} className="flex items-center justify-between rounded-lg bg-neutral-900 px-3 py-2">
                <span className={p.alive ? "" : "text-neutral-500 line-through"}>
                  {p.name}
                  {p.id === me.id && " (you)"}
                  {p.id === view.hostId && " · host"}
                </span>
                <span className="text-xs text-neutral-400">
                  {view.winners.includes(p.id) ? "Winner · " : ""}
                  {p.role ? ROLE_LABEL[p.role] : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {seerNotes.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-semibold text-neutral-400">Your inspections</h2>
            <ul className="space-y-1 text-sm">
              {seerNotes.map(([id, role]) => (
                <li key={id}>
                  {nameOf(id)}: {ROLE_LABEL[role]}
                </li>
              ))}
            </ul>
          </section>
        )}

        {log.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-semibold text-neutral-400">What happened</h2>
            <ul className="space-y-1 text-sm text-neutral-300">
              {[...log].reverse().map((line, i) => (
                <li key={`${log.length - i}-${line}`}>{line}</li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {confirmLeave && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-dialog-title"
          onClick={() => setConfirmLeave(false)}
        >
          <div
            className="w-full max-w-xs space-y-4 rounded-xl border border-neutral-800 bg-neutral-900 p-4 text-neutral-100"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="leave-dialog-title" className="text-lg font-semibold">
              Leave room?
            </h2>
            <p className="text-sm text-neutral-400">
              {view.phase === "lobby" || view.phase === "ended"
                ? "You will be removed from this room."
                : "A game is in progress. Leaving clears your session on this device, and you will remain in the game on the server."}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className={secondaryButton}
                disabled={busy}
                onClick={() => setConfirmLeave(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="w-full rounded-lg bg-red-600 px-4 py-2 text-center font-medium text-white hover:bg-red-500 disabled:opacity-50"
                disabled={busy}
                onClick={() => {
                  setConfirmLeave(false);
                  void leave();
                }}
              >
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

const primaryButton =
  "w-full rounded-lg bg-neutral-100 px-4 py-2 text-center font-medium text-neutral-900 hover:bg-white disabled:opacity-50";
const secondaryButton =
  "w-full rounded-lg border border-neutral-700 px-4 py-2 text-neutral-300 hover:bg-neutral-800 disabled:opacity-50";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-1 items-center justify-center bg-neutral-950 p-6 text-neutral-300">
      {children}
    </main>
  );
}

const stepButton =
  "h-8 w-8 rounded-lg border border-neutral-600 text-lg leading-none hover:bg-neutral-800 disabled:opacity-40";

function RoleSettings({
  playerCount,
  config,
  isHost,
  busy,
  onChange,
}: {
  playerCount: number;
  config: RoleConfig | null;
  isHost: boolean;
  busy: boolean;
  onChange: (config: RoleConfig | null) => void;
}) {
  const effective = config ?? defaultConfig(playerCount);
  const total = totalRoles(effective);
  const problem = playerCount >= MIN_PLAYERS ? configProblem(playerCount, effective) : null;

  const summary = ROLES.filter((role) => effective[role] > 0)
    .map((role) => `${effective[role]} ${ROLE_INFO[role].label}`)
    .join(", ");

  if (!isHost) {
    return (
      <p className="text-sm text-neutral-300">
        <span className="text-neutral-500">Roles ({config ? "chosen by host" : "automatic"}): </span>
        {summary}
      </p>
    );
  }

  function setCount(role: Role, count: number) {
    onChange({ ...effective, [role]: Math.min(MAX_PER_ROLE, Math.max(0, count)) });
  }

  return (
    <div className="space-y-4 rounded-lg border border-neutral-800 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">Roles</span>
        <span className="text-xs text-neutral-500">{config ? "Custom" : "Automatic"}</span>
      </div>

      {CATEGORIES.map((category) => {
        const roles = rolesIn(category.id);
        return (
          <div key={category.id} className="space-y-2">
            <p className="text-xs uppercase tracking-widest text-neutral-500">{category.label}</p>
            {roles.length === 0 ? (
              <p className="text-sm text-neutral-600">No roles in this group yet</p>
            ) : (
              roles.map((role) => (
                <div key={role} className="flex items-center justify-between">
                  <span>{ROLE_INFO[role].label}</span>
                  <div className="flex items-center gap-3">
                    <button
                      className={stepButton}
                      disabled={busy || effective[role] <= 0}
                      onClick={() => setCount(role, effective[role] - 1)}
                    >
                      −
                    </button>
                    <span className="w-6 text-center">{effective[role]}</span>
                    <button
                      className={stepButton}
                      disabled={busy || effective[role] >= (role === "arsonist" ? 1 : MAX_PER_ROLE)}
                      onClick={() => setCount(role, effective[role] + 1)}
                    >
                      +
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        );
      })}

      <p className="text-sm text-neutral-400">
        Total: {total} of {playerCount} {playerCount === 1 ? "player" : "players"}
      </p>
      {total !== playerCount && (
        <button
          className="text-sm text-neutral-300 underline"
          disabled={busy}
          onClick={() => setCount("villager", effective.villager + playerCount - total)}
        >
          Set villagers to fill the gap
        </button>
      )}
      {problem && <p className="text-sm text-amber-400">{problem}</p>}
      {config && (
        <button className="text-sm text-neutral-400 underline" disabled={busy} onClick={() => onChange(null)}>
          Reset to automatic
        </button>
      )}
    </div>
  );
}

function GameSettingsPanel({
  settings,
  isHost,
  busy,
  onChange,
}: {
  settings: GameSettings;
  isHost: boolean;
  busy: boolean;
  onChange: (settings: GameSettings) => void;
}) {
  if (!isHost) {
    return (
      <div className="space-y-1 text-sm text-neutral-300">
        <p>
          <span className="text-neutral-500">Game ends when a neutral role wins: </span>
          {settings.endGameOnNeutralWin ? "yes" : "no"}
        </p>
        <p>
          <span className="text-neutral-500">Day discussion duration: </span>
          {settings.dayDurationSeconds}s
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <label className="flex items-center justify-between rounded-lg border border-neutral-800 p-3 text-sm">
        <span>End the game when a Jester or Hitman wins</span>
        <input
          type="checkbox"
          className="h-5 w-5"
          checked={settings.endGameOnNeutralWin}
          disabled={busy}
          onChange={(e) => onChange({ ...settings, endGameOnNeutralWin: e.target.checked })}
        />
      </label>
      <label className="flex items-center justify-between rounded-lg border border-neutral-800 p-3 text-sm">
        <span>Day discussion limit (seconds)</span>
        <input
          type="number"
          min={15}
          max={1800}
          step={15}
          className="w-24 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-right text-sm"
          value={settings.dayDurationSeconds}
          disabled={busy}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 15 && value <= 1800) {
              onChange({ ...settings, dayDurationSeconds: value });
            }
          }}
        />
      </label>
    </div>
  );
}

function Countdown({
  startedAt,
  durationMs,
  label,
}: {
  startedAt: number | null;
  durationMs: number;
  label: string;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [startedAt, durationMs]);

  if (startedAt === null) return null;
  const remainingSeconds = Math.ceil(Math.max(0, startedAt + durationMs - now) / 1000);
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const formatted = `${minutes}:${seconds.toString().padStart(2, "0")}`;

  return (
    <p className={`text-sm font-mono tabular-nums ${remainingSeconds <= 10 ? "text-amber-400" : "text-neutral-400"}`}>
      {label}: {formatted}
    </p>
  );
}

function Picker({
  prompt,
  players,
  busy,
  onPick,
}: {
  prompt: string;
  players: Player[];
  busy: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-sm text-neutral-300">{prompt}</p>
      <div className="flex flex-wrap gap-2">
        {players.map((p) => (
          <button
            key={p.id}
            disabled={busy}
            onClick={() => onPick(p.id)}
            className="rounded-lg border border-neutral-600 px-3 py-1.5 text-sm hover:bg-neutral-800 disabled:opacity-50"
          >
            {p.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function GuessPanel({
  guessesLeft,
  players,
  busy,
  onGuess,
}: {
  guessesLeft: number;
  players: Player[];
  busy: boolean;
  onGuess: (targetId: string, role: Role) => void;
}) {
  const [targetId, setTargetId] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const validTarget = players.some((p) => p.id === targetId) ? targetId : "";

  const normalized = query.trim().toLowerCase();
  const filteredRoles = normalized
    ? ROLES.filter((r) => ROLE_LABEL[r].toLowerCase().includes(normalized))
    : ROLES;
  const clampedIndex = filteredRoles.length > 0 ? Math.min(activeIndex, filteredRoles.length - 1) : 0;

  function pickRole(nextRole: Role) {
    setRole(nextRole);
    setQuery(ROLE_LABEL[nextRole]);
    setOpen(false);
  }

  return (
    <div className="space-y-3 rounded-lg border border-neutral-800 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">Guess a player&apos;s role</span>
        <span className="text-xs text-neutral-400">{guessesLeft} left</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {players.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={busy}
            onClick={() => setTargetId(p.id)}
            className={`rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50 ${
              validTarget === p.id ? "border-neutral-100 bg-neutral-800" : "border-neutral-600 hover:bg-neutral-800"
            }`}
          >
            {p.name}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <div className="relative min-w-44 flex-1">
          <input
            type="text"
            role="combobox"
            aria-label="Search roles"
            aria-expanded={open}
            aria-controls="guess-role-listbox"
            aria-autocomplete="list"
            placeholder="Search roles…"
            disabled={busy}
            value={query}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              setOpen(true);
              setActiveIndex(0);
              const exact = ROLES.find((r) => ROLE_LABEL[r].toLowerCase() === next.trim().toLowerCase());
              setRole(exact ?? null);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true);
                setActiveIndex((i) => (filteredRoles.length > 0 ? Math.min(i + 1, filteredRoles.length - 1) : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setOpen(true);
                setActiveIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter" && open && filteredRoles[clampedIndex]) {
                e.preventDefault();
                pickRole(filteredRoles[clampedIndex]);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100 placeholder-neutral-500 outline-none focus:border-neutral-400 disabled:opacity-50"
          />
          {open && (
            <ul
              id="guess-role-listbox"
              role="listbox"
              className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-900 py-1 text-sm shadow-lg"
            >
              {filteredRoles.length === 0 ? (
                <li className="px-3 py-1.5 text-neutral-500">No matching roles</li>
              ) : (
                filteredRoles.map((r, i) => (
                  <li
                    key={r}
                    role="option"
                    aria-selected={role === r}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickRole(r);
                    }}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={`cursor-pointer px-3 py-1.5 ${
                      i === clampedIndex ? "bg-neutral-700 text-white" : "text-neutral-200 hover:bg-neutral-800"
                    }`}
                  >
                    {ROLE_LABEL[r]}
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
        <button
          type="button"
          className="rounded-lg bg-neutral-100 px-3 py-1.5 text-sm font-medium text-neutral-900 hover:bg-white disabled:opacity-50"
          disabled={busy || !validTarget || !role}
          onClick={() => {
            if (!validTarget || !role) return;
            onGuess(validTarget, role);
            setTargetId("");
            setRole(null);
            setQuery("");
          }}
        >
          Submit guess
        </button>
      </div>
    </div>
  );
}

function JoinPrompt({ code, onJoined }: { code: string; onJoined: (session: Session) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const result = await joinRoom(code, name);
      const session = { playerId: result.playerId, token: result.token };
      saveSession(code, session);
      onJoined(session);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-sm space-y-4">
      <h1 className="text-center text-2xl font-bold text-neutral-100">
        Join room <span className="font-mono tracking-widest">{code}</span>
      </h1>
      <input
        className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-neutral-100 placeholder-neutral-500 outline-none focus:border-neutral-400"
        placeholder="Your name"
        maxLength={20}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button className={primaryButton} disabled={busy || !name.trim()} onClick={join}>
        Join
      </button>
      <Link href="/" className={`block ${secondaryButton} text-center`}>
        Back
      </Link>
      {error && <p className="text-center text-sm text-red-400">{error}</p>}
    </div>
  );
}