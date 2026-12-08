// Bevia for Logseq: Bevia Home (get the app, connect this graph, read this graph), Ask and Coach in a panel on the
// right, and three block commands (check, keep, ask about this page). The plugin never edits a page.

import "@logseq/libs";
import type { BlockEntity } from "@logseq/libs/dist/LSPlugin";
import "./style.css";
import { askTurn, checkClaim, coachTurn, keepBlock, type ChatTurn } from "./chat";
import { portFrom } from "./engine";
import { BeviaError, connect, currentGraph, lineFor, readGraph, resolve, tool, type Graph, type Link } from "./link";
import { blockWords, keepLine, LOOKING_AT_EXCERPT, sourceAndDate, statusReplyOf, type AskOption, type KeepWho, type SourcedItem } from "./replies";

// ── Small DOM helpers (text only: nothing from Bevia or a page is ever set as HTML) ────────────────────────────────

type Child = Node | string | null | false | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}
function button(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = h("button", { class: `btn ${cls}`.trim(), type: "button" }, label);
  b.addEventListener("click", onClick);
  return b;
}
/** Text as written, with **bold** shown bold. */
function words(text: string, cls = "words"): HTMLElement {
  const el = h("div", { class: cls });
  for (const part of text.split(/(\*\*[^*\n]+\*\*)/)) {
    if (/^\*\*[^*\n]+\*\*$/.test(part)) el.append(h("strong", {}, part.slice(2, -2)));
    else if (part) el.append(part);
  }
  return el;
}
function sourced(items: SourcedItem[]): HTMLElement {
  const list = h("ul", { class: "sourced" });
  for (const it of items) {
    const from = sourceAndDate(it);
    const open = it.link ? h("a", { class: "open", href: "#", title: it.link }, "Open source") : null;
    open?.addEventListener("click", (e) => { e.preventDefault(); void logseq.App.openExternalLink(it.link as string); });
    list.append(h("li", {}, h("div", {}, it.said), from || open ? h("div", { class: "from" }, from, open ? " · " : "", open) : null));
  }
  return list;
}

// ── State ─────────────────────────────────────────────────────────────

type Tab = "home" | "chat";
type Mode = "ask" | "coach";
let tab: Tab = "home";
let mode: Mode = "ask";
let link: Link = { state: "noport" };
let graph: Graph | null = null;
let world: string | null = null;
let homeNote = "";
let typedPort = "";
/** The port box is a fallback for a Bevia app too old to leave its port for this plugin: shown only when asked for. */
let showPort = false;
let busy = false;
let lookingAt: { title: string; excerpt: string } | null = null;
let pendingClarify: { question: string; attemptsUsed: number } | null = null;
let chatId = crypto.randomUUID();
const askHistory: ChatTurn[] = [];
const coachThread: Array<{ speaker: "her" | "coach"; text: string }> = [];
let coachGoal = "";

const root = document.getElementById("app") as HTMLElement;
const statusEl = h("div", { class: "status" });
function paintStatus(): void {
  statusEl.className = `status ${link.state}`;
  statusEl.textContent = statusText();
}
const messages = h("div", { class: "messages" });

function say(node: HTMLElement, who: "person" | "bevia" | "note" = "bevia"): HTMLElement {
  const m = h("div", { class: `msg ${who}` }, node);
  messages.append(m);
  m.scrollIntoView({ block: "end" });
  return m;
}
const note = (text: string): HTMLElement => say(h("div", { class: "quiet" }, text), "note");

// ── Where things stand ────────────────────────────────────────────────

async function refresh(): Promise<void> {
  graph = await currentGraph();
  try {
    link = await resolve();
  } catch {
    link = { state: "closed" };
  }
  world = null;
  if (link.state === "linked") {
    try {
      world = statusReplyOf(await tool("bevia_status", {}, link)).world;
    } catch {
      world = null;
    }
  }
  // The chat keeps what is being typed: only its status line changes.
  if (tab === "chat" && statusEl.isConnected) paintStatus();
  else render();
}

function statusText(): string {
  if (link.state === "linked") return ["Bevia is open", world].filter(Boolean).join(" · ");
  return lineFor(link, graph);
}

// ── Bevia Home ────────────────────────────────────────────────────────

