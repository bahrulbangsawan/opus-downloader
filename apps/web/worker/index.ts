// ─────────────────────────────────────────────────────────────────────────
// Cloudflare Worker — static SPA host + same-origin Opus API proxy.
//
// This is the production counterpart of the Vite dev server. It does two jobs:
//
//   1. `/api/opus/*` → a thin, SAME-ORIGIN reverse proxy to the Opus API. The
//      browser sends the user's key on the `X-Opus-Key` header (it lives in
//      that browser's localStorage — see `src/lib/api-key.ts`); the Worker
//      forwards it upstream as `Authorization: Bearer …`. The Worker is
//      stateless: it NEVER stores, caches, or logs the key. This is what keeps
//      the app local-first while still working around the Opus API's lack of
//      browser CORS — nothing is provisioned server-side.
//
//   2. Everything else → the static SPA from the `ASSETS` binding, with the
//      SPA fallback (`not_found_handling: "single-page-application"`) handled by
//      the assets runtime so client routes like `/settings` resolve to
//      `index.html`.
//
// Every response — asset or API — passes through `withSecurityHeaders`, so the
// strict CSP / HSTS / anti-clickjacking headers the app relies on are present
// in production exactly as they are under the Vite dev/preview servers. (This
// is why `run_worker_first` is `true` in wrangler.jsonc.)
//
// Security posture [ASVS V1.2 · V4 · V12 · V16.5]:
//   • SSRF-safe: the upstream host is a FIXED constant; only the path + query
//     come from the client, appended to it. The client cannot redirect the
//     proxy to another host.
//   • Header-injection-safe: the forwarded key is validated (no whitespace or
//     control chars) before it touches the Authorization header.
//   • Least privilege: only GET is proxied; no client cookies/headers are
//     forwarded upstream; responses carry `Cache-Control: no-store`.
//   • Fail-secure + quiet: errors return a generic JSON shape; the key and raw
//     upstream bodies are never logged.
// ─────────────────────────────────────────────────────────────────────────

interface Env {
  /** Static assets binding (the built SPA in `./dist`). */
  ASSETS: { fetch(input: Request): Promise<Response> };
}

/** Fixed upstream. HTTPS only; the client can never change the host (SSRF). */
const OPUS_API_BASE = "https://api.opus.pro/api";

/** Same-origin prefix the SPA calls; stripped before forwarding upstream. */
const PROXY_PREFIX = "/api/opus";

/** Header the browser uses to carry the user's locally-stored key. */
const KEY_HEADER = "X-Opus-Key";

/**
 * Content-Security-Policy + companion security headers, mirroring the Vite
 * preview server's strict (non-dev) policy. `connect-src` allows same-origin
 * (the proxy) plus `https:` media hosts used by client-side clip downloads.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  "connect-src 'self' https://api.opus.pro https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * Reject whitespace + control chars (incl. CR/LF) and bound the length, so a
 * hostile key can't inject into the upstream `Authorization` header. Char-code
 * based to avoid regex ambiguity; mirrors the Vite proxy's `isHeaderSafe`.
 */
function isHeaderSafe(value: string): boolean {
  if (value.length === 0 || value.length > 1024) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0 controls + space (<= 0x20) and DEL (0x7F).
    if (code <= 0x20 || code === 0x7f) return false;
  }
  return true;
}

/** Minimal, secret-free JSON error. The SPA only branches on HTTP status. */
function jsonError(code: string, status: number): Response {
  return new Response(JSON.stringify({ error: code }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/**
 * Proxy a single `/api/opus/*` GET to the Opus API, injecting the user's key as
 * a bearer. Returns the upstream status + body verbatim under a clean, minimal
 * set of headers (no upstream cookies/CORS leak through).
 */
async function handleOpus(request: Request): Promise<Response> {
  // Only GET is ever needed (the SPA reads clips); reject the rest.
  if (request.method !== "GET") return jsonError("method_not_allowed", 405);

  const key = (request.headers.get(KEY_HEADER) ?? "").trim();
  if (key.length === 0) return jsonError("missing_key", 401);
  if (!isHeaderSafe(key)) return jsonError("invalid_key", 400);

  // Build the upstream URL from the FIXED base + the client-supplied path and
  // query only. The host is never client-controlled. [ASVS V12 — anti-SSRF]
  const url = new URL(request.url);
  const subPath = url.pathname.slice(PROXY_PREFIX.length); // leading "/…" or ""
  const upstreamUrl = `${OPUS_API_BASE}${subPath}${url.search}`;

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      },
    });
  } catch {
    // Network/DNS/TLS failure reaching Opus — fail closed, no detail leaked.
    return jsonError("upstream_unreachable", 502);
  }

  // Stream the body through with the upstream status, but only headers we
  // control. Never proxy Set-Cookie/CORS/etc. from upstream.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") ?? "application/json",
      "Cache-Control": "no-store",
    },
  });
}

/** Clone a response with the app's security headers layered on top. */
function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  // Block MIME sniffing. [ASVS V3.2.2]
  headers.set("X-Content-Type-Options", "nosniff");
  // Clickjacking defense (belt-and-braces with frame-ancestors). [ASVS V3.4.4]
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // Edge is always HTTPS — enforce it for two years incl. subdomains. [ASVS V12]
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    const response =
      url.pathname === PROXY_PREFIX || url.pathname.startsWith(`${PROXY_PREFIX}/`)
        ? await handleOpus(request)
        : await env.ASSETS.fetch(request);

    return withSecurityHeaders(response);
  },
};
