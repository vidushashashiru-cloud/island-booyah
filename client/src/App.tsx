import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { Play, Users, Trophy, Crosshair, Mic, Copy, Check, LogOut, Swords, Crown, Bot } from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();
import { Game, type Room } from "./game";

const COLORS = ["#fb4d6d", "#38bdf8", "#4ade80", "#facc15", "#a78bfa", "#fb923c"];

function getGuestId(): string {
  try {
    let id = localStorage.getItem("booyah-guest-id");
    if (!id) {
      id = Math.random().toString(36).slice(2, 12);
      localStorage.setItem("booyah-guest-id", id);
    }
    return id;
  } catch {
    return "guest-session";
  }
}

export function App() {
  const queryClient = useQueryClient();
  const guestId = useMemo(getGuestId, []);
  const [name, setName] = useState("");
  const [color, setColor] = useState(COLORS[0] ?? "#fb4d6d");
  const [joinCode, setJoinCode] = useState("");
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [chatText, setChatText] = useState("");
  const roomRef = useRef<Room | null>(null);

  const profile = useQuery({
    queryKey: ["profile", guestId],
    queryFn: () => api.getProfile({ guestId }),
  });
  useEffect(() => {
    const p = profile.data?.profile;
    if (p) {
      setName((n) => n || p.name);
      setColor(p.color);
    }
  }, [profile.data]);

  const roomQuery = useQuery({
    queryKey: ["room", roomCode, guestId],
    queryFn: () => api.getRoom({ guestId, code: roomCode ?? "" }),
    enabled: !!roomCode,
    refetchInterval: roomCode ? 650 : false,
  });
  // Keep the last known room through transient null polls (e.g. a request
  // landing on a cold server instance). Dropping straight to null unmounted
  // the game and kicked players back to the lobby mid-room. Only give up
  // after ~10s of consecutive nulls.
  const lastRoomRef = useRef<Room | null>(null);
  const nullPollsRef = useRef(0);
  const lastPollAtRef = useRef(0);
  const polledRoom = roomQuery.data?.room ?? null;
  if (polledRoom) {
    lastRoomRef.current = polledRoom;
    nullPollsRef.current = 0;
  } else if (roomCode && roomQuery.data && lastPollAtRef.current !== roomQuery.dataUpdatedAt) {
    nullPollsRef.current += 1;
  }
  lastPollAtRef.current = roomQuery.dataUpdatedAt;
  const room = polledRoom ?? (nullPollsRef.current < 15 ? lastRoomRef.current : null);
  const reconnecting = !!roomCode && !polledRoom && !!room;
  roomRef.current = room;
  useEffect(() => {
    if (roomCode && roomQuery.data && !polledRoom && nullPollsRef.current >= 15) {
      lastRoomRef.current = null;
      nullPollsRef.current = 0;
      setRoomCode(null);
      setError("Room එක හම්බවුණේ නෑ. Code එක check කරලා ආයෙත් join වෙන්න.");
    }
  }, [roomCode, roomQuery.data, polledRoom]);

  const invalidateRoom = () => void queryClient.invalidateQueries({ queryKey: ["room"] });

  const create = useMutation({
    mutationFn: async (quick: boolean) => {
      const { code } = await api.createRoom({ guestId, name: name.trim(), color });
      if (quick) await api.startMatch({ guestId, code });
      return code;
    },
    onSuccess: (code) => { lastRoomRef.current = null; nullPollsRef.current = 0; setRoomCode(code); setError(""); },
    onError: () => setError("Room එක හදන්න බැරි වුණා. ආයෙත් try කරන්න."),
  });

  const join = useMutation({
    mutationFn: () => api.joinRoom({ guestId, code: joinCode.trim().toUpperCase(), name: name.trim(), color }),
    onSuccess: (r) => {
      if (r.ok) { lastRoomRef.current = null; nullPollsRef.current = 0; setRoomCode(joinCode.trim().toUpperCase()); setError(""); }
      else setError(r.error ?? "Join වෙන්න බැරි වුණා.");
    },
    onError: () => setError("Join වෙන්න බැරි වුණා. ආයෙත් try කරන්න."),
  });

  const start = useMutation({
    mutationFn: () => api.startMatch({ guestId, code: roomCode ?? "" }),
    onSuccess: (r) => { if (!r.ok) setError(r.error ?? ""); invalidateRoom(); },
    onError: () => setError("Start කරන්න බැරි වුණා."),
  });

  const backToLobby = useMutation({
    mutationFn: () => api.backToLobby({ guestId, code: roomCode ?? "" }),
    onSuccess: invalidateRoom,
    onError: () => {},
  });

  const leave = useMutation({
    mutationFn: () => api.leaveRoom({ guestId, code: roomCode ?? "" }),
    onSettled: () => {
      lastRoomRef.current = null;
      nullPollsRef.current = 0;
      setRoomCode(null);
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
  });

  const sendChat = useMutation({
    mutationFn: (text: string) => api.sendChat({ guestId, code: roomCode ?? "", text }),
    onSuccess: () => { setChatText(""); invalidateRoom(); },
    onError: () => {},
  });

  const requireName = (): boolean => {
    if (!name.trim()) { setError("මුලින්ම ඔයාගේ game name එක දාන්න ✏️"); return false; }
    setError("");
    return true;
  };

  // In-game
  if (roomCode && room?.status === "playing") {
    return (
      <Game
        code={roomCode}
        guestId={guestId}
        roomRef={roomRef}
        onExit={() => leave.mutate()}
      />
    );
  }

  const stats = profile.data?.profile;
  // Level/XP derived from saved stats: +20/match, +10/kill, +50/win, 100 XP per level.
  const xp = stats ? (stats.xp ?? stats.matches * 20 + stats.kills * 10 + stats.wins * 50) : 0;
  const level = stats ? (stats.level ?? Math.floor(xp / 100) + 1) : 1;
  const xpInLevel = stats ? (stats.xpInLevel ?? xp % 100) : 0;

  return (
    <div className="min-h-screen game-font text-white" style={{ background: "linear-gradient(180deg,#0ea5e9 0%,#38bdf8 34%,#0b1e3a 34.2%,#0b1e3a 100%)" }}>
      <SafeAreaTopScrim backgroundColor="#0ea5e9" />
      <main className="mx-auto w-full max-w-lg px-4 pb-10">
        {/* Hero */}
        <div className="pt-6 text-center">
          <div className="float-y text-6xl" aria-hidden>🏝️</div>
          <h1 className="mt-1 text-4xl font-black tracking-tight drop-shadow-[0_3px_0_rgba(11,30,58,0.55)]">
            ISLAND <span className="text-[#facc15]">BOOYAH</span>
          </h1>
          <p className="mt-1 text-sm font-bold text-white/95">
            3D cartoon battle · උපරිම 6 දෙනෙක් · කතා කර කර ගහන්න 🎤
          </p>
          {stats && (
            <div className="mx-auto mt-3 max-w-xs">
              <div className="flex items-center justify-center gap-2 text-xs font-black">
                <span className="rounded-full bg-[#facc15] px-3 py-1 text-[#0b1e3a]">⭐ Level {level}</span>
                <span className="rounded-full bg-[#0b1e3a]/70 px-3 py-1">{xp} XP</span>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#0b1e3a]/70" role="progressbar" aria-valuenow={xpInLevel} aria-valuemin={0} aria-valuemax={100} aria-label={`Level ${level} progress`}>
                <div className="h-full rounded-full bg-[#facc15] transition-all" style={{ width: `${xpInLevel}%` }} />
              </div>
              <div className="mt-1 text-[11px] font-bold text-white/90">Level {level + 1} ට තව {100 - xpInLevel} XP</div>
              {stats.matches > 0 && (
                <div className="mt-2 flex justify-center gap-2 text-xs font-black">
                  <span className="rounded-full bg-[#0b1e3a]/70 px-3 py-1">🏆 Wins {stats.wins}</span>
                  <span className="rounded-full bg-[#0b1e3a]/70 px-3 py-1">💥 Kills {stats.kills}</span>
                  <span className="rounded-full bg-[#0b1e3a]/70 px-3 py-1">🎮 Matches {stats.matches}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {!roomCode && (
          <section className="mt-6 rounded-3xl bg-[#12294d] p-5 shadow-2xl">
            <label htmlFor="player-name" className="text-sm font-black text-[#a8c3e8]">ඔයාගේ game name එක</label>
            <input
              id="player-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              {...FIELDS.createRoom.name}
              placeholder="උදා: Shan"
              className="mt-1.5 w-full rounded-2xl border-2 border-[#274a7d] bg-[#0b1e3a] px-4 py-3 text-lg font-bold text-white placeholder:text-[#5b7bab] focus:border-[#38bdf8] focus:outline-none"
            />
            <div className="mt-4 text-sm font-black text-[#a8c3e8]">Character colour එක</div>
            <div className="mt-2 flex gap-2.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Choose colour ${c}`}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                  className={`h-11 w-11 rounded-full shadow-lg transition-transform ${color === c ? "scale-110 ring-4 ring-white" : "ring-2 ring-white/30"}`}
                  style={{ background: c }}
                />
              ))}
            </div>

            <button
              type="button"
              disabled={create.isPending}
              onClick={() => { if (requireName()) create.mutate(true); }}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#fb4d6d] py-4 text-2xl font-black shadow-[0_6px_0_#be123c] transition-transform active:translate-y-1 active:shadow-none disabled:opacity-60"
            >
              <Play size={28} fill="white" /> PLAY
            </button>
            <p className="mt-2 text-center text-xs font-semibold text-[#a8c3e8]">
              තනියම ගැහුවත් bots ලා එනවා — මුළු 6 දෙනෙක් fight කරනවා
            </p>

            <div className="my-5 flex items-center gap-3 text-xs font-black text-[#5b7bab]">
              <div className="h-px flex-1 bg-[#274a7d]" /> යාළුවෝ එක්ක <div className="h-px flex-1 bg-[#274a7d]" />
            </div>

            <button
              type="button"
              disabled={create.isPending}
              onClick={() => { if (requireName()) create.mutate(false); }}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#38bdf8] py-3.5 text-lg font-black text-[#082f49] shadow-[0_5px_0_#0369a1] transition-transform active:translate-y-1 active:shadow-none disabled:opacity-60"
            >
              <Users size={22} /> Room එකක් හදන්න
            </button>

            <div className="mt-3 flex gap-2">
              <input
                aria-label="Room code"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                {...FIELDS.joinRoom.code}
                placeholder="ROOM CODE"
                className="min-w-0 flex-1 rounded-2xl border-2 border-[#274a7d] bg-[#0b1e3a] px-4 py-3 text-center text-lg font-black tracking-[0.3em] text-white placeholder:text-[#5b7bab] focus:border-[#38bdf8] focus:outline-none"
              />
              <button
                type="button"
                disabled={join.isPending || joinCode.trim().length < 4}
                onClick={() => { if (requireName()) join.mutate(); }}
                className="rounded-2xl bg-[#4ade80] px-5 text-lg font-black text-[#052e16] shadow-[0_5px_0_#15803d] transition-transform active:translate-y-1 active:shadow-none disabled:opacity-50"
              >
                Join
              </button>
            </div>

            {error && <p role="alert" className="mt-4 rounded-xl bg-[#fb4d6d]/20 px-3 py-2 text-sm font-bold text-[#fda4af]">{error}</p>}

            <div className="mt-6 grid grid-cols-3 gap-2 text-center text-[11px] font-bold text-[#a8c3e8]">
              <div className="rounded-2xl bg-[#0b1e3a] px-2 py-3"><Crosshair className="mx-auto mb-1 text-[#fb4d6d]" size={20} />Joystick + fire button</div>
              <div className="rounded-2xl bg-[#0b1e3a] px-2 py-3"><Mic className="mx-auto mb-1 text-[#38bdf8]" size={20} />Mic එක hold කරලා කතා කරන්න</div>
              <div className="rounded-2xl bg-[#0b1e3a] px-2 py-3"><Trophy className="mx-auto mb-1 text-[#facc15]" size={20} />Zone එකෙන් බේරිලා අන්තිමට ඉන්න</div>
            </div>

            <p className="mt-5 text-center text-[11px] font-semibold leading-relaxed text-[#5b7bab]">
              Profile එකයි stats ටිකයි ඔයාගේ account එකේම save වෙනවා.
              Google login එකයි GitHub + Vercel + Upstash backup එකයි තාම connect කරලා නෑ — ඒවා connect කළාම ඒ system එකට මාරු කරන්න පුළුවන්.
            </p>
          </section>
        )}

        {roomCode && (
          <section className="mt-6 rounded-3xl bg-[#12294d] p-5 shadow-2xl">
            <div className="text-center">
              <div className="text-xs font-black uppercase tracking-widest text-[#a8c3e8]">Room code එක යාළුවන්ට දෙන්න</div>
              <button
                type="button"
                aria-label="Copy room code"
                onClick={() => {
                  void navigator.clipboard?.writeText(roomCode).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1600);
                  }).catch(() => {});
                }}
                className="mt-1 inline-flex items-center gap-2 rounded-2xl bg-[#0b1e3a] px-5 py-2 text-4xl font-black tracking-[0.25em] text-[#facc15]"
              >
                {roomCode} {copied ? <Check size={22} className="text-[#4ade80]" /> : <Copy size={22} className="text-[#a8c3e8]" />}
              </button>
              <p className="mt-2 text-xs font-semibold text-[#a8c3e8]">
                මේ game එක යාළුවන්ට share කරලා, එයාලට මේ code එකෙන් join වෙන්න කියන්න (උපරිම 6 දෙනෙක්).
              </p>
            </div>

            {room?.status === "finished" && (
              <div className="mt-4 rounded-2xl bg-[#facc15]/15 px-4 py-3 text-center">
                <Trophy className="mx-auto text-[#facc15]" size={28} />
                <div className="text-lg font-black">Winner: {room.winnerName}</div>
                {room.isHost && (
                  <button type="button" onClick={() => backToLobby.mutate()}
                    className="mt-2 rounded-xl bg-[#38bdf8] px-4 py-2 font-black text-[#082f49]">
                    ආයෙත් match එකක්
                  </button>
                )}
              </div>
            )}

            <div className="mt-5 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-black"><Users size={18} /> Players</h2>
              <span className="rounded-full bg-[#0b1e3a] px-2.5 py-0.5 text-xs font-black text-[#a8c3e8]">
                {room?.players.length ?? 0}/6
              </span>
            </div>
            <ul className="mt-2 flex flex-col gap-2">
              {(room?.players ?? []).map((p) => (
                <li key={p.key} className="flex items-center gap-3 rounded-2xl bg-[#0b1e3a] px-3 py-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full text-base" style={{ background: p.color }} aria-hidden>🧑</span>
                  <span className="font-black">{p.name}{p.key === room?.myKey ? " (ඔයා)" : ""}</span>
                  {room && p.key === room.players[0]?.key && <Crown size={16} className="text-[#facc15]" aria-label="Host" />}
                  <span className="ml-auto text-xs font-bold text-[#a8c3e8]">💥 {p.kills}</span>
                </li>
              ))}
              {room && room.players.length < 6 && room.status !== "finished" && (
                <li className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-[#274a7d] px-3 py-2.5 text-[#a8c3e8]">
                  <Bot size={20} />
                  <span className="text-sm font-bold">ඉතුරු slots {6 - room.players.length} bots ලාගෙන් පිරෙනවා</span>
                </li>
              )}
            </ul>

            {reconnecting && <p className="mt-3 rounded-xl bg-[#facc15]/20 px-3 py-2 text-center text-sm font-bold text-[#fde68a]">Connection එක ආයෙත් හදනවා… ⏳</p>}
            {error && <p role="alert" className="mt-3 rounded-xl bg-[#fb4d6d]/20 px-3 py-2 text-sm font-bold text-[#fda4af]">{error}</p>}

            {room?.isHost && room.status === "lobby" && (
              <button
                type="button"
                disabled={start.isPending}
                onClick={() => start.mutate()}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#fb4d6d] py-4 text-2xl font-black shadow-[0_6px_0_#be123c] transition-transform active:translate-y-1 active:shadow-none disabled:opacity-60"
              >
                <Swords size={26} /> MATCH එක START කරන්න
              </button>
            )}
            {room && !room.isHost && room.status === "lobby" && (
              <p className="mt-5 rounded-2xl bg-[#0b1e3a] px-4 py-3 text-center font-bold text-[#a8c3e8]">
                Host match එක start කරනකන් ඉන්න… ⏳
              </p>
            )}

            {/* Lobby chat */}
            <div className="mt-5">
              <h3 className="text-sm font-black text-[#a8c3e8]">Chat 💬</h3>
              <div className="mt-2 flex max-h-36 flex-col gap-1 overflow-y-auto rounded-2xl bg-[#0b1e3a] p-3">
                {(room?.messages ?? []).slice(-8).map((m) => (
                  <div key={m.id} className="text-sm font-semibold">
                    {m.kind === "system"
                      ? <span className="text-[#facc15]">{m.text}</span>
                      : m.kind === "voice"
                        ? <span>🎤 <b>{m.name}</b> voice එකක් එව්වා</span>
                        : <span><b className="text-[#38bdf8]">{m.name}:</b> {m.text}</span>}
                  </div>
                ))}
                {(room?.messages.length ?? 0) === 0 && <div className="text-sm font-semibold text-[#5b7bab]">තවම messages නෑ. Hi කියන්න! 👋</div>}
              </div>
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => { e.preventDefault(); if (!chatText.trim()) { setError("Message එකක් ලියන්න ✏️"); return; } sendChat.mutate(chatText.trim()); }}
              >
                <input
                  aria-label="Chat message"
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  {...FIELDS.sendChat.text}
                  placeholder="Message එකක් ලියන්න…"
                  className="min-w-0 flex-1 rounded-2xl border-2 border-[#274a7d] bg-[#0b1e3a] px-4 py-2.5 font-bold text-white placeholder:text-[#5b7bab] focus:border-[#38bdf8] focus:outline-none"
                />
                <button type="submit" className="rounded-2xl bg-[#38bdf8] px-4 font-black text-[#082f49]">Send</button>
              </form>
            </div>

            <button
              type="button"
              onClick={() => leave.mutate()}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-white/10 py-3 font-black text-white active:bg-white/20"
            >
              <LogOut size={18} /> Room එකෙන් යන්න
            </button>
          </section>
        )}
      </main>
    </div>
  );
}
