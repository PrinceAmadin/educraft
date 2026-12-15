import { z } from "zod";
import { MAX_NOTE_CHARS, MAX_VOICE_SECONDS } from "@/lib/corrections/rules";
import { MAX_ANSWER_CHARS, MAX_EDITS_PER_ITEM, MAX_HINT_CHARS, MAX_NOTE_CHARS as MAX_DECISION_CHARS, MAX_QUESTION_CHARS, MAX_REPLACE_CHARS } from "@/lib/corrections/proposals";

const id = z.string().trim().min(3).max(40).regex(/^[a-z0-9-]+$/);
const chapterHint = z.number().int().min(1).max(20).nullable().default(null);
const fileRef = z.object({
  pathname: z.string().trim().min(10).max(300),
  ticket: z.string().trim().min(10).max(600),
  fileName: z.string().trim().min(1).max(200),
});

/** POST /api/client/projects/[code]/corrections */
export const clientCorrectionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({
    action: z.literal("add_file"),
    submissionId: id,
    file: fileRef,
    chapterHint,
    durationSec: z.number().min(0).max(MAX_VOICE_SECONDS + 60).nullable().default(null),
    recorded: z.boolean().default(false),
  }),
  z.object({ action: z.literal("add_note"), submissionId: id, text: z.string().trim().min(1).max(MAX_NOTE_CHARS), chapterHint }),
  z.object({ action: z.literal("remove"), inputId: id }),
  z.object({ action: z.literal("send"), submissionId: id, note: z.string().max(MAX_NOTE_CHARS).default(""), chapterHint }),
  z.object({ action: z.literal("answer"), itemId: id, answer: z.string().trim().min(2, "Write your answer first.").max(MAX_ANSWER_CHARS) }),
]);

export type ClientCorrectionInput = z.infer<typeof clientCorrectionSchema>;

const chapter = z.number().int().min(1).max(20).nullable().default(null);
const edit = z.object({ find: z.string().min(1).max(MAX_REPLACE_CHARS), replace: z.string().max(MAX_REPLACE_CHARS) });
const section = z.object({
  under: z.string().max(200).default(""),
  heading: z.string().trim().min(3).max(120),
  paragraphs: z.array(z.string().trim().min(1).max(2_000)).min(1).max(4),
});

/** POST /api/(worker|admin)/projects/[id]/corrections/decide: the decision on one correction. */
export const correctionDecisionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), itemId: id }),
  z.object({
    action: z.literal("edit"),
    itemId: id,
    chapter,
    edits: z.array(edit).max(MAX_EDITS_PER_ITEM).default([]),
    sections: z.array(section).max(2).default([]),
  }),
  z.object({ action: z.literal("reject"), itemId: id, note: z.string().trim().min(3, "Say why it is rejected.").max(MAX_DECISION_CHARS) }),
  z.object({ action: z.literal("ask"), itemId: id, question: z.string().trim().min(5, "Write the question for the client.").max(MAX_QUESTION_CHARS) }),
  z.object({ action: z.literal("route"), itemId: id, note: z.string().trim().max(MAX_DECISION_CHARS).default("") }),
  z.object({ action: z.literal("repropose"), itemId: id, chapter, hint: z.string().trim().max(MAX_HINT_CHARS).default("") }),
  z.object({ action: z.literal("reopen"), itemId: id }),
  z.object({ action: z.literal("approve_wording"), submissionId: id }),
]);
