import https from "node:https";
import dns from "node:dns";
import net from "node:net";

// Outgoing HTTPS for merchant-configured webhooks, with SSRF protection:
// https only, no credentials in the URL, no redirects, and every resolved
// address is checked at connect time (so DNS rebinding cannot reach private IPs).

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local / cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast + reserved
    );
  }
  if (net.isIPv6(ip)) {
    // Allowlist: only global unicast 2000::/3 is public. This also rejects
    // IPv4-mapped forms (::ffff:7f00:1), ULA, link-local, multicast, NAT64.
    const v = ip.toLowerCase();
    if (!/^[23][0-9a-f]{0,3}:/.test(v)) return true;
    return /^2001:0?db8:/.test(v) || /^2002:/.test(v); // documentation, 6to4 (can embed private IPv4)
  }
  return true;
}

/** Returns an error message, or null when the URL is acceptable. */
export function validateWebhookUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "Not a valid URL.";
  }
  if (u.protocol !== "https:") return "Only https:// URLs are allowed.";
  if (u.username || u.password) return "Put credentials in the custom header, not in the URL.";
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return "Local / internal hosts are not allowed.";
  }
  if (net.isIP(host) && isPrivateIp(host)) return "Private or local IP addresses are not allowed.";
  return null;
}

type LookupCb = (err: Error | null, address?: string | dns.LookupAddress[], family?: number) => void;

function safeLookup(hostname: string, options: dns.LookupOptions, cb: LookupCb) {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return cb(err);
    if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) {
      return cb(new Error(`Blocked: ${hostname} resolves to a private or local address`));
    }
    if (options.all) return cb(null, addresses);
    cb(null, addresses[0].address, addresses[0].family);
  });
}

export type HttpResult = { status: number; body: string } | { status: 0; error: string };

type RequestInit = { method: string; headers: Record<string, string>; body: string; timeoutMs?: number };

/**
 * Opt-in redirect following, restricted to an exact host allowlist (e.g. Google Apps Script's
 * script.google.com -> script.googleusercontent.com hop). Without it, redirects are not followed.
 */
export type RedirectPolicy = { allowHosts: string[]; max: number };

/**
 * Decides whether a redirect may be followed. Pure, so it can be unit-tested.
 * 301/302/303 switch to GET without a body (browser semantics; Apps Script relies on this),
 * 307/308 keep method and body. The target must be https and on the allowlist.
 */
export function nextRedirect(
  fromUrl: string,
  status: number,
  location: string | undefined,
  init: RequestInit,
  policy: RedirectPolicy,
): { url: string; init: RequestInit } | { error: string } {
  if (!location) return { error: `HTTP ${status} redirect without a Location header` };
  let target: URL;
  try {
    target = new URL(location, fromUrl);
  } catch {
    return { error: "Invalid redirect location" };
  }
  if (target.protocol !== "https:") return { error: "Refused a redirect to a non-https URL" };
  if (!policy.allowHosts.includes(target.hostname.toLowerCase())) {
    return { error: `Refused a redirect to ${target.hostname} (not an allowed host)` };
  }
  const keep = status === 307 || status === 308;
  const headers = { ...init.headers };
  if (!keep) delete headers["Content-Type"];
  return {
    url: target.toString(),
    init: { ...init, method: keep ? init.method : "GET", body: keep ? init.body : "", headers },
  };
}

function requestOnce(
  url: string,
  init: RequestInit,
): Promise<{ status: number; body: string; location?: string } | { status: 0; error: string }> {
  const invalid = validateWebhookUrl(url);
  if (invalid) return Promise.resolve({ status: 0, error: invalid });
  const u = new URL(url);
  return new Promise((resolve) => {
    const req = https.request(
      u,
      {
        method: init.method,
        headers: { ...init.headers, ...(init.body ? { "Content-Length": String(Buffer.byteLength(init.body)) } : {}) },
        lookup: safeLookup as unknown as typeof dns.lookup,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size <= 64 * 1024) chunks.push(c);
          else res.destroy();
        });
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            location: typeof res.headers.location === "string" ? res.headers.location : undefined,
          });
        };
        res.on("end", done);
        res.on("close", done);
      },
    );
    req.setTimeout(init.timeoutMs ?? 10_000, () => req.destroy(new Error("Timed out after 10s")));
    req.on("error", (e) => resolve({ status: 0, error: e.message }));
    req.end(init.body || undefined);
  });
}

export async function safeRequest(url: string, init: RequestInit, redirect?: RedirectPolicy): Promise<HttpResult> {
  let current = url;
  let currentInit = init;
  for (let hop = 0; ; hop++) {
    const res = await requestOnce(current, currentInit);
    if ("error" in res) return res;
    const isRedirect = res.status >= 300 && res.status < 400 && res.status !== 304;
    if (!isRedirect || !redirect) return { status: res.status, body: res.body };
    if (hop >= redirect.max) return { status: 0, error: "Too many redirects" };
    const next = nextRedirect(current, res.status, res.location, currentInit, redirect);
    if ("error" in next) return { status: 0, error: next.error };
    current = next.url;
    currentInit = next.init;
  }
}
