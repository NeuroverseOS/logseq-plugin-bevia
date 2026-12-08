// Reading what the Bevia app says back. Pure: no Logseq, no network. Nothing here composes, rewords or summarizes an
// answer: it relays Bevia's words and sorts them for display.

/** Shown when Bevia isn't answering on this computer. */
export const CLOSED_LINE = "Open Bevia, then try again.";
/** Shown when Bevia answered with a server error (not a refusal it explained). */
export const NO_ANSWER_LINE = "Bevia couldn't answer that just now. Try again in a moment.";
/** Shown when the World has nothing ready to answer from yet. */
export const NOT_READY_LINE = "Bevia is still reading this World. Ask again once its first map is drawn.";

/** One tool call for the app's door. */
export function mcpCall(id: number, tool: string, args: Record<string, unknown>): Record<string, unknown> {
  return { jsonrpc: "2.0", id, method: "tools/call", params: { name: tool, arguments: args } };
}

export type ToolOutcome =
  | { kind: "ok"; payload: Record<string, unknown> }
  | { kind: "refused"; reason: string }
  | { kind: "unknown_tool" }
  | { kind: "transport"; reason: string };

function unwrapToolText(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** One reading of a tool reply. */
export function classify(rpc: unknown): ToolOutcome {
  if (!rpc || typeof rpc !== "object") return { kind: "transport", reason: "Bevia sent no reply." };
  const r = rpc as Record<string, unknown>;
  if (r.error && typeof r.error === "object") {
    return { kind: "transport", reason: (r.error as { message?: string }).message ?? "Bevia turned the request down." };
  }
  const result = r.result as Record<string, unknown> | undefined;
  if (!result) return { kind: "transport", reason: "Bevia's reply was empty." };
  const content = Array.isArray(result.content) ? (result.content as Array<{ type?: string; text?: string }>) : [];
  const text = content.find((c) => c?.type === "text" && typeof c.text === "string")?.text ?? "";
  if (result.isError === true) {
    if (/^Unknown tool:/i.test(text)) return { kind: "unknown_tool" };
    return { kind: "refused", reason: text || "Bevia turned the request down without a reason." };
  }
  const structured =
    result.structuredContent && typeof result.structuredContent === "object" && !Array.isArray(result.structuredContent)
      ? (result.structuredContent as Record<string, unknown>)
      : null;
  const payload = structured ?? unwrapToolText(text);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { kind: "transport", reason: "Bevia's reply could not be read." };
  return { kind: "ok", payload: payload as Record<string, unknown> };
}

/** A refusal in Bevia's own words (the daily limit, no AI connected, and so on). */
export function reasonOf(text: string): string {
  if (/^not available yet:/i.test(text.trim())) return NOT_READY_LINE;
  try {
    const p = JSON.parse(text) as { refused?: unknown; allowance_refusal?: unknown; error?: unknown };
    for (const v of [p.allowance_refusal, p.refused, p.error]) if (typeof v === "string" && v.trim()) return v;
  } catch {
    /* a plain sentence */
  }
  return text;
}

function unavailable(out: Exclude<ToolOutcome, { kind: "ok" }>, what: string): { kind: "unavailable"; reason: string } {
  if (out.kind === "unknown_tool") return { kind: "unavailable", reason: `This Bevia app doesn't have ${what} yet. Update the app.` };
  return { kind: "unavailable", reason: reasonOf(out.reason) };
}

function stringsOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (typeof x === "string" ? x : typeof (x as { text?: unknown })?.text === "string" ? (x as { text: string }).text : ""))
    .map((x) => x.trim())
    .filter(Boolean);
}

const str = (x: unknown): string | null => (typeof x === "string" && x.trim() ? x.trim() : null);

