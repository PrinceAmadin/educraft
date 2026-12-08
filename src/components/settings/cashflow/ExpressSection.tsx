"use client";

import { LuZap } from "react-icons/lu";
import { FormSection } from "@/components/forms/FormSection";
import { Field } from "@/components/forms/Field";
import { Button } from "@/components/ui/button";
import { PercentInput, SectionViolations } from "./primitives";
import type { Violation } from "@/lib/finance/cashflow-rules";
import type { CashflowStructure } from "@/lib/finance/cashflow-types";
import { formatNaira } from "@/lib/utils";

/** A worked example on the screen, so the split is read in naira, not only in percent. */
const EXAMPLE_FEE = 22_500;

/**
 * The express fee split (founder, 8 Dec 2026). The fee a client pays to have
 * work sooner is not part of the Level 1 rows: the worker on the job gets this
 * share when they hand the work in by the express date; EduCraft keeps the
 * rest in the Operations Reserve. Ambassadors and executives take no cut of it.
 */
export function ExpressSection({
  structure,
  onChange,
  readOnly,
  violations,
}: {
  structure: CashflowStructure;
  onChange: (next: CashflowStructure) => void;
  readOnly: boolean;
  violations: Violation[];
}) {
  const share = structure.express?.workerSharePercent ?? null;
  const worker = share != null ? Math.round((EXAMPLE_FEE * share) / 100) : 0;
  return (
    <FormSection
      title="I · Express fee"
      description="What a client pays to have the work sooner is split on its own, outside the rows above. The worker on the job earns their share only when they hand the work in by the express date; if they are late, EduCraft keeps it all. Ambassadors, the HOG and the COO take no cut of the express fee, and their commissions are worked out on the price without it."
    >
      {share == null ? (
        <div className="space-y-3 rounded-2xl bg-zone p-4 text-sm">
          <p className="text-muted-foreground">
            This version has no express split, so projects priced under it keep the whole express fee with EduCraft.
          </p>
          {!readOnly ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onChange({ ...structure, express: { workerSharePercent: 70 } })}>
              <LuZap className="size-4" aria-hidden />
              Add the express split
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field label="Worker's share of the express fee %" hint="Paid with the worker's payout, only when the express date was kept.">
              <PercentInput
                value={share}
                disabled={readOnly}
                label="Worker's share of the express fee"
                onChange={(n) => onChange({ ...structure, express: { workerSharePercent: n } })}
              />
            </Field>
            <Field label="EduCraft keeps %" hint="Held in the Operations Reserve.">
              <p className="flex min-h-12 items-center font-mono text-base tabular-nums text-foreground">{Math.round((100 - share) * 100) / 100}%</p>
            </Field>
          </div>
          <p className="rounded-2xl bg-zone p-4 text-sm text-muted-foreground" role="status">
            On a {formatNaira(EXAMPLE_FEE)} express fee: the worker gets <span className="font-mono text-foreground">{formatNaira(worker)}</span> for
            delivering on time and EduCraft keeps <span className="font-mono text-foreground">{formatNaira(EXAMPLE_FEE - worker)}</span>.
          </p>
        </>
      )}
      <SectionViolations violations={violations} />
    </FormSection>
  );
}
