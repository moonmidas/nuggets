# Nuggets
A personal AI assistant that remembers. Nuggets combines holographic memory with a multi-channel messaging gateway so your AI actually learns from conversations — facts recalled often get promoted to permanent memory, and everything persists across restarts.
![Logo](https://github.com/NeoVertex1/nuggets/blob/d180ee6df491d2db741eed0bf254ba917a4c12e2/images/Gemini_Generated_Image_mgaktymgaktymgak.png)

## Why Nuggets?

LLM agents forget everything between sessions. RAG systems fix this but need vector databases, embedding APIs, and infrastructure. Nuggets takes a different approach:

- **Holographic memory** — facts are stored as superposed complex-valued vectors using Holographic Reduced Representations (HRR). Recall is algebraic, sub-millisecond, and runs locally with zero external dependencies.
- **Self-improving** — when a fact is recalled 3+ times across sessions, it gets promoted to permanent context. The agent gets faster and cheaper over time.
- **Proactive** — the assistant doesn't just respond. It checks in periodically, runs scheduled tasks, and sends reminders — all through the same Telegram, WhatsApp, or Discord chat.

Think of it as an AI that lives in your pocket, remembers what matters, and reaches out when it has something useful to say.

## What's Inside

### Holographic Memory Engine (`src/nuggets/`)

The core of the system. Pure TypeScript, zero dependencies.

Each "nugget" is a topic-scoped memory (e.g., `learnings`, `preferences`, `project`). Facts are key-value pairs compressed into a fixed-size complex vector via HRR binding. Multiple facts superpose into one mathematical object but remain individually retrievable.

- **remember** — bind a key-value pair into the holographic vector
- **recall** — unbind a query and decode via cosine similarity (~1ms)
- **forget** — subtract a binding from the superposition
- **promote** — facts recalled 3+ times get written to `MEMORY.md` for permanent context

Storage is a simple JSON file per nugget at `~/.nuggets/`. Vectors are never serialized — they're rebuilt deterministically from a seeded PRNG, so the files stay tiny.

### Messaging Gateway (`src/gateway/`)

A multi-channel message router that connects your AI to Telegram, WhatsApp, and Discord.

- **Backend abstraction** — switch between Pi, Codex, or a direct local-model backend from `.env`
- **Session pool** — one agent session per user, reused across messages, reaped after 5 min idle
- **Multiple runtimes** — Pi uses JSONL RPC, Codex uses `codex exec` / `exec resume`, local models use OpenAI-compatible chat completions
- **Message queue** — serializes concurrent messages per user to prevent race conditions
- **Strict channel routing** — messages are routed by explicit platform-scoped conversation IDs, so unallowlisted messages never hit the agent by accident
- **Heartbeat** — checks in every 30 min during waking hours. If there's nothing to say, it stays quiet
- **Cron scheduler** — 5-field cron expressions for recurring messages, reminders, and one-shot timers
- **Quiet hours** — no proactive messages between 10 PM and 8 AM (configurable)

### Pi Extensions (`.pi/extensions/`)

Hooks into the Pi agent lifecycle:

- **nuggets.ts** — gives Pi a `nuggets` tool for remember/recall/forget, auto-captures file paths and user preferences from conversation, injects memory into system prompt
- **proactive.ts** — gives Pi a `schedule` tool so it can create reminders and recurring tasks on its own

## Setup

### Prerequisites

- Node.js 18+
- Node.js 22+ if you want zero-dependency Discord support
- One agent backend:
  - [Pi](https://github.com/mariozechner/pi) if you want Pi support. Install globally:
  ```bash
  npm install -g @mariozechner/pi-coding-agent
  ```
  - [Codex CLI](https://developers.openai.com/codex/cli) if you want Codex support
  - A local OpenAI-compatible server if you want direct local models (`ollama` or `mlx_lm.server`)
- Provider credentials only for the backend that needs them:
  - An [Anthropic API key](https://console.anthropic.com/) for Pi + Anthropic (the Max plan does **not** work — Anthropic blocked third-party OAuth in Jan 2026)
  - A ChatGPT Plus or Pro login if you want Pi + Codex OAuth
  - Codex login if using Codex remotely
- A Telegram bot token (from [@BotFather](https://t.me/BotFather))
- Your Telegram chat ID (from [@userinfobot](https://t.me/userinfobot))
- A Discord bot token and your Discord user ID if you want Discord support

### Quick Start

```bash
git clone https://github.com/NeoVertex1/nuggets.git
cd nuggets
npm install
npm run setup
npm run dev
```

If you plan to use Pi, install it first with `npm install -g @mariozechner/pi-coding-agent`.

### Setup Wizard

`npm run setup` now asks which backend you want:

```
  Nuggets Setup Wizard
  ====================

  ── Agent Backend ───────────────────────────────────

  Choose an agent backend: pi, codex, or local:
  Backend: codex

  ── Codex Backend ───────────────────────────────────

  Use Codex remotely or against local Ollama? (remote/ollama):
  Mode: ollama

  Local Ollama model ID (for example qwen3.5:9b):
  Model: qwen3.5:9b

  ── Telegram (optional) ──────────────────────────────

  Create a bot via @BotFather on Telegram, paste the token:
  Bot token: 123456789:AAF...

  Send /start to @userinfobot on Telegram to get your chat ID:
  Chat ID: 987654321

  ── WhatsApp (optional) ──────────────────────────────

  Your JID (e.g. 1234567890@s.whatsapp.net) — press Enter to skip:
  WhatsApp JID:

  ── Discord (optional) ───────────────────────────────

  Create a Discord bot in the Developer Portal, paste the token, or press Enter to skip:
  Bot token:

  Comma-separated Discord user IDs that are allowed to talk to the bot:
  Allowed user IDs:

  .env written successfully.

  Ready! Run `npm run dev` to start.
```

The wizard validates common inputs, shows masked current values if `.env` already exists, and writes the file atomically.

If you choose `AGENT_BACKEND=pi`, the wizard now treats Pi auth as a first-class choice:
- `anthropic-api`
- `openai-api`
- `codex-oauth`
- `other`

For `codex-oauth`, the wizard sets Pi to use the `openai` provider and reminds you to run `pi`, then `/login`, then choose `ChatGPT Plus/Pro (Codex)`.

### Backend Modes

`AGENT_BACKEND=pi`
- Keeps the original Pi flow, including `.pi/extensions/nuggets.ts` and `.pi/extensions/proactive.ts`
- The setup wizard supports Pi with Anthropic API keys, OpenAI API keys, or ChatGPT Plus/Pro Codex OAuth

`AGENT_BACKEND=codex`
- Uses `codex exec` for each turn and `codex exec resume` to keep per-user conversation state
- Supports remote Codex or local Ollama through `CODEX_USE_OSS=true` and `CODEX_LOCAL_PROVIDER=ollama`
- Codex is prompted to use `nuggets recall` / `nuggets remember` and can manage schedules through `.gateway/cron/requests.jsonl`

`AGENT_BACKEND=local`
- Talks directly to an OpenAI-compatible local server
- Works with Ollama (`http://127.0.0.1:11434/v1`) and common MLX server setups (`http://127.0.0.1:8080/v1`)
- This mode is conversational-only: no shell tools, file edits, or schedule creation

### Getting Your Telegram Credentials

1. **Bot token** — open Telegram, search for [@BotFather](https://t.me/BotFather), send `/newbot`, follow the prompts. You'll get a token like `123456789:AAF7_NRCOM2nxZt...`
2. **Chat ID** — search for [@userinfobot](https://t.me/userinfobot), send `/start`. It replies with your numeric chat ID.
3. Run `npm run setup`, paste both values, and you're done.

### Getting Your Discord Credentials

1. Create an application and bot in the [Discord Developer Portal](https://discord.com/developers/applications)
2. Enable the **Message Content Intent** for that bot
3. Copy the bot token into `DISCORD_BOT_TOKEN`
4. Turn on Developer Mode in Discord and copy your user ID into `DISCORD_ALLOWED_USER_IDS`
5. If you want the bot to answer in servers, invite it with permission to view channels, read history, send messages, attach files, and send messages in threads

## How It Works

```
You (Telegram/WhatsApp/Discord)
  │
  ▼
Gateway ── router ── message queue (per user)
  │                      │
  ├── heartbeat          ▼
  ├── cron          Agent backend
  │                 (Pi / Codex / Local)
  │                      │
  │            ~/.nuggets/   .gateway/cron/
  │           (HRR memory)   (job store)
  │                 │
  │            promoteFacts()
  │                 │
  │            MEMORY.md
  │         (permanent context)
  ▼
EventQueue ◄── cron fires ── "0 9 * * *"
           ◄── heartbeat ─── every 30 min
           ◄── timer ──────── one-shot
```

**Message flow**: You send a message → gateway routes it to the configured backend → that backend responds (and may use nuggets memory) → gateway delivers the reply.

Discord in the current lightweight implementation supports:
- DMs
- Mentioned guild channels
- Mentioned threads
- Text replies and requested file attachments
- No slash commands or voice yet

**Proactive flow**: Heartbeat timer fires → the backend checks whether there's anything worth following up on → if yes, sends you a message. If not, it stays silent.

**Memory promotion**: After enough sessions, facts that keep getting recalled (3+ times) are promoted from holographic memory to `MEMORY.md`, where they become permanent context for every future session.

## Architecture

```
src/
  nuggets/              Memory engine (pure TypeScript, zero deps)
    core.ts             HRR math: bind, unbind, orthogonalize, sharpen
    memory.ts           Nugget class: remember, recall, forget
    shelf.ts            NuggetShelf: multi-nugget manager
    promote.ts          MEMORY.md promotion (3+ recall threshold)
    index.ts            Public API

  gateway/              Messaging gateway
    main.ts             Entry point — wires everything together
    config.ts           Environment config + helpers
    agent-pool.ts       Backend-aware per-user session pool
    agent-session.ts    Shared agent session interfaces
    router.ts           Message routing + proactive event handling
    pi-rpc.ts           Pi subprocess communication (JSONL RPC)
    codex-rpc.ts        Codex CLI bridge (`exec` / `exec resume`)
    local-model-rpc.ts  OpenAI-compatible local model bridge
    telegram.ts         Telegram bot (grammY)
    discord.ts          Discord bot (native WebSocket + REST, zero new deps)
    whatsapp.ts         WhatsApp client (Baileys)
    event-queue.ts      Proactive event bus
    cron.ts             5-field cron scheduler + request file watcher
    heartbeat.ts        Per-user periodic check-ins

  setup.ts              Interactive setup wizard

.pi/extensions/
  nuggets.ts            Memory tool + auto-capture + system prompt injection
  proactive.ts          Schedule tool + cron file bridge
```

## Scripts

| Command | What it does |
|---|---|
| `npm run setup` | Interactive setup wizard — creates `.env` |
| `npm run dev` | Start the gateway (Telegram + WhatsApp) |
| `npm test` | Run tests |
| `npm run typecheck` | Type-check without emitting |
| `npm run build` | Compile to `dist/` |

## Testing

```bash
npm test
```

Tests cover HRR math (bind/unbind accuracy, orthogonalization), nugget operations (remember/recall/forget lifecycle), and shelf management.

## License

MIT