/** One piece of the record as Bevia hands it out: what it says, who said it, the name of its source, and its date. */
export interface SourcedItem {
  said: string;
  saidBy: string | null;
  source: string | null;
  /** The item's own date (its source's clock, published, or file saved), else the day Bevia brought it in. */
  date: string | null;
  /** True when `date` is the day Bevia brought it in, because the source carries no date of its own. */
  broughtIn?: boolean;
  /** Where the source is: a web address, or the file on this computer as a file:// link. */
  link?: string | null;
}

function itemsOf(v: unknown): SourcedItem[] {
  if (!Array.isArray(v)) return [];
  return (v as Array<Record<string, unknown>>)
    .filter((x) => x && typeof x.said === "string" && x.said.trim())
    .map((x) => {
      const own = str(x.own_date);
      const brought = str(x.brought_in);
      const date = own ?? (brought ? null : str(x.date)) ?? brought;
      const link = str(x.link);
      return { said: (x.said as string).trim(), saidBy: str(x.said_by), source: str(x.source), date, broughtIn: !own && !!brought && date === brought, link: link && /^(https?|file):\/\//i.test(link) ? link : null };
    });
}

/** "said by, source, date" for an item, the date as its day ("brought in" when the source carries no date of its own). */
export function sourceAndDate(it: SourcedItem): string {
  const day = it.date ? `${it.broughtIn ? "brought in " : ""}${it.date.slice(0, 10)}` : null;
  return [it.saidBy ? `said by ${it.saidBy}` : null, it.source, day].filter(Boolean).join(" · ");
}

// ── Ask ───────────────────────────────────────────────────────────────

export interface AskOption {
  label: string;
  value: unknown;
}

export type AskReply =
  | {
      kind: "answer";
      /** Bevia's own written answer, as it wrote it. Empty when it wrote none. */
      text: string;
      /** Sentences said from general knowledge: shown apart, never as something about the person. */
      general: string[];
      /** Bevia's reasoning from what it found (reasoning/v1): shown apart, never as something the World states. */
      reasoning: string[];
      /** What the answer rests on (or, with no answer written, what the search found). */
      cited: SourcedItem[];
      /** A question Bevia asked back for a missing fact. */
      askBack: string | null;
      gaps: string[];
      /** The model that wrote the general sentences, as its service named it. */
      model?: string;
    }
  | { kind: "clarify"; question: string; options: AskOption[]; attemptsUsed: number; id: string; multiple: boolean }
  | { kind: "unavailable"; reason: string };

/** Cited pieces from a reply that lists them by number, each ending in a note of its date. */
function numberedCited(p: Record<string, unknown>): SourcedItem[] {
  const all = Array.isArray(p.citations) ? (p.citations as Array<{ index?: unknown; text?: unknown }>) : [];
  const used = new Set(
    ((p.answer_prose as { sentences?: Array<{ rows?: unknown }> } | undefined)?.sentences ?? [])
      .flatMap((s): unknown[] => (Array.isArray(s?.rows) ? (s.rows as unknown[]) : []))
      .map(Number),
  );
  const ones = used.size > 0 ? all.filter((c) => used.has(Number(c.index))) : all;
  const out: SourcedItem[] = [];
  for (const c of ones) {
    if (typeof c.text !== "string" || !c.text.trim()) continue;
    const day = /\(dated (\d{4}-\d{2}-\d{2})[^)]*\)\s*$/.exec(c.text)?.[1] ?? null;
    const said = c.text.replace(/\s*\(dated [^)]*\)\s*$/, "").trim();
    if (said && !out.some((o) => o.said === said)) out.push({ said, saidBy: null, source: null, date: day });
  }
  return out;
}

