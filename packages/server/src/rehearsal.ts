// Isolated PostgreSQL rehearsal. Both databases must already have migrations applied.
import assert from "node:assert/strict";
import { createApp } from "./app";
import { db, createDatabase } from "@nightcode/database/client";

const target = process.env.NIGHTCODE_TEST_DATABASE_URL;
const restore = process.env.NIGHTCODE_RESTORE_DATABASE_URL;
assert(target && target === process.env.DATABASE_URL && restore);
const [sourceUrl, restoreUrl] = [new URL(target), new URL(restore)] as const;
for (const url of [sourceUrl, restoreUrl]) {
  assert(url.hostname === "127.0.0.1" && url.pathname.endsWith("_test"));
}
assert.notEqual(sourceUrl.pathname, restoreUrl.pathname);
const backup = createDatabase(restore);
const userId = crypto.randomUUID();
const app = createApp(async () => ({ userId }));
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
const headers = { Authorization: "Bearer synthetic", "Content-Type": "application/json" };

try {
  await db.session.createMany({ data: Array.from({ length: 1000 }, (_, index) => ({
    userId, title: "Synthetic " + index,
  })) });
  const times: number[] = [];
  const start = performance.now();
  for (let batch = 0; batch < 5; batch++) {
    await Promise.all(Array.from({ length: 20 }, async () => {
      const before = performance.now();
      const res = await fetch(server.url.origin + "/sessions?limit=25", { headers });
      assert.equal(res.status, 200);
      assert(res.headers.get("X-Next-Cursor"));
      assert.equal((await res.json() as unknown[]).length, 25);
      times.push(performance.now() - before);
    }));
  }
  times.sort((a,b) => a-b);
  console.log("100 session reads, 20 concurrent, 1000 records", {
    wallMs: Math.round(performance.now()-start), p50Ms: Math.round(times[49]!), p95Ms: Math.round(times[94]!),
  });
  const { id } = await db.session.create({ data: { userId, title: "concurrent turns" } });
  const replies = await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const res = await fetch(server.url.origin + "/chat", {
      method: "POST", headers, body: JSON.stringify({
        id, mode: "PLAN", model: "qwen3.5:9b",
        messages: [{ role: "user", id: "request-" + i, parts: [{ type: "text", text: "" }] }],
      }),
    });
    assert.equal(res.status, 200);
    const stream = await res.text();
    if (stream.includes('"type":"error"')) {
      assert(stream.includes("Session changed"));
      assert(!stream.includes('"type":"finish"'));
      return null;
    }
    assert(stream.includes('"type":"finish"'));
    return "request-" + i;
  }));
  const saved = await db.session.findUniqueOrThrow({ where: { id, userId } });
  const expected = replies.filter(Boolean).sort();
  assert(expected.length > 0);
  const history = saved.messages as { id: string; role: string }[];
  assert.deepEqual(history.filter(m => m.role === "user").map(m => m.id).sort(), expected);
  assert.equal(history.length, expected.length * 2);
  console.log("Concurrent streams", { saved: expected.length, rejected: replies.length - expected.length });

  const orderBy = { id: "asc" } as const;
  const rows = await db.session.findMany({ where: { userId }, orderBy });
  const snapshot = JSON.stringify(rows);
  await backup.session.createMany({ data: JSON.parse(snapshot) });
  const restored = await backup.session.findMany({ where: { userId }, orderBy });
  assert.deepEqual(restored, rows);
  console.log("Logical session export and restore verified", restored.length);
} finally {
  await server.stop(true);
  await Promise.all([db, backup].map(async client => {
    try { await client.session.deleteMany({ where: { userId } }); }
    finally { await client.$disconnect(); }
  }));
}
