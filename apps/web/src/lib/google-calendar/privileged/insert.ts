import "server-only";
import { sign } from "node:crypto";
import https from "node:https";
import { z } from "zod";
import type { buildCalendarEvent } from "../event";
import { getGoogleCalendarServiceAccountCredentials } from "./service-account";

const tokenUrl = "https://oauth2.googleapis.com/token";
function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function accessToken(signal: AbortSignal) {
  const { clientEmail, privateKey } =
    getGoogleCalendarServiceAccountCredentials();
  const iat = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "RS256", typ: "JWT" });
  const claims = encode({
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/calendar.events",
    aud: tokenUrl,
    iat,
    exp: iat + 3600,
  });
  const payload = `${header}.${claims}`;
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(payload),
    privateKey,
  ).toString("base64url");
  const response = await fetch(tokenUrl, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal,
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${payload}.${signature}`,
    }),
  });
  if (!response.ok) throw new Error("Calendar authentication failed");
  return z
    .object({ access_token: z.string().min(1) })
    .parse(await response.json()).access_token;
}

export async function insertCalendarEvent(
  calendarId: string,
  event: ReturnType<typeof buildCalendarEvent>,
) {
  if (!/^[A-Za-z0-9._%+-]+@group\.calendar\.google\.com$/.test(calendarId))
    return false;
  const signal = AbortSignal.timeout(10000);
  const token = await accessToken(signal);
  // Next.js の fetch ログに宛先 URL を渡さず、予定 ID を含むレスポンスも読み取らない。
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
  return new Promise<boolean>((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "POST",
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      },
      (res) => {
        res.resume();
        resolve(
          res.statusCode !== undefined &&
            res.statusCode >= 200 &&
            res.statusCode < 300,
        );
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(event));
  });
}
