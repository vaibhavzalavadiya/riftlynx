import { timingSafeEqual, createHmac } from "node:crypto";

const ttl = 12 * 60 * 60;
const cookie = "__Host-riftlynx";
const dev = process.env.NODE_ENV === "development";

function equal(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function allowJob(request: Request) {
  const secret = process.env.CRON_SECRET;
  return dev || (!!secret && equal(request.headers.get("authorization") ?? "", "Bearer " + secret));
}

export function unauthorized() {
  return Response.json({ error: "Authentication required" }, {
    status: 401, headers: { "Cache-Control": "private, no-store" },
  });
}

function sign(password: string, expiry: string) {
  return createHmac("sha256", password).update("riftlynx-owner:" + expiry).digest("hex");
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !!origin && origin === (process.env.RIFTLYNX_SITE_URL || new URL(request.url).origin);
}

export function allowOwner(request: Request) {
  if (dev) return true;
  if (request.method !== "GET" && request.method !== "HEAD" && !sameOrigin(request)) return false;
  const password = process.env.RIFTLYNX_OWNER_PASSWORD;
  const value = request.headers.get("cookie")?.split(/;\s*/).find(s => s.startsWith(cookie + "="));
  if (!password || !value) return false;
  const [end, signature] = value.slice(cookie.length + 1).split(".");
  return !!signature && Number(end) > Date.now() && equal(signature, sign(password, end));
}

export function sessionCookie(input: string) {
  const password = process.env.RIFTLYNX_OWNER_PASSWORD;
  const flags = "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=";
  if (!input) return cookie + "=" + flags + "0";
  if (!password || !equal(input, password)) return null;
  const end = String(Date.now() + ttl * 1000);
  return cookie + "=" + end + "." + sign(password, end) + flags + ttl;
}
