import { allowOwner, sameOrigin, sessionCookie, unauthorized } from "@/lib/access";

export function GET(request: Request) {
  const signedIn = allowOwner(request);
  const failed = new URL(request.url).searchParams.has("failed");
  return new Response(`<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Riftlynx | Owner access</title><link rel="icon" href="/riftlynx.svg">
    <style>
      body{margin:0;background:#090e16;color:#e8eff5;font:16px system-ui;display:grid;min-height:100svh;place-items:center}
      main{width:min(86vw,360px)}img{width:58px}h1{font-size:26px}p{line-height:1.55;color:#aab9cb}
      input,button{display:block;box-sizing:border-box;width:100%;font:inherit;border:1px solid #354352;border-radius:8px;padding:13px;background:#101926;color:white;margin:12px 0}
      button{background:#56e4c2;color:#051a18;font-weight:650;cursor:pointer}a{color:#56e4c2}
    </style></head><body><main><img src="/riftlynx.svg" alt="Riftlynx"><h1>Owner access</h1>
    <p>${signedIn ? "You are signed in on this device." : "Unlock the private watchlist, journal and AI tools for 12 hours."}</p>
    ${failed ? "<p role=alert>Sign-in failed. Check your owner password.</p>" : ""}
    <form method="post" action="/owner">
      ${signedIn ? '<input type="hidden" name="logout" value="yes">' : '<label>Owner password<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>'}
      <button>${signedIn ? "Sign out" : "Sign in"}</button>
    </form><p><a href="/">Return to Riftlynx</a></p><p>Research mode &middot; Trading disabled</p></main></body></html>`, {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
    });
}

export async function POST(request: Request) {
  if (!sameOrigin(request) || !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
    return unauthorized();
  const form = new URLSearchParams(await request.text());
  const logout = form.get("logout") === "yes";
  const token = sessionCookie(logout ? "" : form.get("password") || " ");
  const headers = new Headers({ "Cache-Control": "no-store", Location: token ? "/" : "/owner?failed" });
  if (token) headers.set("Set-Cookie", token);
  return new Response(null, { status: 303, headers });
}
