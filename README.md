<div align="center">

<h1>Agentic AI for Code Generation and Bug Fixing</h1>

<p>A local-first terminal AI coding workspace built with Bun, OpenTUI + React, Hono, Prisma, and Vercel AI SDK.</p>

</div>

## Features

- **Local Ollama Default + Verified Cloud Fallbacks** — Runs `qwen3.5:9b` locally via `ai-sdk-ollama` (`think: false`, `keep_alive: "30m"`, `num_batch: 512`, configurable `OLLAMA_NUM_CTX`), alongside live-verified Groq and Google Gemini fallback models.
- **PLAN & BUILD Modes** — `PLAN` mode enforces read-only tools; `BUILD` mode adds `writeFile`, `editFile`, and `bash` with inline approval cards and compact diff previews (`Enter`/`Y` allow once, `A` allow for session, `N`/`Esc` reject, `V` view full action).
- **Real `/undo` Checkpointing** — Snapshots files before approved `writeFile`/`editFile` mutations (LIFO, max 25 per session, symlink/private-file guarded) so `/undo` restores edited bytes or deletes newly created files.
- **Per-Repo Sessions, Rename & Delete** — Sessions are scoped by normalized working directory (`workspace`), with cursor pagination, search, `/rename`, `F4` rename, and `Ctrl+D` delete inside `/sessions`.
- **Server-Side Scope Guard** — Two-layer classifier (`project_task` fast path + local structured Ollama classifier) keeps responses focused on tech/IT and project tasks, blocks tools for general tech questions, skips bare framework names (`node.js`, `next.js`, etc.), handles client aborts cleanly (`499`), and refuses out-of-scope requests without creating files.
- **Security & Reliability Hardening** — Docker-isolated offline `bash` by default (`--trust-local-bash` opt-in for local dev only), worker-isolated regex `grep`, symlink/hard-link/private-`.env` file guards, optimistic concurrency session writes, per-user rate limits, bounded OAuth callback inputs, `/health` and `/ready` endpoints, and graceful shutdown.
- **3-Panel Responsive Terminal UI** — Sessions & changed files sidebar (`Ctrl+B`), collapsible tool cards (`Ctrl+O`), live agent activity panel (`Ctrl+R`), `@file` mentions, `/commands` palette, real git branch (2s timeout) & Ollama status dot, bordered code blocks, and 32 themes.

## Supported Models

| Provider | Model ID | Notes |
|----------|----------|-------|
| **Ollama** | `qwen3.5:9b` | **Default (local)** — `think: false`, `num_ctx: 16384` (override via `OLLAMA_NUM_CTX`), `keep_alive: "30m"` |
| **Groq** | `openai/gpt-oss-120b` | Fast cloud fallback (`292ms` smoke test) |
| **Groq** | `qwen/qwen3.8-27b` | Cloud fallback (`450ms` smoke test) |
| **Groq** | `openai/gpt-oss-20b` | Cloud fallback (`817ms` smoke test at 128 max tokens) |
| **Google** | `gemini-3.1-flash-lite` | Cloud fallback (`1407ms` smoke test) |
| **Google** | `gemini-3.5-flash-lite` | Cloud fallback (`1657ms` smoke test) |
| **Google** | `gemini-3-flash-preview` | Cloud fallback (`1890ms` smoke test) |

*(Measured on local RTX 2050 4 GB VRAM with Ollama `vulkan` and `OLLAMA_NUM_CTX=8192`: `qwen3.5:9b` warm response `2.39s` / `7.28 tok/s`, cold load `38.19s`.)*

## Architecture Diagrams

### System Architecture

