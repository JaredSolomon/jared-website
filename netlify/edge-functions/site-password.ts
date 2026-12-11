// Password-protects the whole site, including static files in public/ and the API routes.
// Set the password as the SITE_PASSWORD environment variable in Netlify
// (Site configuration → Environment variables). If it isn't set, the site stays locked.
// Changing the password signs everyone out.

const COOKIE = "site_auth";
const MAX_AGE = 60 * 60 * 24 * 30; // stay signed in for 30 days

type Ctx = { cookies: { get(name: string): string | undefined } };

async function tokenFor(password: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode("site-auth-v1"));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function safeNext(value: unknown): string {
  const next = typeof value === "string" ? value : "/";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function loginPage(next: string, failed: boolean, status = 401): Response {
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Sign in</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0f;color:#fff;font:16px/1.5 Inter,system-ui,sans-serif;padding:16px}
.card{width:100%;max-width:380px;background:#ffffff0d;border:1px solid #ffffff1a;border-radius:18px;padding:32px;text-align:center}
.icon{width:64px;height:64px;border-radius:50%;background:#ffffff0d;display:grid;place-items:center;font-size:28px;margin:0 auto 16px}
h1{font-size:24px;margin:0 0 6px}p{color:#9ca3af;margin:0 0 22px;font-size:14px}
input{width:100%;min-height:48px;border-radius:12px;border:1px solid #ffffff26;background:#00000059;color:#fff;font-size:16px;padding:0 14px;margin-bottom:12px}
input:focus{outline:2px solid #8b5cf6;outline-offset:1px}
button{width:100%;min-height:48px;border:0;border-radius:12px;background:#8b5cf6;color:#fff;font-weight:600;font-size:16px;cursor:pointer}
.err{color:#f87171;font-size:14px;margin:0 0 12px}
</style></head><body>
<form class="card" method="post" action="/__login">
<div class="icon">🔒</div><h1>Private site</h1><p>Enter the password to continue.</p>
${failed ? '<div class="err" role="alert">Wrong password. Try again.</div>' : ""}
<input type="password" name="password" placeholder="Password" autocomplete="current-password" autofocus required aria-label="Password">
<input type="hidden" name="next" value="${escapeHtml(next)}">
<button type="submit">Unlock</button>
</form></body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" },
  });
}

export default async (request: Request, context: Ctx) => {
  // @ts-ignore Netlify global is provided by the edge runtime
  const password: string | undefined = Netlify.env.get("SITE_PASSWORD");
  if (!password) {
    return new Response("This site is locked: SITE_PASSWORD is not set in Netlify.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const url = new URL(request.url);
  const expected = await tokenFor(password);

  if (url.pathname === "/__login" && request.method === "POST") {
    const form = await request.formData();
    const next = safeNext(form.get("next"));
    const given = String(form.get("password") ?? "");
    if (sameString(await tokenFor(given), expected)) {
      return new Response(null, {
        status: 303,
        headers: {
          location: next,
          "set-cookie": `${COOKIE}=${expected}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`,
          "cache-control": "no-store",
        },
      });
    }
    return loginPage(next, true);
  }

  if (url.pathname === "/__logout") {
    return new Response(null, {
      status: 303,
      headers: { location: "/", "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`, "cache-control": "no-store" },
    });
  }

  const cookie = context.cookies.get(COOKIE) ?? "";
  if (cookie && sameString(cookie, expected)) return; // signed in: serve the page as normal

  if (url.pathname.startsWith("/api/")) {
    return new Response(JSON.stringify({ error: "Not signed in" }), {
      status: 401,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  return loginPage(url.pathname + url.search, false);
};

export const config = { path: "/*" };
