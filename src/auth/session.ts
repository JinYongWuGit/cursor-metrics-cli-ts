import { defaultCursorStateDbPath } from "./paths.js";
import { tryReadCursorAuthValues } from "./stateDb.js";

export type AuthInfo = { userId: string; sessionToken: string; email: string | null; jwt: string };

function decodeJwtPayload(jwt: string): any | null {
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  const payloadB64 = parts[1]!;
  const padded = payloadB64.padEnd(payloadB64.length + (4 - (payloadB64.length % 4)) % 4, "=");
  const json = Buffer.from(padded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function loadCursorSession(opts: { dbPath?: string | null }): AuthInfo | null {
  const dbPath = opts.dbPath ?? defaultCursorStateDbPath();
  const authValues = tryReadCursorAuthValues(dbPath);
  if (!authValues) return null;

  const jwt = authValues["cursorAuth/accessToken"] ?? null;
  if (!jwt) return null;

  const payload = decodeJwtPayload(jwt);
  const sub = payload?.sub;
  if (typeof sub !== "string" || !sub.includes("|")) return null;
  const userId = sub.split("|")[1] ?? null;
  if (!userId) return null;

  const email = authValues["cursorAuth/cachedEmail"] ?? null;
  const sessionToken = `${userId}%3A%3A${jwt}`;
  return { userId, sessionToken, email, jwt };
}

export function cursorHeaders(sessionToken: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Cookie: `WorkosCursorSessionToken=${sessionToken}`,
    Origin: "https://cursor.com",
    Referer: "https://cursor.com/dashboard",
  };
}

