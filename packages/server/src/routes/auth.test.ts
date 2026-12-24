import { describe, expect, test } from "bun:test";
import auth from "./auth";

function encodeState(payload: object) {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

describe("auth callback route", () => {
  test("redirects valid loopback callbacks with strict caching and referrer headers", async () => {
    const state = encodeState({ port: 43210, nonce: "valid-nonce" });
    const res = await auth.request(`/callback?code=abc123&state=${encodeURIComponent(state)}`);

    expect(res.status).toBe(302);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Location")).toContain("http://127.0.0.1:43210/callback?");
  });

  test("rejects oversized state, nonce, or code payloads", async () => {
    const hugeState = "a".repeat(2049);
    expect((await auth.request(`/callback?code=ok&state=${hugeState}`)).status).toBe(400);

    const hugeCode = "c".repeat(2049);
    const validState = encodeState({ port: 43210, nonce: "n" });
    expect((await auth.request(`/callback?code=${hugeCode}&state=${encodeURIComponent(validState)}`)).status).toBe(400);

    const hugeNonceState = encodeState({ port: 43210, nonce: "n".repeat(257) });
    expect((await auth.request(`/callback?code=ok&state=${encodeURIComponent(hugeNonceState)}`)).status).toBe(400);
  });

  test("rejects out-of-range ports and missing state", async () => {
    expect((await auth.request("/callback?code=ok")).status).toBe(400);

    const badPortState = encodeState({ port: 70000, nonce: "n" });
    expect((await auth.request(`/callback?code=ok&state=${encodeURIComponent(badPortState)}`)).status).toBe(400);
  });
});
