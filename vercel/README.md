# Island Booyah — Vercel build

Static client (prebuilt from the Muse Space at `~/workspace/ts-spaces/online-game`)
plus `api/actions.js`, a serverless port of the Space's server actions.

Rooms/chat/voice/profiles are stored in-memory on the warm function instance,
so state resets on cold starts and is not shared across concurrent instances.
Durable account-detail backup (Upstash) and Google login are not wired up yet.
