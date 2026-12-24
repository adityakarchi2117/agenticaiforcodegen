import { expect, test } from "bun:test";
import callback from "../../../server/src/routes/auth";
import { performLogin } from "./oauth";

test("callback rejects missing and malformed state or invalid ports", async () => {
  for (const port of [0, -1, 2.5, 65536, "3000", undefined]) {
    const state = Buffer.from(JSON.stringify({ nonce: "test", port })).toString("base64url");
    expect((await callback.request("/callback?code=c&state=" + state)).status).toBe(400);
  }
  expect((await callback.request("/callback?code=c")).status).toBe(400);
});

test("loopback login ignores unrelated callbacks, handles denial and only persists valid tokens", async () => {
  const previous = [process.env.CLERK_FRONTEND_API, process.env.CLERK_OAUTH_CLIENT_ID];
  const saved: string[] = [];
  let token = "";
  const provider = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const body = new URLSearchParams(await req.text());
      if (body.get("code") !== "local" || !body.has("code_verifier")) {
        return new Response(null, { status: 400 });
      }
      return Response.json({ access_token: token });
    },
  });
  process.env.CLERK_FRONTEND_API = provider.url.origin;
  process.env.CLERK_OAUTH_CLIENT_ID = "test";
  try {
    const login = (result: string) => performLogin(async url => {
      const state = new URL(url).searchParams.get("state");
      const redirect = await callback.request("/callback?" + result + "&state=" + state);
      const location = new URL(redirect.headers.get("location")!);
      const invalid = await fetch(location.origin + "/callback?code=local&state=wrong");
      if (invalid.status !== 400) throw new Error("Unexpected status");
      await fetch(location);
    }, data => saved.push(data.token));
    await expect(login("error=access_denied")).rejects.toThrow("declined");
    await expect(login("code=local")).rejects.toThrow("Missing access token");
    expect(saved).toEqual([]);
    token = "local-test-value";
    await expect(login("code=local")).resolves.toEqual({ token });
    expect(saved).toEqual([token]);
  } finally {
    void provider.stop(true);
    for (const [index, key] of ["CLERK_FRONTEND_API", "CLERK_OAUTH_CLIENT_ID"].entries()) {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }
  }
});