export function askReplyOf(rpc: unknown): AskReply {
  const out = classify(rpc);
  if (out.kind !== "ok") return unavailable(out, "Ask");
  const p = out.payload;
  const cl = p.clarification as Record<string, unknown> | undefined;
  if (p.posture === "clarify" && cl && typeof cl === "object") {
    const choices = Array.isArray(cl.choices) ? (cl.choices as Array<{ label?: unknown; value?: unknown }>) : [];
    const ctx = (p.clarification_context ?? {}) as { attempts_used?: unknown };
    return {
      kind: "clarify",
      question: typeof cl.question === "string" ? cl.question : "",
      options: choices.filter((c) => typeof c.label === "string").map((c) => ({ label: c.label as string, value: c.value })),
      attemptsUsed: typeof ctx.attempts_used === "number" ? ctx.attempts_used : 1,
      id: typeof cl.id === "string" ? cl.id : "",
      multiple: cl.multiple === true,
    };
  }
  const md = str(p.answer_md) ?? "";
  const plain = str(p.answer_plain) ?? "";
  const general = stringsOf(p.general_said).length > 0 ? stringsOf(p.general_said) : stringsOf((p.answer_prose as { general?: unknown } | undefined)?.general);
  const reasoning = stringsOf(p.reasoning_said).length > 0 ? stringsOf(p.reasoning_said) : stringsOf((p.answer_prose as { reasoning?: unknown } | undefined)?.reasoning);
  const prose = stringsOf((p.answer_prose as { sentences?: unknown } | undefined)?.sentences).join(" ");
  const model = str(p.writer_model);
  const gaps = stringsOf(p.honest_gaps);
  // With no sentences of Bevia's, the plain answer stands in; it already carries the general sentences and the gaps,
  // which are shown apart below, so each is taken out of it and shown once (founder 2026-12-07, a Logseq answer that
  // said its general paragraph twice: "this is not very helpful").
  const fallback = [...general, ...reasoning, ...gaps]
    .filter((x) => x.trim().length > 0)
    .reduce((t, x) => t.split(x).join(""), plain || md)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    kind: "answer",
    // Bevia's own sentences, joined, never rewritten, as in Obsidian and VS Code. The markdown answer is the full record an
    // AI app reads (sources, what was searched, records held back and why); shown to a person in Logseq it buried the
    // answer (founder 2026-12-06, in Logseq). It stands in only when Bevia wrote no sentences.
    text: prose || fallback,
    general,
    reasoning,
    cited: Array.isArray(p.cited) ? itemsOf(p.cited) : numberedCited(p),
    askBack: str(p.ask_back),
    gaps,
    ...(model ? { model } : {}),
  };
}

// ── Coach ─────────────────────────────────────────────────────────────

export type CoachReply =
  | { kind: "reply"; say: string | null; question: string; options: string[]; evidence: string[]; model?: string }
  | { kind: "unavailable"; reason: string };

export function coachReplyOf(rpc: unknown): CoachReply {
  const out = classify(rpc);
  if (out.kind !== "ok") return unavailable(out, "Coach");
  const c = out.payload.coach as Record<string, unknown> | undefined;
  if (!c || typeof c.question !== "string" || !c.question.trim()) return { kind: "unavailable", reason: "Coach's reply had no question." };
  const ev = Array.isArray(c.evidence) ? (c.evidence as Array<Record<string, unknown>>) : [];
  const model = str(out.payload.model);
  return {
    kind: "reply",
    ...(model ? { model } : {}),
    say: str(c.say),
    question: c.question.trim(),
    options: Array.isArray(c.options) ? (c.options as unknown[]).filter((o): o is string => typeof o === "string" && o.trim().length > 0) : [],
    evidence: ev.map((e) => str(e.label) ?? str(e.text) ?? "").filter(Boolean),
  };
}

/** What Coach said, as one text: the line before the question, the question, the options. */
export function coachWords(r: Extract<CoachReply, { kind: "reply" }>): string {
  return [r.say, r.question, ...r.options.map((o) => `- ${o}`)].filter(Boolean).join("\n");
}

// ── Check ─────────────────────────────────────────────────────────────

