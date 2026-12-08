import { LuCheck, LuClock } from "react-icons/lu";
import { ExpressPanel } from "@/components/projects/ExpressPanel";
import { expressOutcome } from "@/lib/express";
import { financialBreakdown } from "@/lib/project-display";
import { PaymentVerification } from "@/components/projects/PaymentVerification";
import { AmbassadorAllocation } from "@/components/projects/AmbassadorAllocation";
import { MarkProBono } from "@/components/projects/MarkProBono";
import { ProcessRefundDialog } from "@/components/projects/ProcessRefundDialog";
import { RepriceDialog, type RepriceCurrent } from "@/components/projects/RepriceDialog";
import { PaymentPlanPanel } from "@/components/projects/PaymentPlanPanel";
import { INSTALMENT_TEXT, planOf, planProgress } from "@/lib/finance/instalment-rules";
import { cn, formatDate, formatNaira } from "@/lib/utils";
import type { ProjectDetail } from "@/lib/services/projects";
import type { AllocatableAmbassador } from "@/lib/services/ambassador-commission";
import type { RepriceServiceOption } from "@/lib/services/finance/reprice";

function PaymentStatusPill({ status, date }: { status: string; date?: Date | null }) {
  if (status === "Verified") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
        <LuCheck className="size-3.5" aria-hidden />
        Verified{date ? ` · ${formatDate(date)}` : ""}
      </span>
    );
  }
  if (status === "Paid") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-gold">
        <LuClock className="size-3.5" aria-hidden />
        Paid, awaiting verification
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
      <LuClock className="size-3.5" aria-hidden />
      {status}
    </span>
  );
}

function Line({
  label,
  amount,
  children,
  strong,
}: {
  label: string;
  amount: number | null;
  children?: React.ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <p className={cn("text-sm", strong ? "font-semibold text-foreground" : "text-foreground")}>{label}</p>
        {children ? <div className="mt-0.5">{children}</div> : null}
      </div>
      <p
        className={cn(
          "shrink-0 font-mono tabular-nums",
          strong ? "text-base font-semibold text-foreground" : "text-sm text-foreground"
        )}
      >
        {amount == null ? "—" : formatNaira(amount)}
      </p>
    </div>
  );
}

/**
 * Money on a project. The total leads as a large figure; the two payment legs
 * and the payout split follow as plain lines with faint dividers — no panels.
 */
