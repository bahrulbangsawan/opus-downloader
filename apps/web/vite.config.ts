import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import {
  type Connect,
  type Plugin,
  type PreviewServer,
  type ProxyOptions,
  type ViteDevServer,
  defineConfig,
} from "vite";

// Upstream Opus API. HTTPS only — `secure: true` rejects invalid certs so we
// never fall back to a non-TLS connection. [ASVS V12]
const OPUS_API_TARGET = "https://api.opus.pro/api";
const OPUS_PROXY_PREFIX = "/api/opus";

/**
 * Reject whitespace and control chars (incl. CR/LF) in a header value, so a
 * hostile key can't inject into the upstream `Authorization` header. Char-code
 * based to avoid regex ambiguity; mirrors the production Worker's check.
 * [ASVS V1.2 — neutralize before use]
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

/**
 * Same-origin reverse proxy for the Opus API — LOCAL-FIRST.
 *
 * The browser calls the relative path `/api/opus/*` with the user's key on the
 * `X-Opus-Key` header (read from localStorage); this proxy rewrites the path to
 * the upstream and forwards that key as `Authorization: Bearer …`. There is NO
 * server-side secret — dev behaves exactly like the production Worker. A request
 * with no (or an unsafe) key is forwarded unauthenticated, so Opus replies 401
 * and the client prompts for one (the client also short-circuits keyless calls).
 * [ASVS V4 · V13.3 — no secret in the bundle or on the server]
 *
 * No retry/backoff is configured, so a single client request maps to a single
 * upstream request — this keeps us within the Opus 30 req/min budget. [ASVS V4]
 */
const opusProxy: Record<string, ProxyOptions> = {
  [OPUS_PROXY_PREFIX]: {
    target: OPUS_API_TARGET,
    changeOrigin: true,
    secure: true,
    // Strip the `/api/opus` prefix before forwarding upstream.
    rewrite: (path) => path.replace(new RegExp(`^${OPUS_PROXY_PREFIX}`), ""),
    configure: (proxy) => {
      proxy.on("proxyReq", (proxyReq, req) => {
        const raw = req.headers["x-opus-key"];
        const key = Array.isArray(raw) ? raw[0] : raw;
        if (typeof key === "string" && isHeaderSafe(key)) {
          proxyReq.setHeader("Authorization", `Bearer ${key}`);
        }
        // Never forward the raw key header upstream.
        proxyReq.removeHeader("x-opus-key");
      });
    },
  },
};

/**
 * Content-Security-Policy applied to dev and preview responses.
 *
 * `connect-src` is a strict allowlist: same-origin (the `/api/opus` proxy) plus
 * the Opus API and `https:` media hosts (GCS-backed export URLs used by
 * `uriForExport`). No `unsafe-inline`/`unsafe-eval` appears in script-src or
 * connect-src. [ASVS V3.4.1 / V3.5]
 *
 * In dev, `@vitejs/plugin-react` injects an inline React Fast Refresh preamble
 * and Vite injects an inline HMR snippet, so `script-src` must allow
 * `'unsafe-inline'` for the dev server only — this tooling is never part of a
 * production build. `'unsafe-eval'` is never allowed. The preview server serves
 * the real build artifact with no inline scripts, so it gets a strict
 * `script-src 'self'`. [ASVS V3.4.2]
 */
function contentSecurityPolicy(options: { dev: boolean }): string {
  const scriptSrc = options.dev
    ? // Dev only: Vite/React Fast Refresh inline preamble. Not shipped.
      "script-src 'self' 'unsafe-inline'"
    : "script-src 'self'";

  // Allowlist: same-origin proxy + Opus API + https media hosts (exports). In
  // DEV ONLY, also allow Agentation's local annotation server — the dev-only
  // toolbar reaches it at http://localhost:4747 over EventSource/fetch (plain
  // http, distinct port → not covered by `'self'` or `https:`). The strict
  // production/preview policy never includes it. [ASVS V3.5]
  const connectSrc = options.dev
    ? "connect-src 'self' https://api.opus.pro https: http://localhost:4747"
    : "connect-src 'self' https://api.opus.pro https:";

  return [
    "default-src 'self'",
    scriptSrc,
    // Tailwind/Google Fonts inject a stylesheet; inline styles are style-only
    // (no script execution) and remain isolated from script-src.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    connectSrc,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Clickjacking defense. [ASVS V3.4.4]
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * Sets security response headers on the dev and preview servers. Static hosting
 * in production should set equivalent headers at the edge/CDN.
 */
function securityHeaders(dev: boolean): Connect.NextHandleFunction {
  const csp = contentSecurityPolicy({ dev });
  return (_req, res, next) => {
    res.setHeader("Content-Security-Policy", csp);
    // Block MIME sniffing. [ASVS V3.2.2]
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  };
}

// Injects the security headers middleware into both the dev and preview servers.
function securityHeadersPlugin(): Plugin {
  return {
    name: "opus-security-headers",
    configureServer(server: ViteDevServer) {
      server.middlewares.use(securityHeaders(true));
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(securityHeaders(false));
    },
  };
}

export default defineConfig({
  server: {
    port: 3001,
    // Bind exactly :3001 or fail loudly. Without this, Vite silently drifts to
    // the next free port (e.g. :3002) on a collision — and a server reached on
    // a port WITHOUT this proxy returns the SPA HTML shell for `/api/opus/*`,
    // which the client rejects as `invalid_response`. Fail loud instead so the
    // canonical, proxy-backed URL is unambiguous.
    strictPort: true,
    proxy: opusProxy,
  },
  preview: {
    // Same fail-loud guarantee for the preview server.
    strictPort: true,
    proxy: opusProxy,
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    securityHeadersPlugin(),
    tailwindcss(),
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
  ],
});
