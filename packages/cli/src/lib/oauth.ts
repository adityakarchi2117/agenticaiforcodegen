import open from "open";
import { API_URL } from "./api-client";
import { saveAuth } from "./auth";

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

type OAuthState = {
  nonce: string;
  port: number;
};

function toBase64Url(input: Uint8Array | string) {
  return Buffer.from(input).toString("base64url");
}

async function createPkceChallenge(verifier: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

function encodeState(state: OAuthState) {
  return toBase64Url(JSON.stringify(state));
}

export async function performLogin(
  launch: (url: string) => Promise<unknown> = open,
  persist = saveAuth,
) {
  const frontend = process.env.CLERK_FRONTEND_API?.replace(/\/+$/, "");
  const clientId = process.env.CLERK_OAUTH_CLIENT_ID;
  if (!frontend) throw new Error("CLERK_FRONTEND_API not set");
  if (!clientId) throw new Error("CLERK_OAUTH_CLIENT_ID not set");

  const authorizeUrl = new URL(frontend + "/oauth/authorize");
  if (authorizeUrl.protocol !== "https:" &&
      !(authorizeUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(authorizeUrl.hostname))) {
    throw new Error("CLERK_FRONTEND_API requires HTTPS outside loopback");
  }
  const redirectUri = API_URL + "/auth/callback";
  const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await createPkceChallenge(verifier);
  const controller = new AbortController();

  return new Promise<{ token: string }>((resolve, reject) => {
    let claimed = false;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname !== "/callback" || req.method !== "GET") {
          return new Response("Not found", { status: 404 });
        }
        if (url.searchParams.get("state") !== state) {
          return new Response("Invalid state", { status: 400 });
        }
        if (claimed) return new Response("Already processing", { status: 409 });
        claimed = true;
        try {
          const code = url.searchParams.get("code");
          if (url.searchParams.has("error") || !code) {
            throw new Error("Authorization declined or cancelled");
          }
          const response = await fetch(frontend + "/oauth/token", {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              redirect_uri: redirectUri,
              client_id: clientId,
              code_verifier: verifier,
            }),
          });
          if (!response.ok) throw new Error("Failed to exchange authorization code");
          const data = await response.json() as { access_token?: unknown };
          if (typeof data?.access_token !== "string" || !data.access_token.trim()) {
            throw new Error("Missing access token");
          }
          controller.signal.throwIfAborted();
          const auth = { token: data.access_token };
          persist(auth);
          resolve(auth);
          return new Response("Authenticated! You can close this tab.");
        } catch (error) {
          reject(error);
          return new Response("Authentication failed. Return to the terminal.", { status: 400 });
        } finally {
          clearTimeout(timer);
          void server.stop();
        }
      },
    });

    const state = encodeState({ port: server.port!, nonce: crypto.randomUUID() });
    authorizeUrl.search = new URLSearchParams({
      response_type: "code", client_id: clientId, redirect_uri: redirectUri,
      scope: "openid email profile", state, prompt: "login",
      code_challenge: challenge, code_challenge_method: "S256",
    }).toString();

    function fail(message: string) {
      controller.abort();
      clearTimeout(timer);
      void server.stop(true);
      reject(new Error(message));
    }
    const timer = setTimeout(() => fail("Login timed out"), LOGIN_TIMEOUT_MS);
    void launch(authorizeUrl.toString()).catch(() => fail("Could not open the login browser"));
  });
}
