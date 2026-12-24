import type { Env } from "../env.js";

type Fetch = (req: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response>;

const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https://upload.wikimedia.org https://commons.wikimedia.org https://imagery.nationalmap.gov https://data.geopf.fr https://service.pdok.nl https://www.ign.es https://wms.geo.admin.ch; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=15552000",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};

/** Serves the admin app's own files and passes everything else to the API. The files hold no data. Each is [type, body], plus "base64" for binary ones. */
export function serveFiles(files: Record<string, string[]>, next: Fetch): Fetch {
  return (req, env, ctx) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next(req, env, ctx);
    const { pathname } = new URL(req.url);
    if (pathname === "/" || pathname === "/admin") return new Response(null, { status: 302, headers: { location: "/admin/" } });
    const file = Object.hasOwn(files, pathname) ? files[pathname] : undefined;
    if (!file) return next(req, env, ctx);
    // Asset names change with their content, so they can be kept. The page itself is always checked.
    const cache = pathname.startsWith("/admin/assets/") ? "private, max-age=31536000, immutable" : pathname.startsWith("/admin/fonts/") ? "private, max-age=604800" : "no-cache";
    const body = file[2] === "base64" ? Uint8Array.from(atob(file[1]!), (ch) => ch.charCodeAt(0)) : file[1];
    return new Response(req.method === "HEAD" ? null : body, { headers: { ...HEADERS, "content-type": file[0]!, "cache-control": cache } });
  };
}
