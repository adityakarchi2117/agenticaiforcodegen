# Verification guide

Run these commands from the root after setup.

```powershell
bun test
bun run typecheck
bun run build:server
bun run build:cli
git diff --check
```

The default suite exercises shared models, context trimming, scope decisions, provider errors, local file and shell tools, workspace state, empty replies, OAuth loopback, streamed Hono requests and headless OpenTUI keyboard interactions. The database test is opt-in. No lint script is configured.

## Integration run

In a new PowerShell session, create an empty database with a dedicated local role. Change USER and PORT to your development values. Set credentials through your local credential manager when needed. The URL must use 127.0.0.1 and the database name must end in _test.

```powershell
createdb -h 127.0.0.1 -p PORT -U USER nightcode_test
$env:DATABASE_URL = "postgresql://USER@127.0.0.1:PORT/nightcode_test"
$env:NIGHTCODE_TEST_DATABASE_URL = $env:DATABASE_URL
Push-Location packages/database
bun x --no-install prisma validate
Pop-Location
bun run db:deploy
bun test
bun run test:e2e
```

The test injects a synthetic owner into a test-only Hono instance, calls the real session and chat routes and removes only that owner's rows. It uses deterministic clarification to avoid a model dependency. It checks list, create, validation, foreign read denial, stream persistence, duplicate IDs and corrupted history. The separate OAuth test substitutes a loopback token endpoint and an in-memory token sink.

## Manual checks

Start both processes per [setup](SETUP.md). GET /health should report ok. Unauthenticated session reads and chat posts should report 401. Sign in with /login, request a short function in PLAN, then reopen the session. Test BUILD in a disposable repository. Inspect a change with V and reject with N. Verify no file changed. Approve a separate edit once and inspect the actual Git diff. Test /logout and retry a protected action. The full live Clerk journey remains unverified.

Run `bun run test:e2e --ollama` to use the actual local qwen3.5:9b model for PLAN. The default test runs PLAN and BUILD with deterministic loopback model responses, including an approved write to a temporary directory. Both modes use a local OAuth provider and the application's auth middleware with a test verifier. No Clerk, Groq or Gemini account is contacted.

To run the database rehearsal, create a second empty local database ending in _test, apply the same migrations, then restore DATABASE_URL to the first test database and set NIGHTCODE_RESTORE_DATABASE_URL to the second. Run `bun run test:rehearsal`. It verifies bounded reads, concurrent saves, and JSON export and restore of synthetic rows. Use `NODE_ENV=production bun run packages/cli/src/sandbox-smoke.ts` on Linux with a local Docker engine and a preloaded ubuntu:24.04 image.
