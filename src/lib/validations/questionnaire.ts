import { z } from "zod";

const fileRef = z.object({ pathname: z.string().min(1).max(300), ticket: z.string().min(1).max(600), fileName: z.string().min(1).max(200) });

/** Staff actions on a project's questionnaire (admin and worker routes). The content is normalised and checked by the service. */
export const questionnaireActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), format: z.enum(["PRINTED", "ONLINE", "CLIENT_SUPPLIED"]) }),
  z.object({ action: z.literal("redraft") }),
  z.object({ action: z.literal("save"), content: z.record(z.unknown()) }),
  z.object({ action: z.literal("revise") }),
  z.object({ action: z.literal("submit") }),
  z.object({ action: z.literal("return"), note: z.string().trim().min(1, "Say what to change.").max(2000) }),
  z.object({ action: z.literal("approve_send") }),
  z.object({ action: z.literal("record"), answer: z.enum(["approved", "changes"]), note: z.string().trim().max(4000).optional() }),
  z.object({
    action: z.literal("open"),
    targetResponses: z.number().int().min(1).max(5000).nullable().optional(),
    closesAt: z.string().datetime().nullable().optional(),
  }),
  z.object({ action: z.literal("close") }),
  z.object({ action: z.literal("switch_format"), format: z.enum(["PRINTED", "ONLINE"]) }),
]);
export type QuestionnaireActionInput = z.infer<typeof questionnaireActionSchema>;

/** The client's answer for their supervisor. */
export const clientQuestionnaireSchema = z.object({
  action: z.enum(["approved", "changes"]),
  note: z.string().trim().max(4000).optional(),
  file: fileRef.nullable().optional(),
});

/** One respondent's answers to an online form. */
export const publicResponseSchema = z.object({
  answers: z.record(z.union([z.string().max(1000), z.number()])),
  device: z.string().max(80).nullable().optional(),
  consent: z.literal(true, { errorMap: () => ({ message: "Agree to take part first." }) }),
});