export function FinancialsTab({
  project,
  ambassadors,
  canProBono = false,
  canVerify = true,
  canReprice = false,
  repriceServices = [],
  canPlan = true,
}: {
  project: ProjectDetail;
  ambassadors: AllocatableAmbassador[];
  /** Super admin: may turn a paid project into a pro bono one. */
  canProBono?: boolean;
  /** Founder and CFO: may verify a marked payment here. The COO marks paid and finance confirms. */
  canVerify?: boolean;
  /** Super admin: may change the service / option / price and re-apply the money paid. */
  canReprice?: boolean;
  repriceServices?: RepriceServiceOption[];
  /** Founder + COO: may put the order on an instalment plan. */
  canPlan?: boolean;
}) {
  if (project.isProBono) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl bg-zone p-5">
          <p className="text-[15px] font-semibold text-foreground">Pro bono project</p>
          <p className="mt-1 text-sm text-muted-foreground">
            No price, no payments, no commission. This job is left out of the finance dashboard.
          </p>
          {project.proBonoReason ? (
            <p className="mt-3 text-sm text-foreground">
              <span className="meta-label mr-2">Reason</span>
              {project.proBonoReason}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  const f = financialBreakdown(project);
  // Cancelled and refunded jobs earn no commission, so there's nothing to allocate.
  const closed = project.status === "CANCELLED" || project.status === "REFUNDED";

  // Show each leg's share only while the legs still sum to the total (a reprice
  // can leave an overpaid project where they don't — then the % would mislead).
  const legPercents =
    f.total > 0 && f.downpaymentAmount + f.balanceAmount === f.total
      ? (() => {
          const down = Math.round((f.downpaymentAmount / f.total) * 100);
          return { down: ` (${down}%)`, balance: ` (${100 - down}%)` };
        })()
      : { down: "", balance: "" };

  // Money actually in — confirmed client inflows less confirmed refunds (projectNetInflow's rule).
  const moneyIn = Math.round(
    project.payments.reduce((sum, p) => {
      if (p.status !== "Confirmed") return sum;
      if (p.direction === "INFLOW" && (p.type === "CLIENT_DOWNPAYMENT" || p.type === "CLIENT_BALANCE")) return sum + p.amount;
      if (p.direction === "OUTFLOW" && p.type === "REFUND") return sum - p.amount;
      return sum;
    }, 0)
  );
  // An instalment plan: part 1 is the downpayment, the rest are pieces of the balance.
  const plan = planOf(project.paymentPlan);
  const balancePaid = project.payments
    .filter((p) => p.status === "Confirmed" && p.direction === "INFLOW" && p.type === "CLIENT_BALANCE")
    .reduce((sum, p) => sum + p.amount, 0);
  const progress = plan
    ? planProgress(
        plan,
        { downpaymentAmount: f.downpaymentAmount, balanceAmount: f.balanceAmount, downpaymentVerified: f.downpaymentStatus === "Verified" },
        balancePaid
      )
    : null;
  const nextPiece = progress?.next && progress.next.number > 1 ? progress.next : null;
  const planLocked =
    closed
      ? "This order is closed."
      : f.balanceStatus === "Verified"
        ? "This order is fully paid."
        : balancePaid > 0
          ? "Part of the balance is already paid, so the plan can no longer change."
          : null;
  const repriceCurrent: RepriceCurrent = {
    serviceId: project.serviceId,
    serviceVariantId: project.serviceVariantId,
    chapters: (project.additionalData as { chapters?: number[] } | null)?.chapters ?? [],
    // A publication order is priced by how many papers it holds; the preview has
    // to know the count or it would quote one paper where three are charged.
    papers: (project.additionalData as { papers?: number } | null)?.papers ?? null,
    price: project.price,
    isExpressDelivery: project.isExpressDelivery,
    expressPercent: project.expressPercent ?? null,
    downpaymentVerified: project.downpaymentStatus === "Verified",
    balanceVerified: project.balanceStatus === "Verified",
    moneyIn,
    downpaymentAmount: project.downpaymentAmount,
    workerPayoutRate: project.workerPayoutRate,
    workerPayoutPaid: project.workerPayoutPaid,
    currentWorkerPayout: project.workerPayout,
    ambassadorId: project.ambassadorId,
    ambassadorCommRate: project.ambassadorCommRate,
    ambassadorCommPaid: project.ambassadorCommPaid,
    currentAmbassadorCommission: project.ambassadorCommission,
    parentAmbassadorId: project.parentAmbassadorId,
    parentCommRate: project.parentCommRate,
    parentCommPaid: project.parentCommPaid,
    currentParentCommission: project.parentCommission,
  };

  return (
    <div className="space-y-10">
      <section aria-labelledby="fin-price">
        <p id="fin-price" className="meta-label">
          Total price
        </p>
        <p className="mt-1 font-mono text-[2rem] font-medium leading-none tabular-nums text-foreground">
          {formatNaira(f.total)}
        </p>
        <div className="mt-4 divide-y divide-border/80">
          <Line label={`Downpayment${legPercents.down}`} amount={f.downpaymentAmount}>
            <PaymentStatusPill status={f.downpaymentStatus} date={project.downpaymentDate} />
          </Line>
          <Line label={`Balance${legPercents.balance}`} amount={f.balanceAmount}>
            <PaymentStatusPill status={f.balanceStatus} date={project.balanceDate} />
          </Line>
        </div>
      </section>

      {project.expressSurcharge && project.expressSurcharge > 0 && project.expressDays ? (
        <ExpressPanel
          canRefund={canVerify}
          data={{
            projectCode: project.projectId,
            days: project.expressDays,
            percent: project.expressPercent,
            fee: Math.round(project.expressSurcharge),
            workerShare: project.expressWorkerShare,
            dueAt: project.expressDueAt ? project.expressDueAt.toISOString() : null,
            onTime: project.expressOnTime,
            refundedAt: project.expressRefundedAt ? project.expressRefundedAt.toISOString() : null,
            overdue:
              expressOutcome({ expressSurcharge: project.expressSurcharge, expressDueAt: project.expressDueAt, firstSubmittedAt: null, now: new Date() }) === "late",
          }}
        />
      ) : null}

      <section className="space-y-3">
        <h3 className="text-[15px] font-semibold text-foreground">{canVerify ? "Verify payments" : "Payments"}</h3>
        {!canVerify ? (
          <p className="text-[13px] text-muted-foreground">
            Mark a bank transfer as paid here; finance confirms it from the Revenue Tracker and you are told when it is.
          </p>
        ) : null}
        <PaymentVerification
          projectCode={project.projectId}
          leg="downpayment"
          label="Downpayment"
          amount={f.downpaymentAmount}
          status={f.downpaymentStatus}
          date={project.downpaymentDate}
          canVerify={canVerify}
        />
        <PaymentVerification
          projectCode={project.projectId}
          leg="balance"
          label={nextPiece ? INSTALMENT_TEXT.partLabel(nextPiece.number, nextPiece.count) : "Balance"}
          amount={nextPiece ? nextPiece.amount : f.balanceAmount}
          status={f.balanceStatus}
          date={project.balanceDate}
          canVerify={canVerify}
        />
      </section>

      <PaymentPlanPanel
        projectCode={project.projectId}
        rows={progress?.rows ?? null}
        shares={plan?.shares ?? null}
        canChange={canPlan}
        locked={planLocked}
      />

      <section>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-semibold text-foreground">Payout breakdown</h3>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-xs font-medium",
              f.payoutsDue ? "bg-success/15 text-success" : "bg-elevated text-muted-foreground"
            )}
          >
            {f.payoutsDue ? "Due now" : "Due on completion"}
          </span>
        </div>
        <div className="mt-2 divide-y divide-border/80">
          <Line
            label={
              f.ambassadorName
                ? `Ambassador — ${f.ambassadorName}${f.ambassadorRate ? ` (${f.ambassadorRate}%)` : ""}`
                : "Ambassador"
            }
            amount={f.ambassadorCommission}
          >
            {f.ambassadorName && f.ambassadorCommission != null ? (
              <span className="block text-xs text-muted-foreground">
                {f.ambassadorCommPaid ? "Paid" : f.payoutsDue ? "Unpaid" : "Not yet due"}
                {project.ambassadorAllocatedAt ? ` · logged ${formatDate(project.ambassadorAllocatedAt)}` : ""}
                {project.ambassadorNotifiedAt
                  ? ` · emailed ${formatDate(project.ambassadorNotifiedAt)}`
                  : f.downpaymentStatus === "Verified"
                    ? " · not emailed"
                    : " · emailed when the downpayment is verified"}
              </span>
            ) : f.ambassadorName ? (
              <span className="block text-xs text-muted-foreground">Referrer — no commission on this job</span>
            ) : (
              <span className="block text-xs text-muted-foreground">No ambassador on this job</span>
            )}
            {closed ? null : (
              <AmbassadorAllocation
                projectCode={project.projectId}
                price={project.price}
                workerPayout={f.workerPayout ?? 0}
                downpaymentVerified={f.downpaymentStatus === "Verified"}
                current={{
                  ambassadorId: project.ambassadorId,
                  rate: project.ambassadorCommRate,
                  paid: project.ambassadorCommPaid,
                }}
                ambassadors={ambassadors}
              />
            )}
          </Line>
          <Line
            label={`Worker${f.workerName ? ` — ${f.workerName}` : ""} (${f.workerPayoutRate}%)`}
            amount={f.workerPayout}
          >
            <span className="text-xs text-muted-foreground">
              {project.workerPayoutPaid ? "Paid" : f.payoutsDue ? "Unpaid" : "Not yet due"}
            </span>
          </Line>
          {project.discountAmount > 0 ? (
            <Line label="Coupon discount" amount={project.discountAmount}>
              <span className="text-xs text-muted-foreground">
                Off the client&apos;s bill. Nobody&apos;s share above changes — EduCraft carries it.
              </span>
            </Line>
          ) : null}
          <Line label="EduCraft revenue" amount={f.educraftRevenue} strong />
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">
          An ambassador&apos;s commission comes off the job price and is logged as an expense the
          moment the job is allocated to them. Cancelling or refunding the job removes it. Payouts
          become due when the project reaches Completed.
        </p>
      </section>

      {canVerify && project.status !== "REFUNDED" ? (
        <section className="space-y-2">
          <h3 className="text-[15px] font-semibold text-foreground">Refund</h3>
          <p className="text-[13px] text-muted-foreground">
            {project.status === "CANCELLED"
              ? "This job was cancelled with money in. Decide: refund the client (and reverse what's owed) or keep it. Nothing was reversed on cancellation."
              : "Refund the client. Pick how far the work had gone; it reverses the commissions you choose and pays the worker for chapters delivered."}
          </p>
          <ProcessRefundDialog projectCode={project.projectId} cancelled={project.status === "CANCELLED"} />
        </section>
      ) : null}

      {canReprice && !closed ? (
        <section className="space-y-2">
          <h3 className="text-[15px] font-semibold text-foreground">Change service or price</h3>
          <p className="text-[13px] text-muted-foreground">
            Priced the wrong service (e.g. billed for data analysis on an implementation project)? Change the
            service or option here. The money already paid is re-applied to the new price — an overpaid
            downpayment reduces the balance still owed.
          </p>
          <RepriceDialog projectCode={project.projectId} services={repriceServices} current={repriceCurrent} />
        </section>
      ) : null}

      {canProBono && project.payments.length === 0 && !closed ? (
        <section className="space-y-2">
          <h3 className="text-[15px] font-semibold text-foreground">Pro bono</h3>
          <p className="text-[13px] text-muted-foreground">
            Giving this job away? It drops the price to zero and takes it out of the finance figures.
          </p>
          <MarkProBono projectCode={project.projectId} />
        </section>
      ) : null}

      {project.payments.length > 0 ? (
        <section>
          <h3 className="text-[15px] font-semibold text-foreground">Recorded payments</h3>
          <ul className="mt-2 divide-y divide-border/80">
            {project.payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="text-foreground first-letter:uppercase">
                    {p.type.replace(/_/g, " ").toLowerCase()}
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{p.paymentId}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(p.date)} · {p.status}
                    {p.reference ? ` · ref ${p.reference}` : ""}
                  </p>
                </div>
                <span className="shrink-0 font-mono tabular-nums text-foreground">
                  {p.direction === "OUTFLOW" ? "−" : ""}
                  {formatNaira(p.amount)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
