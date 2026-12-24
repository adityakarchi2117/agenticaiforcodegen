import { hc } from "hono/client";
import type { AppType } from "@nightcode/server";
import { clearAuth, getAuth } from "./auth";

export const API_URL = (process.env.API_URL || "http://localhost:3000").replace(/\/+$/, "");

async function requestWithAuth(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
) {
  const endpoint = new URL(API_URL);
  const destination = new URL(input instanceof Request ? input.url : input);
  if (destination.origin !== endpoint.origin ||
      (destination.protocol !== "https:" &&
       !(destination.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(destination.hostname)))) {
    throw new Error("Use HTTPS for remote NightCode servers");
  }
  const headers = new Headers(init?.headers);
  const auth = getAuth();
  if (auth) headers.set("Authorization", `Bearer ${auth.token}`);
  const response = await fetch(input, { ...init, headers, redirect: "error" });
  if (response.status === 401 && auth && getAuth()?.token === auth.token) {
    clearAuth();
  }
  return response;
}

// Bun extends the standard fetch function with preconnect.
export const authenticatedFetch = Object.assign(requestWithAuth, { preconnect: fetch.preconnect });

export const apiClient = hc<AppType>(API_URL, {
  fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => authenticatedFetch(input, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(30000),
  }),
});
