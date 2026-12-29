DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#fb4d6d',
  wins INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  matches INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE rooms (
  code TEXT PRIMARY KEY,
  host_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'lobby',
  started_at INTEGER,
  winner_name TEXT,
  bots_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL,
  player_key TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#fb4d6d',
  x REAL NOT NULL DEFAULT 0,
  z REAL NOT NULL DEFAULT 0,
  ry REAL NOT NULL DEFAULT 0,
  hp INTEGER NOT NULL DEFAULT 100,
  alive INTEGER NOT NULL DEFAULT 1,
  kills INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX players_room_key ON players (room_code, player_key);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL,
  player_key TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'chat',
  text TEXT NOT NULL DEFAULT '',
  blob_key TEXT,
  created_at INTEGER NOT NULL
);