async function downloadFor(): Promise<{ url: string; label: string }> {
  const ua = navigator.userAgent;
  if (/Mac/i.test(ua)) {
    let arch = "";
    try {
      arch = (await (navigator as unknown as { userAgentData?: { getHighEntropyValues(k: string[]): Promise<{ architecture?: string }> } }).userAgentData?.getHighEntropyValues(["architecture"]))?.architecture ?? "";
    } catch {
      arch = "";
    }
    return arch === "x86" ? { url: "https://www.bevia.co/download/mac-intel", label: "Download Bevia for Mac (Intel)" } : { url: "https://www.bevia.co/download/mac", label: "Download Bevia for Mac" };
  }
  if (/Windows/i.test(ua)) return { url: "https://www.bevia.co/download/windows", label: "Download Bevia for Windows" };
  return { url: "https://bevia.co", label: "Get the free Bevia app" };
}

async function onConnect(): Promise<void> {
  if (busy) return;
  if (!graph) {
    homeNote = "Open a graph first.";
    return render();
  }
  let port: number | undefined;
  if (showPort && typedPort.trim()) {
    const p = portFrom(typedPort);
    if ("refused" in p) {
      homeNote = p.refused;
      return render();
    }
    port = p.port;
  }
  busy = true;
  homeNote = "Connecting…";
  render();
  try {
    link = await connect(graph, port);
    homeNote =
      link.state === "linked" ? "Connected."
      : link.state === "noport" ? "Bevia couldn't be found on this computer. Open the Bevia app (step 1 has the download), then press Connect this graph."
      : lineFor(link, graph);
  } catch (e) {
    homeNote = e instanceof BeviaError ? e.message : "Bevia couldn't connect this graph. Try again.";
  }
  busy = false;
  await refresh();
}

async function onRead(): Promise<void> {
  if (busy || !graph) return;
  busy = true;
  homeNote = "Asking Bevia to read this graph…";
  render();
  try {
    homeNote = await readGraph(graph);
  } catch (e) {
    homeNote = e instanceof BeviaError ? e.message : "Bevia couldn't start reading this graph. Try again.";
  }
  busy = false;
  render();
}

function step(n: number, title: string, done: boolean, ...body: Child[]): HTMLElement {
  return h("section", { class: `step${done ? " done" : ""}` }, h("h3", {}, h("span", { class: "num" }, done ? "✓" : String(n)), title), ...body);
}

function homeView(): HTMLElement {
  const linked = link.state === "linked";
  // Not finding Bevia doesn't mean it isn't installed, so the download is offered, never pushed.
  const get = button("Get the free Bevia app", () => void downloadFor().then((d) => logseq.App.openExternalLink(d.url)));
  void downloadFor().then((d) => (get.textContent = d.label));
  const needsPort = link.state === "noport" || link.state === "closed";
  const typeIt = button("Bevia is open but wasn't found? Type its port", () => { showPort = true; render(); }, "bare");
  const port = h("input", { class: "field", type: "text", inputmode: "numeric", placeholder: "Port number the Bevia app shows", value: typedPort });
  port.addEventListener("input", () => (typedPort = port.value));
  const view = h(
    "div",
    { class: "home" },
    h("p", { class: "lede" }, "Bevia reads your notes and finds how they connect: what agrees, what changed, and where each idea came from. Then ask it anything, with each source and date. It runs on your computer."),
    step(1, "Open the Bevia app", link.state !== "noport" && link.state !== "closed",
      h("p", {}, link.state === "noport" || link.state === "closed" ? "Open Bevia on this computer, then press Connect this graph. No Bevia yet? It's free for Mac and Windows." : "Bevia is open on this computer."),
      link.state === "noport" || link.state === "closed" ? get : null),
    step(2, "Connect this graph", linked,
      linked ? h("p", {}, `${graph ? `"${graph.name}"` : "This graph"} is connected.`) : h("p", {}, "With Bevia open, one press connects this graph to it."),
      !linked && needsPort && showPort ? port : null,
      !linked ? button("Connect this graph", () => void onConnect(), "primary") : null,
      !linked && needsPort && !showPort && homeNote ? typeIt : null),
    step(3, "Read this graph", false,
      graph && !graph.files
        ? h("p", {}, "Bevia reads graphs kept as files in a folder. This graph is kept in a database, so there are no pages on disk for it to read. Ask, Check and Keep still work here.")
        : h("p", {}, "Bevia reads every page and journal in this graph's folder, where they are, and keeps reading as you write. Your pages are never changed."),
      linked && graph?.files ? button("Read this graph", () => void onRead(), "primary") : null,
      linked ? button("Open the chat", () => { tab = "chat"; render(); }) : null),
    homeNote ? h("p", { class: "note" }, homeNote) : null,
    h("p", { class: "quiet" }, "Everything stays on this computer. This plugin talks only to the Bevia app here, and never changes a page."),
  );
  return view;
}

