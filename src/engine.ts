// The plugin's one network seam. Every request goes to the Bevia app on this computer (127.0.0.1) and nowhere else:
// the host is fixed here and no caller can change it.
//
// A Logseq plugin runs in a sandboxed page with no file access, and a page's own `fetch` to another address is held to
// the browser's cross-origin rules. So requests are handed to Logseq itself (its request API), which sends them from
// the desktop app. Two routes reach that API: Logseq's own `logseq.Request`, and, when the plugin's page can't touch
// Logseq's window directly, the same call through the plugin bridge.

import "@logseq/libs";

const HOST = "127.0.0.1";

export interface Reply {
  /** The HTTP status, or 0 when this Logseq doesn't report one. */
  status: number;
  json: unknown;
}

export class Unreachable extends Error {}

/** A port typed or pasted by the person. Only this computer is accepted: a bare number, or an address on 127.0.0.1 or
 *  localhost. Any other host is refused. */
export function portFrom(input: string): { port: number } | { refused: string } {
  const raw = input.trim();
  if (!raw) return { refused: "Type the port number the Bevia app shows." };
  let portText = raw;
  if (!/^\d+$/.test(raw)) {
    let u: URL;
    try {
      u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
    } catch {
      return { refused: "That isn't a port number." };
    }
    const host = u.hostname.toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost") return { refused: "Bevia only connects on this computer. Type the port number alone." };
    portText = u.port;
  }
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { refused: "That isn't a port number." };
  return { port };
}

function urlFor(port: number, path: string): string {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Unreachable("no port");
  if (!path.startsWith("/")) throw new Unreachable("bad path");
  return `http://${HOST}:${port}${path}`;
}

interface HostRequest {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  data?: string;
  returnType: "text";
  timeout: number;
  includeResponse: true;
}

/** True when this page can reach Logseq's own window (a plugin loaded from a folder, or one Logseq runs beside itself). */
function canTouchHost(): boolean {
  try {
    return window !== window.top && !!(window.top as unknown as { logseq?: { api?: unknown } }).logseq?.api;
  } catch {
    return false;
  }
}

/** Hand one request to Logseq. Resolves with whatever Logseq hands back; rejects when nothing answered. */
async function viaLogseq(opts: HostRequest): Promise<unknown> {
  if (canTouchHost()) {
    return await (logseq.Request._request as (o: unknown) => Promise<unknown>)(opts);
  }
  // The same request through the plugin bridge: Logseq answers with a request id, then sends the reply as an event the
  // request client already listens for.
  const id: unknown = await (logseq as unknown as { _execCallableAPIAsync(m: string, ...a: unknown[]): Promise<unknown> })._execCallableAPIAsync("exper_request", logseq.baseInfo.id, opts);
  if (typeof id !== "string" && typeof id !== "number") throw new Unreachable("Logseq couldn't send the request");
  return await new Promise<unknown>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Unreachable("timeout")), opts.timeout + 5000);
    logseq.Request.once(`task_callback_${id}`, (payload: unknown) => {
      window.clearTimeout(timer);
      if (payload instanceof Error) reject(payload);
      else resolve(payload);
    });
  });
}

function parse(text: unknown): unknown {
  if (typeof text !== "string") return text ?? null;
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** The status of a reply from a Logseq that hands back only the body: Bevia's own error words say which refusal it was. */
function statusFromBody(json: unknown): number {
  const err = (json as { error?: unknown } | null)?.error;
  if (typeof err !== "string") return json === null ? 0 : 200;
  if (err === "unauthorized") return 401;
  if (err === "not_loopback" || err.startsWith("forbidden") || err === "proof") return 403;
  return 400;
}

/** One call to the Bevia app on this computer. Throws Unreachable when nothing answers. */
export async function call(port: number, method: "GET" | "POST", path: string, body?: unknown, token?: string, timeoutMs = 300_000): Promise<Reply> {
  const opts: HostRequest = {
    url: urlFor(port, path),
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { data: JSON.stringify(body) } : {}),
    returnType: "text",
    timeout: timeoutMs,
    includeResponse: true,
  };
  let got: unknown;
  try {
    got = await viaLogseq(opts);
  } catch {
    throw new Unreachable("no answer");
  }
  if (got instanceof Error) throw new Unreachable("no answer");
  // A newer Logseq hands back the whole response; an older one only its body.
  const whole = got as { status?: unknown; body?: unknown } | null;
  if (whole && typeof whole === "object" && typeof whole.status === "number" && "body" in whole) {
    return { status: whole.status, json: parse(whole.body) };
  }
  const json = parse(got);
  if (json === null) throw new Unreachable("no answer");
  return { status: statusFromBody(json), json };
}

/** True when Bevia answers on this port of this computer. */
export async function beviaAnswers(port: number): Promise<boolean> {
  try {
    const res = await call(port, "GET", "/health", undefined, undefined, 2500);
    return (res.json as { service?: unknown } | null)?.service === "bevia-local";
  } catch {
    return false;
  }
}

export const ok = (r: Reply): boolean => (r.status === 0 || (r.status >= 200 && r.status < 300)) && !(r.json as { error?: unknown } | null)?.error;
