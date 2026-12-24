# Release and rollback

The supported local topology is one Bun server on loopback, an OpenTUI client, PostgreSQL, Clerk and Ollama. A hosted API needs a private backend network, TLS and a trusted reverse proxy. No public infrastructure has been provisioned.

## Database

Make an access-controlled backup before upgrading. Use a database role with migration privileges only for the migration job. The service role needs CRUD on the Session table. The schema uses Prisma-managed identifiers and timestamps.

For an empty database run `bun run db:deploy` once per release. The two checked-in migrations create the original table and add an index for owner and newest-first cursor ordering.

For a previous db push installation with **no migration history**, use a staging copy first. Run these commands from packages/database.

```powershell
bun x --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
```

Review the SQL. For the original schema it should only add Session_userId_createdAt_id_idx. If any table, constraint, column or other index differs, reconcile the drift before continuing. Only when the initial table and index already exist exactly as expected, register that baseline.

```powershell
bun x --no-install prisma migrate resolve --applied 202612240001_initial
bun x --no-install prisma migrate deploy
bun x --no-install prisma migrate status
bun x --no-install prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

On large existing tables schedule index creation during a maintenance window. Verify a current pg_dump custom-format backup with pg_restore into a separate empty database. Check record counts, ownership, timestamps and representative histories before routing traffic. The repository rehearsal covers application rows only. A complete recovery drill also needs PostgreSQL roles, schema, migration records, encryption and operational recovery time objectives.

## Build and operate

Use the project root with Bun 1.4.0 and Node 22.20. Inject the server variables described in [setup](SETUP.md) through a secret manager. Keep server secrets out of distributed CLI installations.

```powershell
bun install --frozen-lockfile
bun run --cwd packages/database db:generate
bun run typecheck
bun run build:server
bun run build:cli
$env:NODE_ENV = "production"
bun run start:server
```

The built entry point listens on NIGHTCODE_HOST (default 127.0.0.1) and PORT (default 3000). Set CLI API_URL and the registered Clerk redirect together. GET /health checks process liveness. GET /ready queries the Session table. Neither endpoint verifies Clerk or AI availability. Each response carries X-Request-Id. SIGTERM or SIGINT initiates draining with a 30-second forced-stop deadline. Give long generations time to finish before terminating the process.

- Restrict ingress before authentication, set TLS, and disable buffering for streamed responses. Use upstream idle timeouts above 255 seconds. Avoid logging bearer headers, query strings, prompts and generated content.
- Sessions accept 16 KiB bodies and 120 requests per minute per authenticated owner. Chat accepts 1 MiB and 30 requests per minute. These budgets are per process. Use shared ingress limits before horizontally scaling. A 429 includes Retry-After.
- Each database pool has ten connections, a ten-second connection timeout and a fifteen-second statement timeout. Monitor saturation, errors, stream conflicts and model latency. Chat has a ten-minute total deadline, four-minute chunk timeout, one provider retry and 4,096 output tokens.
- New versions should pass [verification](TESTING.md) on isolated databases. Confirm the live login and provider journey in staging, validate the local shell image and test restoration before exposing the API.
- Roll back by routing traffic to the previous built release and draining the new process. The additional index can remain during application rollback. Avoid resetting a populated database. A downgrade to the original client also removes the new shell and file protections. Restrict access during any downgrade.
