// The link between this graph and the Bevia app on this computer: finding the app, connecting once, asking it to read
// the graph, and sending each call with this plugin's own key. The key is kept in the plugin's settings on this
// computer (outside the graph, so it never syncs with your notes).

import "@logseq/libs";
import { beviaAnswers, call, ok, Unreachable } from "./engine";
import { CLOSED_LINE, mcpCall, NO_ANSWER_LINE } from "./replies";

export type Link =
  | { state: "noport" } // this plugin doesn't know where Bevia answers yet
  | { state: "closed" } // Bevia isn't answering on this computer
  | { state: "unpaired"; port: number } // Bevia is open; this plugin has no key for it
  | { state: "waiting"; port: number; token: string } // Bevia knows this graph, and waits for its owner to let it in
  | { state: "linked"; port: number; token: string };

export const KEYS_PLACE = "Settings → Out of Bevia → Keys";
const PROOF_KEY = ".bevia-pair-proof";

export class BeviaError extends Error {}

interface Saved {
  port?: number;
  tokens?: Record<string, string | null>;
}
const saved = (): Saved => (logseq.settings ?? {}) as Saved;

export interface Graph {
  name: string;
  path: string;
  /** A graph kept as files in a folder. Bevia reads those; a graph kept in a database has no pages on disk to read. */
  files: boolean;
}

export async function currentGraph(): Promise<Graph | null> {
  const g = await logseq.App.getCurrentGraph();
  if (!g?.path) return null;
  return { name: g.name || g.path.split(/[\\/]/).pop() || "graph", path: g.path, files: (g.url ?? "").startsWith("logseq_local_") };
}

export const nameFor = (g: Graph): string => `Logseq: ${g.name}`;

/** The line a person reads for each state that can't answer. */
export function lineFor(link: Link, graph: Graph | null): string {
  if (link.state === "closed") return CLOSED_LINE;
  if (link.state === "noport" || link.state === "unpaired") return "This graph isn't connected to Bevia yet. Open Bevia Home and press Connect this graph.";
  if (link.state === "waiting") return `Bevia is waiting for you to let this graph in. In the Bevia app, open ${KEYS_PLACE} and press Allow next to "${graph ? nameFor(graph) : "Logseq"}".`;
  return "";
}

/** The port the Bevia app leaves for this plugin in the plugin's own storage folder (`~/.logseq/storages/<plugin id>/
 *  engine-port`, written by the app each time it starts a World), so nobody types one. A plugin can't look in other
 *  apps' folders, but it can read its own storage. */
async function hintedPort(): Promise<number | null> {
  try {
    const n = parseInt(String((await logseq.FileStorage.getItem("engine-port")) ?? "").trim(), 10);
    return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : null;
  } catch {
    return null;
  }
}

async function keyState(port: number, token: string): Promise<"linked" | "waiting" | "rejected" | "unreachable"> {
  try {
    const res = await call(port, "GET", "/whoami", undefined, token, 5000);
    if (!ok(res)) return "rejected";
    const j = res.json as { capabilities?: unknown; pending?: unknown } | null;
    const can = Array.isArray(j?.capabilities) ? (j.capabilities as unknown[]) : null;
    const pending = Array.isArray(j?.pending) ? (j.pending as unknown[]) : [];
    return can && !can.includes("ask") && pending.length > 0 ? "waiting" : "linked";
  } catch {
    return "unreachable";
  }
}

/** Where things stand right now. `typedPort` is a port the person just typed. */
export async function resolve(typedPort?: number): Promise<Link> {
  const candidates = [typedPort, saved().port, await hintedPort()].filter((p): p is number => typeof p === "number");
  if (candidates.length === 0) return { state: "noport" };
  let port: number | null = null;
  for (const p of [...new Set(candidates)]) {
    if (await beviaAnswers(p)) {
      port = p;
      break;
    }
  }
  if (port === null) return { state: "closed" };
  if (saved().port !== port) await logseq.updateSettings({ port });
  const token = saved().tokens?.[String(port)];
  if (!token) return { state: "unpaired", port };
  const state = await keyState(port, token);
  if (state === "linked") return { state: "linked", port, token };
  if (state === "waiting") return { state: "waiting", port, token };
  if (state === "rejected") {
    await logseq.updateSettings({ tokens: { [String(port)]: null } });
    return { state: "unpaired", port };
  }
  return { state: "closed" };
}