```mermaid
flowchart LR
  User["Developer Terminal"] --> CLI["@nightcode/cli (OpenTUI + React)"]
  CLI -->|"HTTP + SSE (Bearer Token)"| Server["@nightcode/server (Hono API)"]
  Server --> Auth["Clerk OAuth Validation"]
  Server --> Rate["Per-User Rate Limiter"]
  Server --> Guard["Scope Guard (Fast Path + Classifier)"]
  Server --> Trim["Context Trimmer"]
  Server --> Models["Model Router"]
  Models --> Ollama["Local Ollama (qwen3.5:9b)"]
  Models --> Groq["Groq Fallbacks"]
  Models --> Gemini["Google Gemini Fallbacks"]
  Server --> DB[("PostgreSQL (Prisma)")]
  CLI --> Approval["BUILD Approval Card & Diff"]
  Approval --> Undo["In-Memory Undo Stack"]
  Approval --> FileTools["File Tools (CWD-sandboxed)"]
  Approval --> GrepWorker["Grep Web Worker"]
  Approval --> Shell["Docker Sandbox (offline ubuntu:24.04)"]
```

### Request & Scope Guard Flow

```mermaid
flowchart TD
  Start["POST /chat"] --> Validate["Validate Body, History & Tool Continuation"]
  Validate --> Budget["Estimate Tokens & Trim Oldest Complete Turns"]
  Budget --> Oversize{"Latest Turn Fits?"}
  Oversize -- "No" --> Err413["Return 413"]
  Oversize -- "Yes" --> FastPath{"Project Task Fast Path?"}
  FastPath -- "Yes" --> ProjectTask["project_task (0ms)"]
  FastPath -- "No" --> Classify["Local Ollama Structured Classifier"]
  Classify --> Cat{"Category / Fallback"}
  Cat -- "out_of_scope" --> Refuse["Stream Fixed Refusal (No Model, No Tools)"]
  Cat -- "ambiguous / error" --> Clarify["Stream Clarifying Question (No Model, No Tools)"]
  Cat -- "tech_question" --> TextOnly["streamText (No Tools, Even in BUILD)"]
  Cat -- "project_task" --> ProjectTask
  ProjectTask --> StreamWithTools["streamText (PLAN: Read-Only / BUILD: Full Tools)"]
  Refuse --> Save["Optimistic Save (updatedAt Guard)"]
  Clarify --> Save
  TextOnly --> Save
  StreamWithTools --> Save
```

### Tool Approval & Execution Sequence

```mermaid
sequenceDiagram
  actor User
  participant CLI as "CLI (useChat)"
  participant Server as "Hono /chat"
  participant Card as "ApprovalCard"
  participant Undo as "Undo Stack"
  participant Tool as "Local Tool / Docker"

  User->>CLI: Submit prompt (BUILD mode)
  CLI->>Server: POST /chat (SSE stream)
  Server-->>CLI: Tool call (writeFile / editFile / bash)
  CLI->>Card: Queue approval with diff preview
  alt User approves (Y / Enter / A)
    User->>Card: Allow once or session
    Card->>Undo: Snapshot file (writeFile / editFile)
    Card->>Tool: Execute inside workspace / Docker
    Tool-->>CLI: Tool output
  else User rejects (N / Esc)
    User->>Card: Reject
    Card-->>CLI: output-error ("User rejected this action")
  end
  CLI->>Server: Send completed tool result
  Server-->>CLI: Final streamed summary & persist
```

### Database Schema

