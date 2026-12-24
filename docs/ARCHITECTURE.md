# Architecture and API

```mermaid
flowchart LR
  T[OpenTUI and React] -->|OAuth PKCE| C[Clerk]
  T -->|Bearer and JSON| H[Hono on Bun]
  H -->|Verify| C
  H --> P[Prisma with pg] --> D[(PostgreSQL)]
  H --> G[Scope guard]
  G --> O[Ollama]
  G -->|Allowed| A[AI SDK]
  A --> O
  A --> M[Optional Groq or Gemini]
  H -->|UI message event stream| T
  T -->|Local tools| W[Working directory and shell]
```

The CLI uses an in-memory router. Home submits a title, the new session screen opens the returned record and the chat hook sends the initial prompt. Tool schemas and model IDs live in shared. The server loads history by session and authenticated owner. The Session table has a cuid primary key, indexed userId, title, createdAt, updatedAt and JSON messages defaulting to an empty array. Clerk owns identity. There are no local user tables, vector store, training jobs or retrieval service.

| Method and path | Request and successful response |
|---|---|
| GET /health | Public liveness JSON with status ok |
| GET /ready | Database query succeeds with 200 or fails with 503 |
| GET /auth/callback | State plus code or provider error. Redirect to the CLI loopback listener |
| GET /sessions | Owner's sessions ordered by createdAt and id descending. Optional q searches title, limit defaults to 50 (1–100), cursor takes the previous X-Next-Cursor header. The response remains an array |
| POST /sessions | JSON title trimmed to 1–256 characters. Returns 201 with the session |
| GET /sessions/:id | Session including saved UI messages |
| POST /chat | JSON id, mode PLAN or BUILD, supported model and messages. Streams AI SDK UI events |

All session and chat requests require a Clerk OAuth bearer token. Expect 400 for malformed input, 401 for absent or invalid authentication, 404 for missing or foreign sessions, 409 for conflicting IDs or malformed saved history and 503 if authentication throws. Stream errors may arrive after HTTP 200.

```mermaid
sequenceDiagram
  participant T as Terminal
  participant H as Hono
  participant D as PostgreSQL
  participant A as Model
  T->>H: POST /chat with fresh user message
  H->>D: Load owner history and updatedAt
  H->>H: Validate and classify
  alt Ambiguous or out of scope
    H-->>T: Clarification or refusal
  else Allowed
    H->>A: Prompt and trimmed history, tools only for project tasks
    A-->>T: Stream via Hono
    opt Pending tool
      T->>T: Enforce mode and approval, execute locally
      T->>H: Resubmit user turn and completed tool parts
      H->>H: Revalidate scope
      H->>A: Continue
      A-->>T: Stream via Hono
    end
  end
  H->>D: Save completed history if updatedAt still matches
```

The terminal sends text parts with unique message IDs. Only completed tool results can continue an assistant turn. The terminal retries an empty reply once. Context trimming uses estimated tokens and keeps the latest turn. A turn too large for the estimated context gets 413. The service retains at most 1,000 messages and 4 MiB of serialized history per session. A completed stream sends its finish event after persistence. A failed or conflicting write sends an error so the user can reload. See [operational limits](DEPLOYMENT.md).