/** Proof that this plugin sits in this graph: a fresh value written into the plugin's own folder inside the graph
 *  (`assets/storages/<plugin>/`), sent with the request. The Bevia app reads it there and removes it. */
async function proofFor(graph: Graph): Promise<{ vault_path: string; proof_path: string; proof: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const proof = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  await logseq.Assets.makeSandboxStorage().setItem(PROOF_KEY, proof);
  return { vault_path: graph.path, proof_path: `assets/storages/${logseq.baseInfo.id}/${PROOF_KEY}`, proof };
}

async function clearProof(): Promise<void> {
  try {
    await logseq.Assets.makeSandboxStorage().removeItem(PROOF_KEY);
  } catch {
    /* already gone */
  }
}

/** One click: ask the Bevia app on this computer for a key for this graph. The graph proves its folder, so Bevia lets
 *  it ask and keep straight away. Without that proof the key waits for Allow in the app. */
export async function connect(graph: Graph, typedPort?: number): Promise<Link> {
  const link = await resolve(typedPort);
  if (link.state === "noport" || link.state === "closed" || link.state === "linked") return link;
  try {
    let claim: Awaited<ReturnType<typeof proofFor>> | null = null;
    try {
      claim = await proofFor(graph);
    } catch {
      claim = null; // no proof could be written: the key then waits for Allow
    }
    const res = await call(link.port, "POST", "/pair/local", { name: nameFor(graph), kind: "logseq", ...(claim ?? {}) }, link.state === "waiting" ? link.token : undefined, 10_000);
    const j = res.json as { token?: unknown } | null;
    if (!ok(res) || typeof j?.token !== "string" || !j.token) throw new BeviaError("Bevia couldn't connect this graph. Update the Bevia app, then try again.");
    await logseq.updateSettings({ port: link.port, tokens: { [String(link.port)]: j.token } });
  } catch (e) {
    if (e instanceof Unreachable) return { state: "closed" };
    throw e;
  } finally {
    await clearProof();
  }
  return resolve(link.port);
}

/** Read this graph: ask the Bevia app to read the graph's folder where it is. The plugin sends the folder's path and a
 *  one-time proof, never any note text. */
export async function readGraph(graph: Graph): Promise<string> {
  const link = await resolve();
  if (link.state !== "linked") throw new BeviaError(lineFor(link, graph));
  try {
    const res = await call(link.port, "POST", "/vault/read", await proofFor(graph), link.token, 15_000);
    if (ok(res)) return "Bevia is reading this graph. It starts within about half a minute; the Bevia app shows how far it has got.";
    if (res.status === 401) throw new BeviaError(`Press Allow next to "${nameFor(graph)}" in the Bevia app (${KEYS_PLACE}), then try again.`);
    if (res.status === 404) throw new BeviaError("This Bevia app is older than this plugin. Update the Bevia app, then try again.");
    throw new BeviaError("Bevia couldn't start reading this graph. Try again.");
  } catch (e) {
    if (e instanceof Unreachable) throw new BeviaError(CLOSED_LINE);
    throw e;
  } finally {
    await clearProof();
  }
}

let rpcId = 1;

/** One tool call through the app's door. Throws a BeviaError with a line to show when it can't be sent. */
export async function tool(name: string, args: Record<string, unknown>, known?: Extract<Link, { state: "linked" }>): Promise<unknown> {
  const link = known ?? (await resolve());
  if (link.state !== "linked") throw new BeviaError(lineFor(link, await currentGraph()));
  let res;
  try {
    res = await call(link.port, "POST", "/mcp", mcpCall(rpcId++, name, args), link.token);
  } catch {
    throw new BeviaError(CLOSED_LINE);
  }
  if (res.status === 401) {
    const now = await resolve();
    throw new BeviaError(now.state === "linked" ? "The Bevia app knows this graph, but doesn't let it do that yet." : lineFor(now, await currentGraph()));
  }
  if (res.status >= 400) throw new BeviaError(NO_ANSWER_LINE);
  return res.json;
}
