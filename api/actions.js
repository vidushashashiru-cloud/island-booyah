// Island Booyah — Vercel serverless port of the Muse Space server actions.
//
// The client POSTs { action, args } to ./actions and expects { data } back
// (vercel.json rewrites /actions to this function).
//
// Storage is in-memory on the warm Node function instance (single region): rooms, chat, voice
// clips and profiles live only as long as the instance does, and concurrent
// instances do not share state. That is fine for casual play with bots or a
// few friends, but durable/shared storage (e.g. Upstash Redis) is the next
// step for reliable multiplayer and saved account details.

const BOT_NAMES = ["Kavindu", "Nimal", "Sahan", "Tharindu", "Chamara", "Ruwan"];
const BOT_COLORS = ["#38bdf8", "#4ade80", "#facc15", "#a78bfa", "#fb923c", "#f472b6"];
const MAX_PLAYERS = 6;

const store = (globalThis.__booyahStore ??= {
  profiles: new Map(), // guestId -> {name,color,wins,kills,matches}
  rooms: new Map(), // code -> room
  msgSeq: 0,
});

function makeCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}
function makePublicId() {
  return `p-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
}
const clampStr = (v, max) => String(v ?? "").slice(0, max);

function upsertProfile(guestId, name, color) {
  const p = store.profiles.get(guestId) ?? { name, color, wins: 0, kills: 0, matches: 0 };
  p.name = name; p.color = color;
  store.profiles.set(guestId, p);
}
function addMessage(room, playerKey, name, kind, text, voiceUrl = null) {
  room.messages.push({
    id: ++store.msgSeq, playerKey, name, kind, text, voiceUrl,
    at: new Date().toISOString(),
  });
  if (room.messages.length > 60) room.messages.splice(0, room.messages.length - 60);
}
function roomState(room, guestId) {
  const me = room.players.find((p) => p.playerKey === guestId);
  if (!me) return null;
  return {
    code: room.code,
    status: room.status,
    isHost: room.hostKey === guestId,
    startedAt: room.startedAt,
    winnerName: room.winnerName,
    myKey: me.publicId,
    players: room.players.map((p) => ({
      key: p.publicId, name: p.name, color: p.color,
      x: p.x, z: p.z, ry: p.ry, hp: p.hp,
      alive: p.alive, kills: p.kills, lastSeenMs: p.lastSeenMs,
    })),
    bots: room.bots,
    messages: room.messages.slice(-30).map((m) => ({
      id: m.id, name: m.name, kind: m.kind, text: m.text,
      mine: m.playerKey === guestId, voiceUrl: m.voiceUrl, at: m.at,
    })),
  };
}
const getRoom = (args) => store.rooms.get(clampStr(args.code, 8).trim().toUpperCase()) ?? null;
const member = (room, guestId) => room?.players.find((p) => p.playerKey === guestId) ?? null;

const actions = {
  getProfile(args) {
    const p = store.profiles.get(args.guestId);
    if (!p) return { profile: null };
    // Level/XP: +20/match, +10/kill, +50/win; 100 XP per level.
    const xp = p.matches * 20 + p.kills * 10 + p.wins * 50;
    return { profile: { name: p.name, color: p.color, wins: p.wins, kills: p.kills, matches: p.matches, xp, level: Math.floor(xp / 100) + 1, xpInLevel: xp % 100, xpForNextLevel: 100 } };
  },

  createRoom(args) {
    const name = clampStr(args.name, 20).trim() || "Player";
    const color = clampStr(args.color, 9) || "#fb4d6d";
    upsertProfile(args.guestId, name, color);
    let code = makeCode();
    while (store.rooms.has(code)) code = makeCode();
    store.rooms.set(code, {
      code, hostKey: args.guestId, status: "lobby",
      startedAt: null, winnerName: null, bots: [], messages: [],
      players: [{
        playerKey: args.guestId, publicId: makePublicId(), name, color,
        x: 0, z: 0, ry: 0, hp: 100, alive: true, kills: 0, lastSeenMs: Date.now(),
      }],
    });
    return { code };
  },

  joinRoom(args) {
    const room = getRoom(args);
    if (!room) return { ok: false, error: "Room එක හම්බවුණේ නෑ. Code එක check කරන්න." };
    const name = clampStr(args.name, 20).trim() || "Player";
    const color = clampStr(args.color, 9) || "#fb4d6d";
    const existing = member(room, args.guestId);
    if (!existing && room.players.length >= MAX_PLAYERS) return { ok: false, error: "Room එක full (6/6)." };
    if (!existing && room.status === "playing") return { ok: false, error: "Match එක පටන් අරන්. ඊළඟ එකට join වෙන්න." };
    upsertProfile(args.guestId, name, color);
    if (existing) {
      existing.name = name; existing.color = color; existing.lastSeenMs = Date.now();
    } else {
      room.players.push({
        playerKey: args.guestId, publicId: makePublicId(), name, color,
        x: 0, z: 0, ry: 0, hp: 100, alive: true, kills: 0, lastSeenMs: Date.now(),
      });
    }
    return { ok: true, error: null };
  },

  getRoom(args) {
    const room = getRoom(args);
    return { room: room ? roomState(room, args.guestId) : null };
  },

  startMatch(args) {
    const room = getRoom(args);
    if (!room) return { ok: false, error: "Room එක නෑ." };
    if (room.hostKey !== args.guestId) return { ok: false, error: "Host ට විතරයි start කරන්න පුළුවන්." };
    const total = MAX_PLAYERS;
    room.players.forEach((p, i) => {
      const a = (i / total) * Math.PI * 2;
      Object.assign(p, {
        x: Math.cos(a) * 42, z: Math.sin(a) * 42,
        ry: Math.atan2(-Math.cos(a), -Math.sin(a)),
        hp: 100, alive: true, kills: 0, lastSeenMs: Date.now(),
      });
    });
    room.bots = [];
    for (let i = room.players.length; i < total; i++) {
      const a = (i / total) * Math.PI * 2;
      room.bots.push({
        key: `bot:${i}`, name: BOT_NAMES[i % BOT_NAMES.length],
        color: BOT_COLORS[i % BOT_COLORS.length],
        x: Math.cos(a) * 42, z: Math.sin(a) * 42,
        ry: Math.atan2(-Math.cos(a), -Math.sin(a)),
        hp: 100, alive: true, kills: 0,
      });
    }
    room.status = "playing";
    room.startedAt = Date.now();
    room.winnerName = null;
    addMessage(room, "system", "Game", "system",
      "Match එක පටන් ගත්තා! අන්තිමට ඉතුරු වෙන කෙනා win කරනවා 🏆");
    return { ok: true, error: null };
  },

  syncState(args) {
    const room = getRoom(args);
    const me = member(room, args.guestId);
    if (!me) return { ok: false };
    Object.assign(me, {
      x: Number(args.x) || 0, z: Number(args.z) || 0, ry: Number(args.ry) || 0,
      hp: Math.max(0, Math.min(100, Math.round(Number(args.hp) || 0))),
      alive: !!args.alive, lastSeenMs: Date.now(),
    });
    if (Array.isArray(args.bots) && room.hostKey === args.guestId && room.status === "playing") {
      room.bots = args.bots.slice(0, 6).map((b) => {
        const s = room.bots.find((x) => x.key === b.key);
        if (!s) return b;
        const hp = Math.min(b.hp, s.hp);
        return { ...b, hp, alive: b.alive && hp > 0, kills: Math.max(b.kills, s.kills) };
      });
    }
    return { ok: true };
  },

  reportHit(args) {
    const room = getRoom(args);
    if (!room || room.status !== "playing") return { ok: false, killed: false };
    const shooter = member(room, args.guestId);
    if (!shooter) return { ok: false, killed: false };
    const damage = Math.max(1, Math.min(60, Math.round(Number(args.damage) || 0)));
    let shooterName = shooter.name;
    if (args.viaBotKey) {
      shooterName = room.bots.find((b) => b.key === args.viaBotKey)?.name ?? shooterName;
    }
    let killed = false, targetName = "";
    if (String(args.targetKey).startsWith("bot:")) {
      const bot = room.bots.find((b) => b.key === args.targetKey);
      if (!bot || !bot.alive) return { ok: false, killed: false };
      bot.hp = Math.max(0, bot.hp - damage);
      targetName = bot.name;
      if (bot.hp <= 0) { bot.alive = false; killed = true; }
    } else {
      const target = room.players.find((p) => p.publicId === args.targetKey);
      if (!target || !target.alive) return { ok: false, killed: false };
      target.hp = Math.max(0, target.hp - damage);
      targetName = target.name;
      if (target.hp <= 0) { target.alive = false; killed = true; }
    }
    if (killed) {
      if (args.viaBotKey) {
        const bot = room.bots.find((b) => b.key === args.viaBotKey);
        if (bot) bot.kills += 1;
      } else {
        shooter.kills += 1;
      }
      addMessage(room, "system", "Game", "system",
        `💥 ${shooterName} → ${targetName} eliminate කළා!`);
    }
    return { ok: true, killed };
  },

  finishMatch(args) {
    const room = getRoom(args);
    if (!room || room.status !== "playing") return { ok: false };
    if (!member(room, args.guestId)) return { ok: false };
    room.status = "finished";
    room.winnerName = clampStr(args.winnerName, 24);
    for (const p of room.players) {
      upsertProfile(p.playerKey, p.name, p.color);
      const prof = store.profiles.get(p.playerKey);
      prof.matches += 1;
      prof.kills += p.kills;
      if (p.publicId === args.winnerKey) prof.wins += 1;
    }
    addMessage(room, "system", "Game", "system", `🏆 Winner: ${room.winnerName}! Booyah!`);
    return { ok: true };
  },

  backToLobby(args) {
    const room = getRoom(args);
    if (!room || room.hostKey !== args.guestId) return { ok: false };
    room.status = "lobby"; room.startedAt = null; room.winnerName = null; room.bots = [];
    room.players.forEach((p) => Object.assign(p, { hp: 100, alive: true, kills: 0 }));
    return { ok: true };
  },

  sendChat(args) {
    const room = getRoom(args);
    const me = member(room, args.guestId);
    const text = clampStr(args.text, 120).trim();
    if (!me || !text) return { ok: false };
    addMessage(room, args.guestId, me.name, "chat", text);
    return { ok: true };
  },

  sendVoice(args) {
    const room = getRoom(args);
    const me = member(room, args.guestId);
    if (!me) return { ok: false };
    const data = clampStr(args.dataBase64, 900_000);
    if (data.length < 100) return { ok: false };
    const mime = clampStr(args.mimeType, 60) || "audio/webm";
    addMessage(room, args.guestId, me.name, "voice", "", `data:${mime};base64,${data}`);
    return { ok: true };
  },

  leaveRoom(args) {
    const room = getRoom(args);
    if (!room) return { ok: true };
    room.players = room.players.filter((p) => p.playerKey !== args.guestId);
    if (room.hostKey === args.guestId && room.players[0]) {
      room.hostKey = room.players[0].playerKey;
    }
    if (room.players.length === 0) store.rooms.delete(room.code);
    return { ok: true };
  },
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "method not allowed" });
    return;
  }
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body ?? {});
    const fn = actions[body.action];
    if (!fn) {
      res.status(400).json({ error: `unknown action ${body.action}` });
      return;
    }
    const args = body.args ?? {};
    if (typeof args.guestId !== "string" || args.guestId.length < 4 || args.guestId.length > 64) {
      res.status(400).json({ error: "bad guestId" });
      return;
    }
    res.status(200).json({ data: fn(args) });
  } catch (err) {
    res.status(500).json({ error: String(err?.message ?? err) });
  }
}