export type CheckReply =
  | {
      kind: "check";
      /** What the record holds near the sentence. Bevia doesn't judge whether these agree with it. */
      related: SourcedItem[];
      /** Disagreements the record already holds: the pieces on each side, and why. */
      disagreements: Array<{ sides: SourcedItem[]; why: string | null }>;
      gaps: string[];
      note: string | null;
    }
  | { kind: "unavailable"; reason: string };

export function checkReplyOf(rpc: unknown): CheckReply {
  const out = classify(rpc);
  if (out.kind !== "ok") return unavailable(out, "Check");
  const p = out.payload;
  const nothing = (p.nothing_on_it ?? {}) as { gaps?: unknown; note?: unknown };
  const disagreements = (Array.isArray(p.recorded_disagreements) ? (p.recorded_disagreements as Array<{ between?: unknown; why?: unknown }>) : [])
    .map((d) => ({ sides: itemsOf(d?.between), why: str(d?.why) }))
    .filter((d) => d.sides.length >= 2);
  return { kind: "check", related: itemsOf(p.related), disagreements, gaps: stringsOf(nothing.gaps), note: str(nothing.note) };
}

// ── Keep ──────────────────────────────────────────────────────────────

export type KeepReply = { kind: "kept"; kept: number; skipped: number } | { kind: "unavailable"; reason: string };

export function keepReplyOf(rpc: unknown): KeepReply {
  const out = classify(rpc);
  if (out.kind !== "ok") return unavailable(out, "Keep");
  const p = out.payload;
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return { kind: "kept", kept: n(p.kept ?? p.remembered), skipped: n(p.skipped) };
}

/** What a keep says on screen. */
export function keepLine(r: Extract<KeepReply, { kind: "kept" }>): string {
  if (r.kept > 0) return "Kept in your World.";
  if (r.skipped > 0) return "Already kept in your World.";
  return "Nothing was kept.";
}

/** Who wrote a kept block. Picking a block doesn't make someone its author, so it is kept once the person says whose
 *  it is: theirs, theirs with an AI, or a named person's. */
export type KeepWho = "me" | "me_and_ai" | "someone_else";
export function keepTurnFor(who: KeepWho, name?: string): { speaker: string; declared_role: string } {
  if (who === "me_and_ai") return { speaker: "assistant", declared_role: "assistant" };
  if (who === "someone_else") {
    const n = (name ?? "").trim();
    return n ? { speaker: n, declared_role: "author" } : { speaker: "Someone else", declared_role: "other" };
  }
  return { speaker: "user", declared_role: "user" };
}

// ── Status ────────────────────────────────────────────────────────────

export interface StatusReply {
  world: string | null;
  waiting: number | null;
}

export function statusReplyOf(rpc: unknown): StatusReply {
  const out = classify(rpc);
  if (out.kind !== "ok") return { world: null, waiting: null };
  const p = out.payload;
  const turnsWaiting: unknown = (p.reading as { turns_waiting?: unknown } | null | undefined)?.turns_waiting;
  return { world: str(p.world), waiting: typeof turnsWaiting === "number" ? turnsWaiting : null };
}

// ── The page being looked at ──────────────────────────────────────────

/** How much of the open page's opening Ask is handed. */
export const LOOKING_AT_EXCERPT = 600;

/** The one line Ask is handed for the page the question is about: a starting point, never a fence. */
export function lookingAtLine(page: { title: string; excerpt: string }): string {
  const excerpt = page.excerpt.replace(/\s+/g, " ").trim().slice(0, LOOKING_AT_EXCERPT);
  return `The person is looking at the note "${page.title}"${excerpt ? `, which begins: ${excerpt}` : ""}. When they say "this" or "here", they mean that note. Use it as a starting point and look across their whole World.`;
}

/** A block's own words: Logseq's property lines (`key:: value`) are how the block is stored, not what it says. */
export function blockWords(content: string): string {
  return content
    .split("\n")
    .filter((l) => !/^\s*[A-Za-z0-9_.-]+::(\s|$)/.test(l))
    .join("\n")
    .trim();
}
