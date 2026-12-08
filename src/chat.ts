// Ask, Coach, Check and Keep: the same door an AI app uses on the Bevia app. The answer is composed once, in Bevia;
// this file only sends the call and hands the reply to replies.ts to read.
//
// Ask and Coach chats are kept in the World as conversations, read on both sides: the person's message as theirs;
// Bevia's general-knowledge sentences and Coach's words under their own names. Sentences about the World are never kept
// again. The answer never waits on a keep. Check is not kept. No reply text is stored by the plugin.

import { BeviaError, tool } from "./link";
import {
  askReplyOf,
  checkReplyOf,
  classify,
  coachReplyOf,
  coachWords,
  keepReplyOf,
  keepTurnFor,
  lookingAtLine,
  NO_ANSWER_LINE,
  type AskReply,
  type CheckReply,
  type CoachReply,
  type KeepReply,
  type KeepWho,
} from "./replies";

const ASK_PLATFORM = "bevia_ask";
const COACH_PLATFORM = "bevia_coach";
const KEEP_PLATFORM = "logseq";

export interface ChatTurn {
  speaker: "person" | "bevia";
  text: string;
}

const reasonFor = (e: unknown): string => (e instanceof BeviaError ? e.message : NO_ANSWER_LINE);
const now = (): string => new Date().toISOString();

async function capture(platform: string, threadId: string, turn: Record<string, unknown>): Promise<boolean> {
  try {
    return classify(await tool("bevia_keep", { source_platform: platform, thread_id: threadId, conversation: [turn] })).kind === "ok";
  } catch {
    return false;
  }
}

/** One Ask turn. `lookingAt` is the page the question is about: a starting point, never a fence, and not kept. */
export async function askTurn(args: {
  chatId: string;
  question: string;
  history: ChatTurn[];
  clarification?: { answers: string; chosen: unknown; attempts_used: number } | null;
  lookingAt?: { title: string; excerpt: string } | null;
  onKept?: (kept: boolean) => void;
}): Promise<AskReply> {
  const thread = `ask-chat:${args.chatId}`;
  const keep = !args.clarification && args.question.trim().length > 0;
  if (keep) void capture(ASK_PLATFORM, thread, { speaker: "user", declared_role: "user", text: args.question, emitted_at: now() }).then((k) => args.onKept?.(k));
  let reply: AskReply;
  try {
    reply = askReplyOf(
      await tool("bevia_ask", {
        question: args.question,
        mode: "narrated",
        conversation_id: thread,
        ...(args.history.length || args.lookingAt
          ? {
              conversation: {
                turns: [
                  ...args.history.map((t, i) => ({ id: `${t.speaker[0]}${i}`, speaker: t.speaker, text: t.text })),
                  ...(args.lookingAt ? [{ id: "looking-at", speaker: "bevia" as const, text: lookingAtLine(args.lookingAt) }] : []),
                ],
              },
            }
          : {}),
        ...(args.clarification ? { clarification_response: args.clarification } : {}),
      }),
    );
  } catch (e) {
    return { kind: "unavailable", reason: reasonFor(e) };
  }
  if (keep && reply.kind === "answer") {
    const bevias = [...reply.general, ...reply.reasoning, ...(reply.askBack ? [reply.askBack] : [])];
    if (bevias.length > 0) void capture(ASK_PLATFORM, thread, { speaker: "Bevia", declared_role: "assistant", text: bevias.join(" "), emitted_at: now(), ...(reply.model ? { model: reply.model } : {}) });
  }
  return reply;
}

/** One Coach turn: the person's message kept, Coach asked, Coach's words kept. */
export async function coachTurn(args: {
  chatId: string;
  message: string;
  goal: string;
  thread: Array<{ speaker: "her" | "coach"; text: string }>;
  onKept?: (kept: boolean) => void;
}): Promise<CoachReply> {
  const threadId = `coach-chat:${args.chatId}`;
  void capture(COACH_PLATFORM, threadId, { speaker: "user", declared_role: "user", text: args.message, emitted_at: now() }).then((k) => args.onKept?.(k));
  let reply: CoachReply;
  try {
    reply = coachReplyOf(
      await tool("bevia_coach", {
        message: args.message,
        ...(args.goal.trim() ? { mission: { goal: args.goal.trim() } } : {}),
        ...(args.thread.length ? { thread: args.thread } : {}),
      }),
    );
  } catch (e) {
    return { kind: "unavailable", reason: reasonFor(e) };
  }
  if (reply.kind === "reply") void capture(COACH_PLATFORM, threadId, { speaker: "Coach", declared_role: "assistant", text: coachWords(reply), emitted_at: now(), ...(reply.model ? { model: reply.model } : {}) });
  return reply;
}

/** What the World holds near a sentence. Not kept. */
export async function checkClaim(claim: string): Promise<CheckReply> {
  try {
    return checkReplyOf(await tool("bevia_check", { claim }));
  } catch (e) {
    return { kind: "unavailable", reason: reasonFor(e) };
  }
}

/** Keep a block in the World, under whoever the person said wrote it. */
export async function keepBlock(blockId: string, text: string, who: KeepWho, name?: string): Promise<KeepReply> {
  try {
    return keepReplyOf(
      await tool("bevia_keep", {
        source_platform: KEEP_PLATFORM,
        thread_id: `logseq-keep:${blockId}`,
        conversation: [{ ...keepTurnFor(who, name), text, emitted_at: now() }],
      }),
    );
  } catch (e) {
    return { kind: "unavailable", reason: reasonFor(e) };
  }
}
