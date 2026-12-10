import { z } from "zod";
import { MAX_NOTE_CHARS, MAX_VOICE_SECONDS } from "@/lib/corrections/rules";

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
]);

export type ClientCorrectionInput = z.infer<typeof clientCorrectionSchema>;