// ── Chat ──────────────────────────────────────────────────────────────

async function send(text: string, clarification?: { answers: string; chosen: unknown; attempts_used: number }): Promise<void> {
  const message = text.trim();
  if ((!message && !clarification) || busy) return;
  busy = true;
  const mine = clarification ? null : say(words(message), "person");
  const waiting = note(mode === "ask" ? "Looking in your World…" : "Thinking…");
  const onKept = (kept: boolean): void => {
    if (!kept && mine) mine.append(h("div", { class: "quiet" }, "Not kept in your World."));
  };
  try {
    if (mode === "ask") {
      const question = clarification && pendingClarify ? pendingClarify.question : message;
      const reply = await askTurn({ chatId, question, history: askHistory, clarification: clarification ?? null, lookingAt, onKept });
      waiting.remove();
      if (reply.kind === "unavailable") note(reply.reason);
      else if (reply.kind === "clarify") {
        pendingClarify = { question, attemptsUsed: reply.attemptsUsed };
        const box = h("div", {}, words(reply.question));
        const answers = reply.id || reply.question;
        if (reply.multiple) {
          // Pick one or several, then ask: the picked options' values go back as one list, and only their sources are read.
          const picked = new Set<AskOption>();
          const go = button("Ask", () => { if (picked.size) void send("", { answers, chosen: [...picked].map((o) => o.value), attempts_used: reply.attemptsUsed }); }, "primary");
          go.disabled = true;
          const toggles = reply.options.map((o) => {
            const b = button(o.label, () => { if (picked.delete(o)) b.classList.remove("on"); else { picked.add(o); b.classList.add("on"); } go.disabled = picked.size === 0; });
            return b;
          });
          box.append(h("div", { class: "row" }, ...toggles), h("div", { class: "row" }, go));
        } else {
          const pick = (o: AskOption): void => void send("", { answers, chosen: o.value, attempts_used: reply.attemptsUsed });
          box.append(h("div", { class: "row" }, ...reply.options.map((o) => button(o.label, () => pick(o)))));
        }
        say(box);
      } else {
        pendingClarify = null;
        const box = h("div", {});
        if (reply.text) box.append(words(reply.text));
        if (reply.reasoning.length) box.append(h("div", { class: "reasoning" }, h("div", { class: "label" }, "Reasoning from what's in your World"), words(reply.reasoning.join(" "))));
        if (reply.general.length) box.append(h("div", { class: "general" }, h("div", { class: "label" }, "General knowledge, not from your World"), words(reply.general.join(" "))));
        if (reply.askBack) box.append(words(reply.askBack));
        if (reply.cited.length) box.append(h("div", { class: "label" }, reply.text ? "From your World" : "What the search reached in your World"), sourced(reply.cited));
        if (reply.gaps.length) box.append(h("div", { class: "label" }, "Not found in your World"), h("ul", { class: "sourced" }, ...reply.gaps.map((g) => h("li", {}, g))));
        if (!box.childNodes.length) box.append(h("div", { class: "quiet" }, "Nothing was found for these words. Try asking another way."));
        say(box);
        if (!clarification) askHistory.push({ speaker: "person", text: message });
        if (reply.text) askHistory.push({ speaker: "bevia", text: reply.text });
      }
    } else {
      const reply = await coachTurn({ chatId, message, goal: coachGoal, thread: coachThread, onKept });
      waiting.remove();
      if (reply.kind === "unavailable") note(reply.reason);
      else {
        const box = h("div", {});
        if (reply.say) box.append(words(reply.say));
        box.append(words(reply.question, "words question"));
        if (reply.options.length) box.append(h("div", { class: "row" }, ...reply.options.map((o) => button(o, () => void send(o)))));
        if (reply.evidence.length) box.append(h("div", { class: "label" }, "From your World"), h("ul", { class: "sourced" }, ...reply.evidence.map((e) => h("li", {}, e))));
        say(box);
        coachThread.push({ speaker: "her", text: message }, { speaker: "coach", text: [reply.say, reply.question].filter(Boolean).join(" ") });
      }
    }
  } finally {
    waiting.remove();
    busy = false;
  }
}

