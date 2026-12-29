import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  color: text("color").notNull().default("#fb4d6d"),
  wins: integer("wins").notNull().default(0),
  kills: integer("kills").notNull().default(0),
  matches: integer("matches").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const rooms = sqliteTable("rooms", {
  code: text("code").primaryKey(),
  hostKey: text("host_key").notNull(),
  status: text("status", { enum: ["lobby", "playing", "finished"] }).notNull().default("lobby"),
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  winnerName: text("winner_name"),
  botsJson: text("bots_json").notNull().default("[]"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const players = sqliteTable(
  "players",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    roomCode: text("room_code").notNull(),
    playerKey: text("player_key").notNull(),
    publicId: text("public_id").notNull().default(""),
    name: text("name").notNull(),
    color: text("color").notNull().default("#fb4d6d"),
    x: real("x").notNull().default(0),
    z: real("z").notNull().default(0),
    ry: real("ry").notNull().default(0),
    hp: integer("hp").notNull().default(100),
    alive: integer("alive").notNull().default(1),
    kills: integer("kills").notNull().default(0),
    lastSeen: integer("last_seen", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("players_room_key").on(t.roomCode, t.playerKey)],
);

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomCode: text("room_code").notNull(),
  playerKey: text("player_key").notNull(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["chat", "voice", "system"] }).notNull().default("chat"),
  text: text("text").notNull().default(""),
  blobKey: text("blob_key"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
