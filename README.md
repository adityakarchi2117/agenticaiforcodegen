<div align="center">

<h1>Agentic AI for Code Generation and Bug Fixing</h1>

<p>A local-first terminal AI coding workspace built with Bun, OpenTUI + React, Hono, Prisma, and Vercel AI SDK.</p>

</div>

## Features

- **Local Ollama Default** — Runs `qwen3.5:9b` locally via `ai-sdk-ollama` (`think: false`, `num_ctx: 16384`, `temperature: 0.1`), with optional Groq and Google Gemini fallback models.
- **PLAN & BUILD Modes** — `PLAN` mode enforces read-only tools; `BUILD` mode adds `writeFile`, `editFile`, and `bash` with inline approval cards and compact diff previews (`Enter`/`Y` allow once, `A` allow for session, `N`/`Esc` reject).
- **Server-Side Scope Guard** — Two-layer classifier (`project_task` fast path + local structured Ollama classifier) keeps responses focused on tech/IT and project tasks, blocks tool access for general tech questions, and refuses out-of-scope requests without creating files.
- **Empty-Response & Context Safety** — Logs `finishReason`/usage on finish, retries empty assistant responses once before showing a clear error, surfaces actionable Ollama errors, and safely trims oldest complete turns to fit the 16K context window.
- **3-Panel Responsive Terminal UI** — Sessions & changed files sidebar (`Ctrl+B`), collapsible tool cards (`Ctrl+O`), live agent activity panel (`Ctrl+R`), `@file` mentions, `/commands` palette, real git branch & Ollama status dot, bordered code blocks, and 32 themes.
- **Cross-Platform Local Tools** — Pure Bun/JS `grep` (no external binary required on Windows) and Git Bash resolution for `bash` on Windows, sandboxed to the current working directory.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh)
- [Ollama](https://ollama.com) running locally
- PostgreSQL database (for persisted sessions)
- Clerk OAuth credentials (for `/login`)

### 1. Clone and install

```bash
git clone https://github.com/adityakarchi2117/agenticaiforcodegen.git
cd agenticaiforcodegen
bun install
```

### 2. Pull the local model

```bash
ollama pull qwen3.5:9b
```

> **Windows NVIDIA note**: If Ollama crashes with a CUDA PDL error (`cuda_v13`/`cuda_v12`), set `OLLAMA_LLM_LIBRARY=vulkan` (or `OLLAMA_NUM_GPU=0` for CPU-only) before starting Ollama.

### 3. Configure environment

```bash
cp .env.example .env
```

Key environment variables:

```env
API_URL=http://localhost:3000
DATABASE_URL=

OLLAMA_BASE_URL=http://localhost:11434

# Optional fallback cloud providers
GROQ_API_KEY=
GEMINI_API_KEY=

# Auth (Clerk OAuth + JWT)
CLERK_FRONTEND_API=
CLERK_OAUTH_CLIENT_SECRET=
CLERK_OAUTH_CLIENT_ID=
CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
JWT_SECRET=
```

### 4. Generate Prisma client

```bash
bun run --cwd packages/database db:generate
```

Apply your Prisma schema to your Postgres database using your preferred Prisma workflow.

### 5. Run server and CLI

Start the Hono API server (`http://localhost:3000`):

```bash
bun run dev:server
```

In a second terminal, start the CLI:

```bash
bun run dev:cli
```

To use the CLI from any repository on your machine:

```bash
bun run link:cli
cd /path/to/any-repo
nightcode
```

## Slash Commands

| Command | Description |
|---------|-------------|
| `/new` | Start a new conversation |
| `/agents` | Switch between `PLAN` and `BUILD` mode |
| `/models` | Select AI model (`qwen3.5:9b` default + fallbacks) |
| `/sessions` | Browse past sessions |
| `/theme` | Switch between 32 terminal color themes |
| `/login` | Sign in via browser |
| `/logout` | Sign out |
| `/exit` | Quit the CLI |

## Keyboard Shortcuts

| Keys | Action |
|------|--------|
| `Enter` / `Shift+Enter` | Send message / insert newline |
| `Tab` | Switch `PLAN` / `BUILD` mode |
| `Esc` | Close overlay, reject approval, or stop generation |
| `Ctrl+B` | Toggle Sessions & Changed files sidebar |
| `Ctrl+R` | Toggle Agent Activity panel |
| `Ctrl+O` | Expand / collapse tool outputs |
| `Ctrl+/` or `F1` | Open shortcuts overlay |
| `Y`/`Enter`, `A`, `N`/`Esc` | Allow once, allow for session, or reject (approval card) |
| `@` / `/` | Mention a project file / open command palette |

## Project Structure

```text
packages/
├── cli/         # OpenTUI + React terminal workspace and local tools
├── server/      # Hono API, AI SDK streaming, scope guard, context trimmer
├── shared/      # Model registry, PLAN/BUILD modes, Zod tool contracts
└── database/    # Prisma schema and generated client
```

## Scripts & Tests

| Command | Description |
|---------|-------------|
| `bun run dev:server` | Start the Hono server with hot reload |
| `bun run dev:cli` | Start the CLI in watch mode |
| `bun run build:cli` | Build the CLI bundle |
| `bun run link:cli` | Build and link the global `nightcode` executable |
| `bun test` | Run unit tests across shared, server, and CLI packages |
