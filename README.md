# Connect Games Server

Real-time multiplayer backend for **[Basic Games](https://github.com/Mik00000/basic_games)**, built with TypeScript, Express, and Socket.io.

## Features

- **Room & Session Management:** Create, join, rejoin, and gracefully disconnect from game rooms with active session tracking (`RoomManager`, `SessionManager`).
- **Multiplayer Games:** Typed game handlers for Chess (`src/games/Chess.ts`) and Connect Four (`src/games/ConnectFour.ts`) registered via `GameRegistry`, including move undo/redo and voting.
- **Role Permissions & Chat:** In-room chat (`ChatManager`) and configurable role permissions (`roleManager`).
- **Event Rate Limiting:** Per-category Socket.io rate limiters (`general`, `chat`, `gameMove`, `roomOperations`, `playerData`) backed by `rate-limiter-flexible`.
- **Health & Lifecycle:** `/health` endpoint, periodic memory/connection stats logging, and graceful `SIGTERM`/`SIGINT` shutdown.

## Tech Stack

- **Runtime:** Node.js (TypeScript, ESM)
- **Server:** Express 4, Socket.io 4, CORS
- **Protection:** `rate-limiter-flexible`, custom validation & security helpers

## Project Structure

```text
src/
├── index.ts              # Express + Socket.io entrypoint, event handlers, graceful shutdown
├── games/                # Chess, ConnectFour, GameRegistry
├── managers/             # RoomManager, ChatManager
├── middleware/           # Socket event rate limiters
├── types/                # Typed ClientToServer / ServerToClient event contracts
└── utils/                # sessionManager, roleManager, security, validation
```

## Run Locally

```bash
npm install
npm run dev
```

The server starts on `process.env.PORT` (default `3001`).

Build and start the compiled bundle:

```bash
npm run build
node dist/index.js
```

> **Note:** In `src/index.ts`, the production CORS origin is currently a placeholder (`https://yourdomain.com`). Update it to your deployed frontend domain before running with `NODE_ENV=production`.
