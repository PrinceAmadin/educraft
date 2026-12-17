import { z } from "zod";

/** A file the browser just uploaded to the private store, as the upload route handed it out. */
export const uploadedFileSchema = z.object({
  pathname: z.string().trim().min(10).max(300),
  ticket: z.string().trim().min(10).max(100),
  fileName: z.string().trim().min(1).max(200),
});

export const submitVersionSchema = z.object({
  upload: uploadedFileSchema,
  note: z.string().trim().max(2000).optional().or(z.literal("")),
  /** Edited in HQ: the version editing began from. Refused (409 NEWER_VERSION) when a newer one exists. */
  basedOnVersionId: z.string().trim().min(5).max(40).optional(),
});

export const reviewVersionSchema = z.object({
  /** "approve" is a chapter's release under chapter review (the same action, the COO's word for it). */
  decision: z.enum(["release", "return", "approve"]),
  note: z.string().trim().max(2000).optional().or(z.literal("")),
  /** The read-back the COO looked at: approval is refused when the file was read again since. */
  readbackHash: z.string().trim().max(64).optional(),
  /** Chapter gate: the founder approves a chapter whose check failed, with a written reason. */
  overrideReason: z.string().trim().min(10, "Say why, in a sentence.").max(1000).optional(),
  /** Phase 5: a chapter approved while QA reviews the report, which is then rebuilt. */
  qaCorrection: z.boolean().optional(),
});

/** The COO's correction notes on an approved chapter (or on the AI draft before the specialist uploads). */
export const chapterChangesSchema = z.object({
  note: z.string().trim().min(3, "Say what needs to change.").max(4000),
});

export const adminUploadVersionSchema = z.object({
  upload: uploadedFileSchema,
  note: z.string().trim().max(2000).optional().or(z.literal("")),
  release: z.boolean().default(false),
  /** Edited in HQ: the version editing began from. Refused (409 NEWER_VERSION) when a newer one exists. */
  basedOnVersionId: z.string().trim().min(5).max(40).optional(),
});

export const DELIVERABLE_ACCESS = ["DOWNPAYMENT", "BALANCE", "WITH_COMPLETE", "ALWAYS", "WITHHELD"] as const;

export const updateDeliverableSchema = z
  .object({
    title: z.string().trim().min(1, "Give the document a name").max(80).optional(),
    access: z.enum(DELIVERABLE_ACCESS).optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.access !== undefined || v.archived !== undefined, "Nothing to change");

export const addDeliverableSchema = z.object({
  title: z.string().trim().min(1, "Give the document a name").max(80),
  access: z.enum(DELIVERABLE_ACCESS).default("BALANCE"),
});

export const shareResearchSchema = z.object({ shared: z.boolean() });

export const ACCESS_LABELS: Record<(typeof DELIVERABLE_ACCESS)[number], string> = {
  DOWNPAYMENT: "After the downpayment",
  BALANCE: "After the balance",
  WITH_COMPLETE: "Only in the complete project",
  ALWAYS: "Now (super admin)",
  WITHHELD: "Withheld",
};

/** HQ's own draft, sent on as it is after someone read it. */
export const hqDraftSchema = z.object({
  draft: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("paper"), number: z.number().int().min(1).max(20) }),
    z.object({ kind: z.literal("ent") }),
    z.object({ kind: z.literal("deck"), number: z.number().int().min(1).max(50) }),
  ]),
  read: z.boolean(),
});
