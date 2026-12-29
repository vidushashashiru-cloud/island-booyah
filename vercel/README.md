# Island Booyah — Vercel build

Static client (prebuilt from the Muse Space at `~/workspace/ts-spaces/online-game`)
plus `api/actions.js`, a serverless port of the Space's server actions.

Rooms/chat/voice/profiles are persisted as JSON in a private Vercel Blob
store (`island-booyah-store`, `BLOB_READ_WRITE_TOKEN` env on the project),
so all function instances share the same state and rooms survive cold
starts. (The earlier in-memory store lost rooms across instances, kicking
2-player rooms back to the lobby.) Google login is not wired up yet.