function chatView(): HTMLElement {
  const input = h("textarea", { class: "field", rows: "3", placeholder: mode === "ask" ? "Ask your World…" : "What are you thinking through?" });
  const go = (): void => {
    const text = input.value;
    input.value = "";
    void send(text);
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      go();
    }
  });
  const pickMode = (m: Mode): void => {
    mode = m;
    render();
  };
  const goal = h("input", { class: "field", type: "text", placeholder: "A goal for this chat (optional)", value: coachGoal });
  goal.addEventListener("input", () => (coachGoal = goal.value));
  const about = lookingAt
    ? h("div", { class: "about" }, `About: ${lookingAt.title}`, button("✕", () => { lookingAt = null; render(); }, "bare"))
    : null;
  const fresh = button("New chat", () => {
    chatId = crypto.randomUUID();
    askHistory.length = 0;
    coachThread.length = 0;
    pendingClarify = null;
    lookingAt = null;
    messages.replaceChildren();
    render();
  }, "bare");
  window.setTimeout(() => input.focus(), 0);
  return h(
    "div",
    { class: "chat" },
    h("div", { class: "row modes" }, button("Ask", () => pickMode("ask"), mode === "ask" ? "on" : ""), button("Coach", () => pickMode("coach"), mode === "coach" ? "on" : ""), h("span", { class: "grow" }), fresh),
    mode === "coach" ? goal : null,
    messages,
    about,
    h("div", { class: "compose" }, input, button(mode === "ask" ? "Ask" : "Send", go, "primary")),
  );
}

// ── The panel ─────────────────────────────────────────────────────────

function render(): void {
  const pick = (t: Tab): void => {
    tab = t;
    render();
  };
  try {
    paintStatus();
    const unconnected = link.state === "unpaired" || link.state === "noport";
    root.replaceChildren(
    h(
      "header",
      {},
      h("strong", {}, "Bevia"),
      button("Home", () => pick("home"), tab === "home" ? "tab on" : "tab"),
      button("Chat", () => pick("chat"), tab === "chat" ? "tab on" : "tab"),
      h("span", { class: "grow" }),
      button("✕", () => logseq.hideMainUI(), "bare"),
    ),
    // On Home the steps say what to do; a line on top repeating them was confusing (founder 2026-12-06, in Logseq 2.0:
    // "see how it says this at the top? its really confusing"). It shows on Chat, and on Home only once connected.
    ...(tab === "chat" || link.state === "linked" ? [statusEl] : []),
    // On Chat the connect button sits under the line that asks for it, so connecting never depends on the Home tab
    // (founder 2026-12-07, after switching Worlds: "home button doesn't work?").
    ...(tab === "chat" && unconnected ? [h("div", { class: "row" }, button("Connect this graph", () => { tab = "home"; void onConnect(); }, "primary"))] : []),
    tab === "home" ? homeView() : chatView(),
    );
  } catch (e) {
    console.error("Bevia panel", e);
    root.replaceChildren(h("div", { class: "home" }, h("p", { class: "note" }, "This panel got stuck. Close it and open it again.")));
  }
}

function open(t: Tab): void {
  tab = t;
  logseq.showMainUI();
  render();
  void refresh();
}

// ── Block and page commands ───────────────────────────────────────────

async function blockText(uuid: string): Promise<string> {
  let content = "";
  if ((await logseq.Editor.checkEditing()) === uuid) content = (await logseq.Editor.getEditingBlockContent()) ?? "";
  if (!content.trim()) content = (await logseq.Editor.getBlock(uuid))?.content ?? "";
  return blockWords(content);
}

async function checkBlock(uuid: string): Promise<void> {
  const text = await blockText(uuid);
  if (!text) return void logseq.UI.showMsg("This block is empty.", "warning");
  open("chat");
  say(h("div", {}, h("div", { class: "label" }, "Check this block"), words(text)), "person");
  const waiting = note("Looking in your World…");
  const reply = await checkClaim(text);
  waiting.remove();
  if (reply.kind === "unavailable") return void note(reply.reason);
  const box = h("div", {});
  if (reply.related.length) box.append(h("div", { class: "label" }, "In your World near this"), h("div", { class: "quiet" }, "Bevia doesn't judge whether these agree with it."), sourced(reply.related));
  if (reply.disagreements.length) {
    box.append(h("div", { class: "label" }, "Disagreements your World already holds"));
    for (const d of reply.disagreements) {
      box.append(sourced(d.sides));
      if (d.why) box.append(h("div", { class: "from" }, d.why));
    }
  }
  if (reply.gaps.length) box.append(h("div", { class: "label" }, "Not found in your World"), h("ul", { class: "sourced" }, ...reply.gaps.map((g) => h("li", {}, g))));
  if (reply.note) box.append(h("div", { class: "quiet" }, reply.note));
  if (!box.childNodes.length) box.append(h("div", { class: "quiet" }, "Nothing in your World was found near this."));
  say(box);
}

