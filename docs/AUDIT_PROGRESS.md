# NightCode audit progress

## Baseline at dc1fa56

- [x] Verified origin and main. Isolated work on audit/local-reliability. Preserved untracked hello.py and local .env. No tracked AGENTS.md or contributing guide.
- [x] Inventoried 96 tracked files. Excluded node_modules, generated Prisma client, dist and binary assets from source review.
- [x] Bun 1.4.0 on Windows. 39 tests passed, 115 assertions. Both package builds and four noEmit checks passed. No configured lint command.
- [x] Traced terminal session creation, OAuth, Hono middleware, Prisma session queries and streaming. Parallel reviews cover CLI components, local tools, shared schemas and AI.
- [ ] P1 login cleanup, provider failure handling and tool/stream lifecycle. P2 input validation, portable setup and tests.
- [ ] Verify in isolation and record outstanding integrations. No live database, cloud model or account operations.

## Implementation and integration

- [x] Checked shared contracts, local tools, terminal components, session state and AI workflow. See AUDIT_REPORT.md for subsystem coverage.
- [x] Addressed workspace paths and bounded previews, approval handling, tool continuation checks, provider error handling, optimistic writes and callback cleanup.
- [x] PostgreSQL 17 on an isolated loopback port. First push failed because the named test database was absent. Created it, applied schema, verified ownership, history and duplicate rejection.
- [x] Default Qwen call failed at CUDA initialization and persisted zero messages. Added opt-in CPU inference. A fresh call returned a complete function in 43,275 ms with two persisted messages.
- [x] Loopback OAuth simulation and two headless terminal interactions passed. Independent review identified a missed Esc path and chat 401 cleanup. Both were updated.
- [ ] Integrated checks, packaging and final report.

## Final verification

- [x] Independent review and follow-up fixes completed. Two CPU requests passed including a classified technical question in 18,406 ms. New assistant ID verified in PostgreSQL.
- [x] Clean install without .env, generation, schema validation, type checks, both builds, six HTTP checks, CLI startup and whitespace checks passed.
- [x] Final suite 59/59 with PostgreSQL. Clean default 58 passed, one opt-in skip. Temporary database stopped. Policy blocked recursive cleanup of the temporary audit directory.
- [x] Report, architecture/API, setup, security and test guide written. Remaining release checks include live Clerk, provider credentials, concurrent load and shell isolation. See AUDIT_REPORT.md.


## Deep audit follow-up pass

- [x] Fixed `scope-guard.ts` fast-path false positives on bare runtime/framework names (`node.js`, `next.js`, `vue.js`, etc.) while keeping real paths (`./node.js`, `src/next.js`) matched.
- [x] Fixed `chat.ts` abort handling during scope classification (returns `499` instead of uncaught `500` `AbortError`) and bounded `id` length (`max 128`).
- [x] Fixed `routes/auth.ts` unbounded `state`/`code`/`nonce` validation on unauthenticated `/callback` endpoint.
- [x] Fixed `routes/sessions.ts` missing `:id` length guard (`max 128`), `app.ts` non-Error `onError` logging, and `rate-limit.ts` `Retry-After` minimum of `1s`.
- [x] Restored leading orphan-turn exclusion in `lib/context-trim.ts`.
- [x] Fixed `tool-card.tsx` error rendering for `output-denied` and non-zero `bash` exit codes to match `activity-panel.tsx`.
- [x] Fixed `dialog-search-list.tsx` `selectedIndex` clamping when paginated/filtered list shrinks.
- [x] Added 2s timeout + kill guard to `readGitBranch()` in `workspace-env.ts`.
- [x] Fixed broken `RELEASE_VERIFICATION.md` link in `docs/AUDIT_REPORT.md`.
- [x] Added regression tests in `routes/auth.test.ts`, `routes/chat.test.ts`, `scope-guard.test.ts`, and `lib/context-trim.test.ts`.
