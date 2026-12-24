import { renameSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type AuthData = {
  token: string;
  apiUrl?: string;
};

const AUTH_DIR = join(homedir(), ".nightcode");
const AUTH_FILE = join(AUTH_DIR, "auth.json");


export function getAuth(): AuthData | null {
  try {
    const data = readFileSync(AUTH_FILE, "utf-8");
    const parsed = JSON.parse(data) as Partial<AuthData>;
    if (typeof parsed.token !== "string" || !parsed.token.trim()) return null;
    const endpoint = (process.env.API_URL || "http://localhost:3000").replace(/\/+$/, "");
    // Old tokens predate endpoint binding. Only use those with the original local API.
    if ((parsed.apiUrl ?? "http://localhost:3000") !== endpoint) return null;
    return { token: parsed.token };
  } catch {
    return null;
  }
};

export function saveAuth(data: AuthData) {
  mkdirSync(AUTH_DIR, { mode: 0o700, recursive: true });
  const temp = join(AUTH_DIR, crypto.randomUUID() + ".tmp");
  const apiUrl = (process.env.API_URL || "http://localhost:3000").replace(/\/+$/, "");
  try {
    writeFileSync(temp, JSON.stringify({ ...data, apiUrl }), { mode: 0o600, flag: "wx" });
    renameSync(temp, AUTH_FILE);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* Temp file may not have been created. */ }
    throw error;
  }
}

export function clearAuth() {
  try {
    unlinkSync(AUTH_FILE);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