async function keepThisBlock(uuid: string): Promise<void> {
  const text = await blockText(uuid);
  if (!text) return void logseq.UI.showMsg("This block is empty.", "warning");
  open("chat");
  const box = h("div", {}, h("div", { class: "label" }, "Keep this block in Bevia"), words(text), h("div", { class: "label" }, "Who wrote this?"));
  const name = h("input", { class: "field", type: "text", placeholder: "Someone else: their name" });
  const row = h("div", { class: "row" });
  const keep = async (who: KeepWho): Promise<void> => {
    row.replaceChildren(h("span", { class: "quiet" }, "Keeping…"));
    const reply = await keepBlock(uuid, text, who, name.value);
    row.replaceChildren(h("span", { class: reply.kind === "kept" ? "kept" : "quiet" }, reply.kind === "kept" ? keepLine(reply) : reply.reason));
    name.remove();
  };
  row.append(button("Me", () => void keep("me"), "primary"), button("Me and AI", () => void keep("me_and_ai")), button("Keep under this name", () => void keep("someone_else")));
  box.append(row, name);
  say(box, "person");
}

async function askAboutPage(pageName?: string, blockUuid?: string): Promise<void> {
  let page = pageName ? await logseq.Editor.getPage(pageName) : null;
  if (!page && blockUuid) {
    const block = await logseq.Editor.getBlock(blockUuid);
    if (block?.page?.id) page = await logseq.Editor.getPage(block.page.id);
  }
  if (!page) page = (await logseq.Editor.getCurrentPage()) as typeof page;
  if (!page?.name) return void logseq.UI.showMsg("Open a page first.", "warning");
  const lines: string[] = [];
  const walk = (blocks: BlockEntity[]): void => {
    for (const b of blocks) {
      if (lines.join(" ").length >= LOOKING_AT_EXCERPT) return;
      const w = blockWords(b.content ?? "");
      if (w) lines.push(w);
      if (Array.isArray(b.children)) walk(b.children.filter((c): c is BlockEntity => !Array.isArray(c)));
    }
  };
  try {
    walk((await logseq.Editor.getPageBlocksTree(page.name)) ?? []);
  } catch {
    /* a page with no blocks */
  }
  lookingAt = { title: String(page.originalName ?? page.name), excerpt: lines.join(" ") };
  mode = "ask";
  open("chat");
}

// ── Start ─────────────────────────────────────────────────────────────

async function applyTheme(m?: string): Promise<void> {
  const themeMode = m ?? (await logseq.App.getUserConfigs()).preferredThemeMode;
  document.documentElement.dataset.theme = themeMode === "dark" ? "dark" : "light";
}

function main(): void {
  logseq.setMainUIInlineStyle({ position: "fixed", zIndex: 11, top: "0", right: "0", left: "auto", bottom: "0", width: "420px", maxWidth: "100vw", height: "100vh" });
  void applyTheme();
  logseq.App.onThemeModeChanged(({ mode: m }) => void applyTheme(m));
  logseq.App.onCurrentGraphChanged(() => void refresh());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") logseq.hideMainUI({ restoreEditingCursor: true });
  });

  logseq.provideModel({
    beviaToggle() {
      if (logseq.isMainUIVisible) logseq.hideMainUI();
      else open(link.state === "linked" ? "chat" : "home");
    },
  });
  logseq.App.registerUIItem("toolbar", {
    key: "bevia",
    template: `<a class="button" data-on-click="beviaToggle" title="Bevia"><i class="ti ti-affiliate"></i></a>`,
  });

  logseq.App.registerCommandPalette({ key: "bevia-home", label: "Bevia: Open Bevia Home" }, () => open("home"));
  logseq.App.registerCommandPalette({ key: "bevia-chat", label: "Bevia: Open Ask and Coach" }, () => open("chat"));
  logseq.App.registerCommandPalette({ key: "bevia-ask-page", label: "Bevia: Ask about this page" }, () => void askAboutPage());

  for (const register of [logseq.Editor.registerSlashCommand.bind(logseq.Editor), logseq.Editor.registerBlockContextMenuItem.bind(logseq.Editor)]) {
    register("Bevia: Check this block", async (e) => checkBlock(e.uuid));
    register("Bevia: Keep this block in Bevia", async (e) => keepThisBlock(e.uuid));
    register("Bevia: Ask about this page", async (e) => askAboutPage(undefined, e.uuid));
  }
  logseq.App.registerPageMenuItem("Bevia: Ask about this page", (e) => void askAboutPage(e.page));

  render();
  void refresh();
}

logseq.ready(main).catch(console.error);
