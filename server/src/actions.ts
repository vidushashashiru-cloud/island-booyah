import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, desc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";

const guestId = z.string().min(4).max(64);
const code = z.string().trim().min(4).max(8);
const botSchema = z.object({
  key: z.string().max(16),
  name: z.string().max(24),
  color: z.string().max(9),
  x: z.number(), z: z.number(), ry: z.number(),
  hp: z.number().int().min(0).max(100),
  alive: z.boolean(),
  kills: z.number().int().min(0).max(99),
});
type Bot = z.infer<typeof botSchema>;

const BOT_NAMES = ["Kavindu", "Nimal", "Sahan", "Tharindu", "Chamara", "Ruwan"];
const BOT_COLORS = ["#38bdf8", "#4ade80", "#facc15", "#a78bfa", "#fb923c", "#f472b6"];
const MAX_PLAYERS = 6;

// Level/XP system, derived from saved stats so no migration is needed:
// +20 XP per match, +10 XP per kill, +50 XP per win; 100 XP per level.
export function levelForStats(wins: number, kills: number, matches: number) {
  const xp = matches * 20 + kills * 10 + wins * 50;
  return { xp, level: Math.floor(xp / 100) + 1, xpInLevel: xp % 100, xpForNextLevel: 100 };
}

// Identity comes from the verified viewer; the guest id only names
// share-link guests who have no verified identity.
function playerKey(ctx: Ctx, guest: string): string {
  const v = ctx.viewer;
  if (v?.source === "peer") return `peer:${v.museId}`;
  if (v?.source === "local") {
    if (v.onBehalfOf) return `peer:${v.onBehalfOf.museId}`;
    return `owner:${v.userId}`;
  }
  return `guest:${guest}`;
}

function makeCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function makePublicId(): string {
  return `p-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
}

async function memberRow(ctx: Ctx, roomCode: string, guest: string) {
  const db = ctx.db<typeof schema>();
  const key = playerKey(ctx, guest);
  const [row] = await db.select().from(schema.players)
    .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.playerKey, key)));
  return row ?? null;
}

async function upsertProfile(ctx: Ctx, key: string, name: string, color: string) {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.profiles)
    .values({ id: key, name, color })
    .onConflictDoUpdate({ target: schema.profiles.id, set: { name, color, updatedAt: new Date() } });
}

async function roomState(ctx: Ctx, roomCode: string, guest: string) {
  const db = ctx.db<typeof schema>();
  const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
  if (!room) return null;
  const rows = await db.select().from(schema.players).where(eq(schema.players.roomCode, roomCode));
  const meKey = playerKey(ctx, guest);
  if (!rows.some((p) => p.playerKey === meKey)) return null;
  const msgs = await db.select().from(schema.messages)
    .where(eq(schema.messages.roomCode, roomCode))
    .orderBy(desc(schema.messages.id)).limit(30);
  const me = meKey;
  const myRow = rows.find((p) => p.playerKey === me);
  let bots: Bot[] = [];
  try { bots = z.array(botSchema).parse(JSON.parse(room.botsJson)); } catch { bots = []; }
  const messages = await Promise.all(msgs.reverse().map(async (m) => ({
    id: m.id, name: m.name, kind: m.kind, text: m.text,
    mine: m.playerKey === me,
    voiceUrl: m.blobKey ? await ctx.blobs.getUrl(m.blobKey).catch(() => null) : null,
    at: m.createdAt.toISOString(),
  })));
  return {
    code: room.code,
    status: room.status,
    isHost: room.hostKey === me,
    startedAt: room.startedAt ? room.startedAt.getTime() : null,
    winnerName: room.winnerName,
    myKey: myRow?.publicId ?? "",
    players: rows.map((p) => ({
      key: p.publicId, name: p.name, color: p.color,
      x: p.x, z: p.z, ry: p.ry, hp: p.hp,
      alive: p.alive === 1, kills: p.kills,
      lastSeenMs: p.lastSeen.getTime(),
    })),
    bots,
    messages,
  };
}

const roomResponse = z.object({
  room: z.object({
    code: z.string(),
    status: z.enum(["lobby", "playing", "finished"]),
    isHost: z.boolean(),
    startedAt: z.number().nullable(),
    winnerName: z.string().nullable(),
    myKey: z.string(),
    players: z.array(z.object({
      key: z.string(), name: z.string(), color: z.string(),
      x: z.number(), z: z.number(), ry: z.number(), hp: z.number(),
      alive: z.boolean(), kills: z.number(), lastSeenMs: z.number(),
    })),
    bots: z.array(botSchema),
    messages: z.array(z.object({
      id: z.number(), name: z.string(),
      kind: z.enum(["chat", "voice", "system"]),
      text: z.string(), mine: z.boolean(),
      voiceUrl: z.string().nullable(), at: z.string(),
    })),
  }).nullable(),
});

export const Actions = {
  getProfile: defineAction({
    description: "Returns the player's saved profile and stats, if any.",
    request: z.object({ guestId }),
    response: z.object({
      profile: z.object({
        name: z.string(), color: z.string(),
        wins: z.number(), kills: z.number(), matches: z.number(),
        xp: z.number(), level: z.number(),
        xpInLevel: z.number(), xpForNextLevel: z.number(),
      }).nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.profiles)
        .where(eq(schema.profiles.id, playerKey(ctx, args.guestId)));
      return { profile: row ? { name: row.name, color: row.color, wins: row.wins, kills: row.kills, matches: row.matches, ...levelForStats(row.wins, row.kills, row.matches) } : null };
    },
  }),

  createRoom: defineAction({
    description: "Creates a new game room for up to 6 players and returns its join code.",
    request: z.object({ guestId, name: z.string().trim().min(1).max(20), color: z.string().max(9) }),
    response: z.object({ code: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const key = playerKey(ctx, args.guestId);
      await upsertProfile(ctx, key, args.name, args.color);
      let roomCode = makeCode();
      for (let i = 0; i < 5; i++) {
        const [exists] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
        if (!exists) break;
        roomCode = makeCode();
      }
      await db.insert(schema.rooms).values({ code: roomCode, hostKey: key });
      await db.insert(schema.players).values({ roomCode, playerKey: key, publicId: makePublicId(), name: args.name, color: args.color });
      ctx.invalidateQueries();
      return { code: roomCode };
    },
  }),

  joinRoom: defineAction({
    description: "Joins an existing room by code; fails when the room is full or already playing.",
    request: z.object({ guestId, code, name: z.string().trim().min(1).max(20), color: z.string().max(9) }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
      if (!room) return { ok: false, error: "Room එක හම්බවුණේ නෑ. Code එක check කරන්න." };
      const key = playerKey(ctx, args.guestId);
      const rows = await db.select().from(schema.players).where(eq(schema.players.roomCode, roomCode));
      const already = rows.some((p) => p.playerKey === key);
      if (!already && rows.length >= MAX_PLAYERS) return { ok: false, error: "Room එක full (6/6)." };
      if (!already && room.status === "playing") return { ok: false, error: "Match එක පටන් අරන්. ඊළඟ එකට join වෙන්න." };
      await upsertProfile(ctx, key, args.name, args.color);
      if (already) {
        await db.update(schema.players).set({ name: args.name, color: args.color, lastSeen: new Date() })
          .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.playerKey, key)));
      } else {
        await db.insert(schema.players).values({ roomCode, playerKey: key, publicId: makePublicId(), name: args.name, color: args.color });
      }
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  getRoom: defineAction({
    description: "Returns the full room state: players, bots, status and recent chat/voice messages.",
    request: z.object({ guestId, code }),
    response: roomResponse,
    async handler(ctx, args) {
      return { room: await roomState(ctx, args.code.toUpperCase(), args.guestId) };
    },
  }),

  startMatch: defineAction({
    description: "Host starts the match; bots fill the empty slots up to 6 fighters.",
    request: z.object({ guestId, code }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
      if (!room) return { ok: false, error: "Room එක නෑ." };
      if (room.hostKey !== playerKey(ctx, args.guestId)) return { ok: false, error: "Host ට විතරයි start කරන්න පුළුවන්." };
      const rows = await db.select().from(schema.players).where(eq(schema.players.roomCode, roomCode));
      const total = MAX_PLAYERS;
      // Spawn ring around the island.
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]; if (!row) continue;
        const a = (i / total) * Math.PI * 2;
        await db.update(schema.players)
          .set({ x: Math.cos(a) * 42, z: Math.sin(a) * 42, ry: Math.atan2(-Math.cos(a), -Math.sin(a)), hp: 100, alive: 1, kills: 0, lastSeen: new Date() })
          .where(eq(schema.players.id, row.id));
      }
      const bots: Bot[] = [];
      for (let i = rows.length; i < total; i++) {
        const a = (i / total) * Math.PI * 2;
        bots.push({
          key: `bot:${i}`, name: BOT_NAMES[i % BOT_NAMES.length] ?? "Bot",
          color: BOT_COLORS[i % BOT_COLORS.length] ?? "#38bdf8",
          x: Math.cos(a) * 42, z: Math.sin(a) * 42, ry: Math.atan2(-Math.cos(a), -Math.sin(a)),
          hp: 100, alive: true, kills: 0,
        });
      }
      await db.update(schema.rooms)
        .set({ status: "playing", startedAt: new Date(), winnerName: null, botsJson: JSON.stringify(bots) })
        .where(eq(schema.rooms.code, roomCode));
      await db.insert(schema.messages).values({
        roomCode, playerKey: "system", name: "Game", kind: "system",
        text: "Match එක පටන් ගත්තා! අන්තිමට ඉතුරු වෙන කෙනා win කරනවා 🏆",
      });
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  syncState: defineAction({
    description: "Syncs the caller's position/health; the host also syncs bot positions.",
    request: z.object({
      guestId, code,
      x: z.number(), z: z.number(), ry: z.number(),
      hp: z.number().int().min(0).max(100),
      alive: z.boolean(),
      bots: z.array(botSchema).max(6).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const key = playerKey(ctx, args.guestId);
      if (!(await memberRow(ctx, roomCode, args.guestId))) return { ok: false };
      await db.update(schema.players)
        .set({ x: args.x, z: args.z, ry: args.ry, hp: args.hp, alive: args.alive ? 1 : 0, lastSeen: new Date() })
        .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.playerKey, key)));
      if (args.bots) {
        const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
        if (room && room.hostKey === key && room.status === "playing") {
          // Keep server-side bot hp/kills (hits from other players land there);
          // the host owns bot positions and deaths it simulated.
          let stored: Bot[] = [];
          try { stored = z.array(botSchema).parse(JSON.parse(room.botsJson)); } catch { stored = []; }
          const merged = args.bots.map((b) => {
            const s = stored.find((x) => x.key === b.key);
            if (!s) return b;
            const hp = Math.min(b.hp, s.hp);
            return { ...b, hp, alive: b.alive && hp > 0, kills: Math.max(b.kills, s.kills) };
          });
          await db.update(schema.rooms).set({ botsJson: JSON.stringify(merged) })
            .where(eq(schema.rooms.code, roomCode));
        }
      }
      return { ok: true };
    },
  }),

  reportHit: defineAction({
    description: "Applies shot damage to a target player or bot and credits kills.",
    request: z.object({
      guestId, code,
      targetKey: z.string().max(80),
      damage: z.number().int().min(1).max(60),
      viaBotKey: z.string().max(16).optional(),
    }),
    response: z.object({ ok: z.boolean(), killed: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const key = playerKey(ctx, args.guestId);
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
      if (!room || room.status !== "playing") return { ok: false, killed: false };
      if (!(await memberRow(ctx, roomCode, args.guestId))) return { ok: false, killed: false };
      const [shooter] = await db.select().from(schema.players)
        .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.playerKey, key)));
      let shooterName = shooter?.name ?? "Someone";
      if (args.viaBotKey) {
        try {
          const bots = z.array(botSchema).parse(JSON.parse(room.botsJson));
          shooterName = bots.find((b) => b.key === args.viaBotKey)?.name ?? shooterName;
        } catch { /* keep player name */ }
      }
      let killed = false;
      let targetName = "";
      if (args.targetKey.startsWith("bot:")) {
        let bots: Bot[] = [];
        try { bots = z.array(botSchema).parse(JSON.parse(room.botsJson)); } catch { bots = []; }
        const bot = bots.find((b) => b.key === args.targetKey);
        if (!bot || !bot.alive) return { ok: false, killed: false };
        bot.hp = Math.max(0, bot.hp - args.damage);
        targetName = bot.name;
        if (bot.hp <= 0) { bot.alive = false; killed = true; }
        await db.update(schema.rooms).set({ botsJson: JSON.stringify(bots) })
          .where(eq(schema.rooms.code, roomCode));
      } else {
        const [target] = await db.select().from(schema.players)
          .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.publicId, args.targetKey)));
        if (!target || target.alive !== 1) return { ok: false, killed: false };
        const hp = Math.max(0, target.hp - args.damage);
        targetName = target.name;
        if (hp <= 0) killed = true;
        await db.update(schema.players).set({ hp, alive: hp > 0 ? 1 : 0 })
          .where(eq(schema.players.id, target.id));
      }
      if (killed) {
        if (args.viaBotKey) {
          try {
            const bots = z.array(botSchema).parse(JSON.parse(room.botsJson));
            const bot = bots.find((b) => b.key === args.viaBotKey);
            if (bot) {
              bot.kills += 1;
              await db.update(schema.rooms).set({ botsJson: JSON.stringify(bots) })
                .where(eq(schema.rooms.code, roomCode));
            }
          } catch { /* ignore */ }
        } else if (shooter) {
          await db.update(schema.players).set({ kills: shooter.kills + 1 })
            .where(eq(schema.players.id, shooter.id));
        }
        await db.insert(schema.messages).values({
          roomCode, playerKey: "system", name: "Game", kind: "system",
          text: `💥 ${shooterName} → ${targetName} eliminate කළා!`,
        });
        ctx.invalidateQueries();
      }
      return { ok: true, killed };
    },
  }),

  finishMatch: defineAction({
    description: "Ends the match, records the winner and updates everyone's saved stats once.",
    request: z.object({ guestId, code, winnerKey: z.string().max(80), winnerName: z.string().max(24) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
      if (!room || room.status !== "playing") return { ok: false };
      if (!(await memberRow(ctx, roomCode, args.guestId))) return { ok: false };
      await db.update(schema.rooms)
        .set({ status: "finished", winnerName: args.winnerName })
        .where(eq(schema.rooms.code, roomCode));
      const rows = await db.select().from(schema.players).where(eq(schema.players.roomCode, roomCode));
      for (const p of rows) {
        await db.insert(schema.profiles)
          .values({ id: p.playerKey, name: p.name, color: p.color })
          .onConflictDoNothing();
        await db.update(schema.profiles).set({
          matches: sql`${schema.profiles.matches} + 1`,
          kills: sql`${schema.profiles.kills} + ${p.kills}`,
          wins: sql`${schema.profiles.wins} + ${p.publicId === args.winnerKey ? 1 : 0}`,
          updatedAt: new Date(),
        }).where(eq(schema.profiles.id, p.playerKey));
      }
      await db.insert(schema.messages).values({
        roomCode, playerKey: "system", name: "Game", kind: "system",
        text: `🏆 Winner: ${args.winnerName}! Booyah!`,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  backToLobby: defineAction({
    description: "Host returns a finished room to the lobby for another match.",
    request: z.object({ guestId, code }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
      if (!room || room.hostKey !== playerKey(ctx, args.guestId)) return { ok: false };
      await db.update(schema.rooms)
        .set({ status: "lobby", startedAt: null, winnerName: null, botsJson: "[]" })
        .where(eq(schema.rooms.code, roomCode));
      await db.update(schema.players).set({ hp: 100, alive: 1, kills: 0 })
        .where(eq(schema.players.roomCode, roomCode));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  sendChat: defineAction({
    description: "Sends a quick-chat text message to the room.",
    request: z.object({ guestId, code, text: z.string().trim().min(1).max(120) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const key = playerKey(ctx, args.guestId);
      const [me] = await db.select().from(schema.players)
        .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.playerKey, key)));
      if (!me) return { ok: false };
      await db.insert(schema.messages).values({
        roomCode, playerKey: key, name: me.name, kind: "chat", text: args.text,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  sendVoice: defineAction({
    description: "Sends a short push-to-talk voice clip to the room.",
    request: z.object({
      guestId, code,
      dataBase64: z.string().min(100).max(900_000),
      mimeType: z.string().max(60),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const key = playerKey(ctx, args.guestId);
      const [me] = await db.select().from(schema.players)
        .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.playerKey, key)));
      if (!me) return { ok: false };
      const bytes = Uint8Array.from(atob(args.dataBase64), (c) => c.charCodeAt(0));
      const blobKey = `voice/${roomCode}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType || "audio/webm" });
      await db.insert(schema.messages).values({
        roomCode, playerKey: key, name: me.name, kind: "voice", text: "", blobKey,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  leaveRoom: defineAction({
    description: "Leaves the room; the host role passes to another player if needed.",
    request: z.object({ guestId, code }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const roomCode = args.code.toUpperCase();
      const key = playerKey(ctx, args.guestId);
      await db.delete(schema.players)
        .where(and(eq(schema.players.roomCode, roomCode), eq(schema.players.playerKey, key)));
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, roomCode));
      if (room && room.hostKey === key) {
        const rest = await db.select().from(schema.players).where(eq(schema.players.roomCode, roomCode));
        const next = rest[0];
        if (next) {
          await db.update(schema.rooms).set({ hostKey: next.playerKey })
            .where(eq(schema.rooms.code, roomCode));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
