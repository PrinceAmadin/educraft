/** What the formatting tab may ask for, shared by the admin and the worker route. Server only. */

import { z } from "zod";
import { FormattingRunError, formatOrder, lookUpReferences, markReference, setEditCap, startEditing, stopEditing, submitFormattedCopy, undoEdit, waiveRule } from "./run";

export const formattingAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("format"), fileId: z.string().min(1).max(60).optional() }),
  z.object({ action: z.literal("submit") }),
  // Editing & Formatting
  z.object({ action: z.literal("edit"), again: z.boolean().optional() }),
  z.object({ action: z.literal("stop-edit") }),
  z.object({ action: z.literal("undo-edit"), paragraph: z.number().int().min(0).max(100_000) }),
  z.object({ action: z.literal("references") }),
  z.object({ action: z.literal("reference"), key: z.string().min(1).max(260), ok: z.boolean() }),
  // Founder only
  z.object({ action: z.literal("waive"), ruleId: z.string().min(1).max(8), reason: z.string().trim().min(5).max(500).nullable() }),
  z.object({ action: z.literal("cap"), naira: z.number().min(0).max(50_000).nullable() }),
]);
export type FormattingAction = z.infer<typeof formattingAction>;

export async function runFormattingAction(projectDbId: string, body: FormattingAction, actor: { userId: string; name: string; founder: boolean }): Promise<void> {
  if ((body.action === "waive" || body.action === "cap") && !actor.founder) {
    throw new FormattingRunError(body.action === "waive" ? "Only the founder can let a rule through." : "Only the founder can change the limit.", 403);
  }
  switch (body.action) {
    case "format":
      return formatOrder(projectDbId, body.fileId);
    case "submit":
      return submitFormattedCopy(projectDbId, actor.userId);
    case "edit":
      return startEditing(projectDbId, body.again);
    case "stop-edit":
      return stopEditing(projectDbId);
    case "undo-edit":
      return undoEdit(projectDbId, body.paragraph);
    case "references":
      return lookUpReferences(projectDbId);
    case "reference":
      return markReference(projectDbId, body.key, body.ok, actor.name);
    case "waive":
      return waiveRule(projectDbId, body.ruleId, body.reason, { id: actor.userId, name: "Founder" });
    case "cap":
      return setEditCap(projectDbId, body.naira);
  }
}
