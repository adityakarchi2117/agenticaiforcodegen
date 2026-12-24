# NightCode engineering audit

This report records the audit pass and follow-up verification on `audit/local-reliability`.

## Executive summary

At dc1fa56 the existing suite and builds passed. They did not exercise persistence, OAuth callbacks, streamed route failures or terminal keyboard interactions. This branch adds those checks and addresses failures in local edits, session history, approvals, login and model startup. Two real CPU requests completed through the chat route with PostgreSQL and injected test identity. No end-to-end Clerk account was used. Release confidence remains limited.

## Coverage and change log

The team inventoried all 96 tracked files and reviewed 95 source, configuration and documentation files by subsystem. The generated bun.lock was checked for workspace metadata, selected versions and frozen installation. Its transitive entries were not individually audited. Theme definitions were inspected structurally. No exhaustive visual comparison of color values was performed.

| Baseline area | Files | Coverage |
|---|---:|---|
| packages/cli | 60 | Launcher, manifest, config, components, screens, hooks, layouts, providers, themes, tools, OAuth and tests |
| packages/server | 15 | Routes, authentication, model selection, scope, prompt, context, manifests and tests |
| packages/database | 7 | Schema, Prisma config, client, exports and packaging |
| packages/shared | 6 | Contracts, model registry, packaging and tests |
| Root and editor | 8 | README, launcher, TypeScript, environment template, ignore rules, VS Code, package and lock |

Excluded generated clients, dependencies, bundles, private environment values and unrelated untracked hello.py. No tracked migration history, CI workflow, Docker stack, browser frontend, RAG or training pipeline was found. Parallel reviewers covered terminal UI, tools/shared and AI. A separate review reproduced blank assistant IDs and checked interruption and token handling.

## Findings and implementation

Paths below are relative to packages unless stated. P1 denotes major reliability or data integrity exposure. P2 denotes high-value engineering changes. No P0 was confirmed.

| ID | Priority | Files and cause | Change and benefit | Verification and status |
|---|---|---|---|---|
| 01 | P1 | cli/src/lib/local-tools.ts relied on lexical paths | Check path components, reject linked paths and private env files, constrain traversal | Windows junction and environment tests passed |
| 02 | P1 | local-tools.ts interpreted replacement tokens and raced concurrent writes | Literal replacement, unique match, UTF-8 checks, serialized mutations | Dollar, BOM, overlap and concurrent edit tests passed |
| 03 | P1 | cli/src/hooks/use-chat.ts trusted returned mode and could submit during tool work | Pin submitted config, track running tools and clear queued actions on stop | Type checks and component tests passed. Full cancellation sequence unverified |
| 04 | P1 | server/src/routes/chat.ts accepted malformed messages and could replace saved history | Validate turns, reject repeated IDs, recheck scope, condition updates on updatedAt | Stream tests and Postgres passed. Concurrent writer race not stress tested |
| 05 | P1 | chat.ts SDK default generated blank assistant IDs | Generate UUIDs and supply fallback terminal keys for legacy blanks | Reproduced independently, regression and real saved ID passed |
| 06 | P1 | server/src/lib/models.ts omitted GPU override | Send num_gpu zero on opt-in and explain CUDA failure | GPU failed locally. CPU completed project and classifier requests |
| 07 | P1 | cli/src/lib/oauth.ts and server/src/routes/auth.ts left login pending on denial and accepted missing tokens | Loopback listener, exact state, one callback, bounded exchange and cleanup | Local denial, invalid state, invalid port and token tests passed. Live Clerk pending |
| 08 | P1 | server/src/middleware/require-auth.ts treated errors as logout and chat used a separate token path | Distinguish provider throws from 401 and share token handling | Anonymous HTTP checks passed. Live expiration pending |
| 09 | P2 | local-tools.ts buffered file and command previews | Slice files, drain both pipes with bounded previews | Large file and Bash output tests passed |
| 10 | P2 | cli/src/components and screens allowed conflicting keyboard handlers and stale updates | Guard overlays, preview via V, handle stale requests and improve activity reporting | Two OpenTUI tests and CLI startup passed |
| 11 | P2 | server/src/routes/sessions.ts accepted empty titles and malformed saved data | Validate titles and history, deterministic listing order | Real PostgreSQL tests passed |
| 12 | P2 | server/src/routes/chat.ts and scope-guard.ts allowed verbose provider errors and incomplete stream handling | Sanitize errors, forward cancellation, time out idle chunks and skip failed writes | Simulated error and real failed GPU run saved no partial turn |
| 13 | P2 | database/prisma.config.ts required configuration during install. Root start.bat hardcoded a user path | Defer database URL requirement to database operations, resolve launcher from PATH | Frozen install and generation passed. Batch windows not launched |
| 14 | P2 | Root package.json and server/src/index.ts lacked integrated checks and liveness | Add typecheck, server build and public GET /health | Scripts and HTTP smoke passed |

Most changes were localized with low integration risk. Chat history, file edits and approval lifecycle required coordinated changes across packages and carry moderate regression risk. See [architecture and API](ARCHITECTURE.md) and [trust boundaries](SECURITY.md).

## Validation