```mermaid
erDiagram
  SESSION {
    string id PK "cuid()"
    string userId "indexed"
    string workspace "nullable, indexed per repo"
    string title "1..256 chars"
    datetime createdAt "default now()"
    datetime updatedAt "optimistic lock version"
    json messages "default [] (max 1000 / 4 MiB)"
  }
```

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) `1.4.0+`
- [Ollama](https://ollama.com) running locally
- PostgreSQL database (for persisted sessions)
- Clerk OAuth credentials (for `/login`)
- Optional: Docker with preloaded `ubuntu:24.04` image (`docker pull ubuntu:24.04`) for sandboxed `bash`

### 1. Clone and install

```bash
git clone https://github.com/adityakarchi2117/agenticaiforcodegen.git
cd agenticaiforcodegen
bun install --frozen-lockfile
```

### 2. Pull the local model

```bash
ollama pull qwen3.5:9b
```

> **Windows NVIDIA note**: Ollama `0.40.25` CUDA backends (`cuda_v13` / intermittently `cuda_v12`) crash with a PDL error on driver `592.00`. Set `OLLAMA_LLM_LIBRARY=vulkan` and `OLLAMA_KEEP_ALIVE=30m` (or `OLLAMA_NUM_GPU=0` for CPU-only) before starting Ollama.

### 3. Configure environment

```bash
cp .env.example .env
```

Key environment variables:

```env
# CLI
API_URL=http://localhost:3000
CLERK_FRONTEND_API=
CLERK_OAUTH_CLIENT_ID=

# Server
NIGHTCODE_HOST=127.0.0.1
PORT=3000
DATABASE_URL=
CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=

# Local Ollama & latency tuning
OLLAMA_BASE_URL=http://localhost:11434
# OLLAMA_NUM_CTX=8192
# OLLAMA_KEEP_ALIVE=30m
# OLLAMA_NUM_GPU=0

# Optional fallback cloud providers
GROQ_API_KEY=
GEMINI_API_KEY=
```

### 4. Generate Prisma client and deploy migrations

```bash
bun run --cwd packages/database db:generate
bun run db:deploy
```

> If your database was previously created with `db push` (Prisma `P3005`), baseline the existing initial migration once before deploying:
> ```bash
> cd packages/database
> bun x --no-install prisma migrate resolve --applied 202612240001_initial
> # If Session_userId_createdAt_id_idx already exists:
> bun x --no-install prisma migrate resolve --applied 202612240002_session_order
> cd ../..
> bun run db:deploy
> ```

### 5. Run server and CLI

Start the Hono API server (`http://127.0.0.1:3000`):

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
| `/models` | Select AI model (`qwen3.5:9b` default + live-verified fallbacks) |
| `/sessions` | Browse, search, rename (`F4`), or delete (`Ctrl+D`) workspace sessions |
| `/rename` | Rename the current session |
| `/undo` | Undo the last `writeFile` or `editFile` change in the current session |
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
| `F2` / `F3` | Newer / Older page in `/sessions` |
| `F4` / `Ctrl+D` | Rename / Delete session in `/sessions` |
| `Y`/`Enter`, `A`, `N`/`Esc`, `V` | Allow once, allow for session, reject, or expand preview (approval card) |
| `@` / `/` | Mention a project file / open command palette |

## Project Structure

```text
packages/
├── cli/         # OpenTUI + React terminal workspace, local tools, undo stack
├── server/      # Hono API, AI SDK streaming, scope guard, context trimmer, rate limit
├── shared/      # Model registry, PLAN/BUILD modes, Zod tool contracts
└── database/    # Prisma schema, migrations, and generated client
docs/            # Architecture, setup, security, testing, deployment, and audit reports
```

## Scripts & Tests

| Command | Description |
|---------|-------------|
| `bun run dev:server` | Start the Hono server with hot reload |
| `bun run start:server` | Run the built server bundle (`packages/server/dist/start.js`) |
| `bun run dev:cli` | Start the CLI in watch mode |
| `bun run build:server` | Build the server bundle |
| `bun run build:cli` | Build the CLI bundle |
| `bun run link:cli` | Build and link the global `nightcode` executable |
| `bun run typecheck` | Typecheck all 4 workspace packages |
| `bun run db:deploy` | Apply Prisma migrations |
| `bun test` | Run unit, route, and OpenTUI component tests |
| `bun run test:e2e` | End-to-end test against isolated `*_test` Postgres DB |
| `bun run test:rehearsal` | Concurrency and backup/restore rehearsal on isolated Postgres DBs |
