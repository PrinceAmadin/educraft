import { z } from "zod";

const shares = z.array(z.number().int().min(1).max(100)).min(2).max(3);

export const createPlanOfferSchema = z.object({
  /** [] = the standard terms, allowed only on a trusted link (checked in the service). */
  shares: z.union([shares, z.array(z.number()).length(0)]),
  /** The CEO trusts this client: the order starts with no payment. */
  trusted: z.boolean().optional(),
  serviceCode: z.string().trim().min(1).max(40),
  clientEmail: z.string().trim().email().max(200).optional().or(z.literal("")),
  note: z.string().trim().max(300).optional().or(z.literal("")),
  days: z.number().int().min(1).max(60).optional(),
});

export const switchPlanSchema = z.object({
  /** null = back to the standard downpayment + balance. */
  shares: shares.nullable(),
});