| Run | Total | Passed | Failed | Skipped | Blocked |
|---|---:|---:|---:|---:|---:|
| Baseline bun test | 39 | 39 | 0 | 0 | 0 |
| Clean default bun test | 59 | 58 | 0 | 1 | 0 |
| Final bun test with PostgreSQL | 59 | 59 | 0 | 0 | 0 |
| Package noEmit checks | 4 | 4 | 0 | 0 | 0 |
| Bun builds | 2 | 2 | 0 | 0 | 0 |
| Built API HTTP probes | 6 | 6 | 0 | 0 | 0 |
| Real local model calls | 3 | 2 | 1 | 0 | 0 |

The suite counts overlap. The final run had 210 assertions in 12 files. GET /health returned 200, unauthenticated POST /chat, GET and POST /sessions and GET /sessions/:id returned 401, and an incomplete OAuth callback returned 400. The CLI rendered in a Windows PTY and was stopped by Ctrl+C. Automated keyboard checks ran in OpenTUI. Live Clerk and cloud providers were excluded from automated runs.

Executed bun install --frozen-lockfile in a separate clean copy without .env, bun run --cwd packages/database db:generate, prisma validate and db push through bun x --no-install, bun test, bun run typecheck, bun run build:cli, bun run build:server and git diff --check. Baseline used bun x --no-install tsc --noEmit -p for each package. See [testing commands](TESTING.md). No configured lint command. An initial database push failed on a missing database. Creating it resolved the failure. Intermediate fetch type errors were corrected and all checks rerun.

## Measurements

| Metric | Before | After | Improvement |
|---|---|---|---|
| Project task, Qwen 9B | CUDA initialization failed | CPU stream finished in 43,275 ms | Completion restored |
| Technical question with classifier | Not measured | CPU stream finished in 18,406 ms | Not measured |
| Throughput, peak memory, concurrent latency | Not measured | Not measured | Not measured |

Times are single server-reported samples. They do not establish a speedup.

## Remaining work and recommendations

| Priority | Recommendation and benefit | Effort and risk | Release check |
|---|---|---|---|
| P1 before shared use | Isolate shell execution and secrets. Approved processes inherit user permissions | High, changes tool semantics and needs an isolation design | Review filesystem, environment and descendant process boundaries |
| P1 before release | Exercise live Clerk and account expiration | Requires authorized test account and browser flow | Login, protected chat, logout, renewal and provider outage |
| P2 | Paginate session lists and bound history growth | Medium, API and storage changes need compatibility decisions | Benchmark long histories and concurrent writers |
| P2 | Establish versioned migrations, backup restore drills and hosted limits | Requires target infrastructure and rollout decisions | Rehearse on a staging copy |
| P2 | Bound pathological regex execution and large-turn context costs | Medium, worker or query semantics require design | Stress tests on large workspaces and slow models |
| P3 | Test additional terminal sizes, themes and cloud model availability | Requires broader platform matrix and provider access | Cross-platform interaction matrix |

Timestamp checks prevent stale updates under normal conditions. A conflict after HTTP headers are sent may still interrupt the stream. In-process edit serialization cannot prevent external writers. Local callbacks and synthetic test identity do not prove production authentication. No deployment, external account login or production data mutation was performed.

## Quality assessment

Judgment on a ten-point scale. Five indicates basic implementation with meaningful verification gaps, seven means tested core behavior with integration gaps, and nine requires representative operational evidence.

| Area | Score | Evidence or limitation |
|---|---:|---|
| Code quality | 7 | Strict typing, focused tests, complex UI hooks |
| Architecture | 7 | Shared contracts and clear package ownership, full JSON history |
| Functional correctness | 7 | Database and stream coverage, incomplete live account flow |
| Security | 5 | Owner checks and approval controls, unrestricted approved shell |
| Performance | 5 | Bounded previews, slow CPU samples and no load profile |
| Scalability | 4 | Unpaginated sessions and whole-history rewrites |
| Maintainability | 7 | Typed boundaries and reproducible commands, no CI |
| AI implementation | 7 | Real inference and classifier, heuristic context handling |
| User experience | 6 | Keyboard coverage, incomplete terminal matrix |
| Testing | 7 | 59 passing with database, no live identity suite |
| Documentation | 8 | Reproducible local setup, deployment constraints recorded |
| Production readiness | 5 | No deployment rehearsal, live auth verification or operational controls |

## Git and rollback

Branch audit/local-reliability starts at dc1fa56. 31 tracked files changed with 632 insertions and 458 deletions. Five new test files and six audit documents are separate from the tracked diff. No project dependency, lockfile or schema changes. Temporary PostgreSQL binaries were used outside the repository. No migration is required. The CLI sends titles of at most 100 characters. External callers should check the 256-character title limit, stricter chat validation, private-file restrictions and totalBytes for large previews.

Use [setup](SETUP.md) to run the checkout. No commit or push was made. To run the baseline without disturbing current changes use `git worktree add --detach ../nightcode-baseline dc1fa56` and install there. After review, commit related groups separately so each can be reverted independently.

Suggested commits include `fix(cli): guard local edits and approval lifecycle`, `fix(server): validate chat turns and preserve session history` and `test: cover OAuth, terminal and PostgreSQL workflows`.
