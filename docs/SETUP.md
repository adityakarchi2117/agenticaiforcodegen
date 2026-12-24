# Local setup and deployment

Use Bun 1.4.0, Node 22.20, Git for Windows with Bash, a local PostgreSQL server and Ollama. The audit used PostgreSQL 17. Run the following in PowerShell at the repository root.

```powershell
bun install --frozen-lockfile
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Set DATABASE_URL to a dedicated empty database, for example postgresql://USER:PASSWORD@127.0.0.1:5432/nightcode. Use a local role with schema creation privileges. If using PostgreSQL command line tools, create the database first with `createdb -h 127.0.0.1 -U USER nightcode`. Substitute your local role and URL-encode special characters in credentials.

Set CLERK_FRONTEND_API to the Clerk frontend HTTPS origin and CLERK_OAUTH_CLIENT_ID to the public client ID. Register the exact redirect http://localhost:3000/auth/callback for API_URL=http://localhost:3000. Set CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY for the server. Login uses PKCE. The CLI opens the browser and receives the callback on a random loopback port.

OLLAMA_BASE_URL defaults to http://localhost:11434. Set OLLAMA_NUM_GPU=0 if CUDA startup fails and restart the API. GROQ_API_KEY and GEMINI_API_KEY are optional for manual model selection. The classifier still uses Ollama. Allow time to load the model. A classifier timeout asks for clarification.

```powershell
bun run --cwd packages/database db:generate
Push-Location packages/database
bun x --no-install prisma validate
Pop-Location
bun run db:deploy
ollama pull qwen3.5:9b
bun run dev:server
```

Use the [deployment guide](DEPLOYMENT.md) to baseline an existing db push installation before applying migrations. Start Ollama if needed. In another terminal run the following.

```powershell
Invoke-RestMethod http://localhost:3000/health
bun run dev:cli
```

Use /login and select PLAN for read-only work. For a linked command use `bun run link:cli` and run `nightcode` in a trusted project. The launcher imports TypeScript source, so keep the checkout available.

## Release constraints

There is no hosted deployment definition. Keep the API on a trusted network. Health checks process liveness only. Use the versioned migrations and per-user budgets. Before a shared deployment, verify full backup restoration, HTTPS, secret separation and stream-aware proxy timeouts. Validate Clerk redirects against the target origin. Avoid logging callback URLs. See [security](SECURITY.md).
