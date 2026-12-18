import { LuCircleCheck, LuFileText, LuHourglass, LuLandmark, LuMessageCircle, LuReceipt, LuWallet } from "react-icons/lu";
import type { CompanyBankDetails } from "@/lib/settings";
import { CopyValueButton } from "@/components/shared/CopyValueButton";
import { DownloadIcon } from "@/components/documents/viewer/FileRow";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { StatsCard, STATS_GRID } from "@/components/dashboard/StatsCard";
import { ClientPayButton } from "@/components/client/ClientPayButton";
import type { ClientPaymentRow, ClientProjectView } from "@/lib/services/client-portal";
import { educraftWaLink } from "@/lib/whatsapp";
import { formatDate, formatNaira } from "@/lib/utils";
import { INSTALMENT_TEXT } from "@/lib/finance/instalment-rules";
import { PAPERS_ORDER_TEXT } from "@/lib/publication/papers-order-rules";

/**
 * Payments: what is paid, what is left, a Pay button when something can be
 * paid now, and a receipt for every confirmed payment.
 */
export function ClientPaymentsPanel({
  project,
  payments,
  whatsapp,
  transfer = null,
  preview = false,
}: {
  project: ClientProjectView;
  payments: ClientPaymentRow[];
  /** EduCraft's WhatsApp line, international digits (HQ contact settings). */
  whatsapp: string;
  /** EduCraft's account, when staff listed this project for paying by direct transfer (Settings > General). */
  transfer?: CompanyBankDetails | null;
  /** Admin preview: shows the same page with nothing to click. */
  preview?: boolean;
}) {
  if (project.isProBono) {
    return (
      <div className="zone flex items-start gap-3 p-5">
        <LuCircleCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
        <div>
          <p className="font-medium text-foreground">No payment needed</p>
          <p className="mt-1 text-sm text-muted-foreground">EduCraft is doing this project for you free of charge.</p>
        </div>
      </div>
    );
  }

  const paid = payments.filter((p) => p.status === "Confirmed").reduce((sum, p) => sum + p.amount, 0);
  const due = Math.max(0, project.price - paid);
  const pending = payments.some((p) => p.status === "Pending");
  const bankLink = educraftWaLink(whatsapp, `Hi EduCraft, I need help paying for ${project.code}.`);
  const proofLink = educraftWaLink(whatsapp, `Hi EduCraft, I have paid for ${project.code} by bank transfer. Here is my receipt.`);
  const plan = project.plan;
  // On an instalment plan the balance is paid one part at a time.
  const balanceCharge = plan?.next && plan.next.number > 1 ? plan.next.amount : project.balanceAmount;
  const chargeNow = project.canPayDownpayment ? project.downpaymentAmount : balanceCharge;

  return (
    <div className="space-y-10">
      <section aria-label="Payment summary" className={STATS_GRID}>
        <StatsCard label="Paid so far" value={formatNaira(paid)} icon={LuCircleCheck} tone="success" detail={`of ${formatNaira(project.price)}`} />
        <StatsCard
          label="Left to pay"
          value={formatNaira(due)}
          detail={due > 0 ? undefined : "Fully paid"}
          detailTone="success"
          icon={LuWallet}
          tone={due > 0 ? "gold" : "success"}
        />
      </section>

      {plan ? (
        <section aria-label="Your payment plan">
          <h2 className="text-base font-semibold text-foreground">Your payment plan</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            You pay in {plan.rows.length} parts.{project.trustedOwed ? " Your work started before any payment." : ""}
          </p>
          <ul className="mt-3">
            {plan.rows.map((r) => (
              <li key={r.number} className="flex items-center justify-between gap-4 border-b border-border/40 py-3 last:border-0">
                <div className="flex min-w-0 items-center gap-3">
                  {r.paid ? (
                    <LuCircleCheck className="size-5 shrink-0 text-success" aria-label="Paid" />
                  ) : (
                    <LuHourglass className="size-5 shrink-0 text-muted-foreground" aria-label="Not paid yet" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[15px] font-medium text-foreground">
                      Instalment {r.number} · {r.percent}%
                    </p>
                    <p className="text-xs text-muted-foreground">{r.paid ? "Paid" : `Due ${r.dueLabel}`}</p>
                  </div>
                </div>
                <span className="font-mono text-sm text-foreground">{formatNaira(r.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {project.waitingFor ? (
        <section className="zone space-y-2 p-5">
          <h2 className="text-base font-semibold text-foreground">Not started yet</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {project.waitingFor} We&apos;ll tell you the moment it is, and your downpayment of{" "}
            {formatNaira(project.downpaymentAmount)} starts the work.
          </p>
        </section>
      ) : null}

      {project.canPayDownpayment || project.canPayBalance ? (
        <section className="zone space-y-3 p-5">
          <h2 className="text-base font-semibold text-foreground">
            {project.canPayDownpayment
              ? project.payOnce ? PAPERS_ORDER_TEXT.client.payHeading : plan || project.trustedOwed ? "Pay part 1" : "Pay your downpayment"
              : plan?.next ? `Pay ${plan.next.label.toLowerCase()}` : "Pay your balance"}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {project.canPayDownpayment
              ? project.payOnce
                ? project.status === "APPROVED" ? PAPERS_ORDER_TEXT.client.payReady : PAPERS_ORDER_TEXT.client.payEarly
                : project.trustedOwed
                ? INSTALMENT_TEXT.trustedLine(formatNaira(project.downpaymentAmount))
                : "Your first payment starts the work."
              : plan?.next && plan.next.number < plan.next.count
                ? plan.next.isDue
                  ? "This instalment is now due. Your work carries on while you pay it."
                  : `This instalment is due ${plan.next.dueLabel}. You can pay it early if you like.`
                : plan?.next && project.status !== "APPROVED"
                  ? `Your last instalment is due ${plan.next.dueLabel}. ${project.balanceUnlocks ? `Once it is paid, ${project.balanceUnlocks} open for download.` : ""}`
              : project.status === "APPROVED"
                ? "Your project passed our quality check. The balance unlocks delivery."
                : project.balanceUnlocks
                  ? `Paying the balance now unlocks ${project.balanceUnlocks} for download as soon as ${project.balanceUnlockCount === 1 ? "it's" : "each is"} ready.`
                  : "Paying the balance now means your delivery is ready to go as soon as it passes our quality check."}
          </p>
          {preview ? (
            <p className="text-sm font-medium text-foreground">
              [Pay {formatNaira(chargeNow)}]
            </p>
          ) : (
            <ClientPayButton
              projectCode={project.code}
              leg={project.canPayDownpayment ? "downpayment" : "balance"}
              label={`Pay ${formatNaira(chargeNow)}`}
            />
          )}
          {transfer ? (
            <div className="space-y-3 pt-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <LuLandmark className="size-4 text-primary" aria-hidden />
                Or pay by bank transfer
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Transfer {formatNaira(chargeNow)} from any bank app to this account, then send us your receipt on WhatsApp.
                We&apos;ll confirm it and it will show in your history below.
              </p>
              <dl className="divide-y divide-border/40">
                {[
                  { label: "Amount", shown: formatNaira(chargeNow), copy: String(chargeNow), mono: true },
                  { label: "Account number", shown: transfer.accountNumber!, copy: transfer.accountNumber!.replace(/\s+/g, ""), mono: true },
                  { label: "Bank", shown: transfer.bankName!, copy: transfer.bankName!, mono: false },
                  { label: "Account name", shown: transfer.accountName!, copy: transfer.accountName!, mono: false },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3 py-1.5">
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">{row.label}</dt>
                      <dd className={row.mono ? "font-mono text-base font-medium text-foreground" : "text-[15px] font-medium text-foreground"}>
                        {row.shown}
                      </dd>
                    </div>
                    {preview ? null : <CopyValueButton value={row.copy} what={row.label.toLowerCase()} />}
                  </div>
                ))}
              </dl>
              <a
                href={proofLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                <LuMessageCircle className="size-4" aria-hidden />
                Send your receipt on WhatsApp
              </a>
            </div>
          ) : null}
          <a
            href={bankLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            <LuMessageCircle className="size-4" aria-hidden />
            Trouble paying? Message us on WhatsApp
          </a>
        </section>
      ) : null}

      <section>
        <h2 className="text-base font-semibold text-foreground">History</h2>
        {pending ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-gold">
            <LuHourglass className="size-4" aria-hidden />
            A payment is being confirmed. This usually takes a minute; refresh to check.
          </p>
        ) : null}
        {payments.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <ul className="mt-3">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border/40 py-3.5 last:border-0">
                <div className="min-w-0">
                  <p className="text-[15px] font-medium text-foreground">
                    {p.partLabel ?? (p.leg === "balance" ? "Balance" : "Downpayment")} ·{" "}
                    <span className="font-mono">{formatNaira(p.amount)}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatDate(p.date)}
                    {p.method ? ` · ${p.method}` : ""}
                    {p.status === "Pending" ? " · being confirmed" : p.status === "Duplicate" ? " · paid twice, refund due" : p.status === "Refunded" ? " · refunded" : ""}
                  </p>
                </div>
                {p.status === "Confirmed" ? (
                  <span className="flex items-center">
                    <ViewLink href={`/api/client/projects/${encodeURIComponent(project.code)}/payments/${p.id}/receipt`} title={`Receipt ${p.receiptNo}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary transition-colors hover:bg-zone">
                      <LuReceipt className="size-4" aria-hidden />
                      Receipt
                      <span className="sr-only"> for {p.receiptNo}</span>
                    </ViewLink>
                    <DownloadIcon href={`/api/client/projects/${encodeURIComponent(project.code)}/payments/${p.id}/receipt`} title={`Receipt ${p.receiptNo}`} className="text-primary" />
                  </span>
                ) : p.status === "Pending" ? (
                  <span className="flex items-center">
                    <ViewLink href={`/api/client/projects/${encodeURIComponent(project.code)}/payments/${p.id}/invoice`} title={`Invoice ${p.receiptNo}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary transition-colors hover:bg-zone" data-invoice-link>
                      <LuFileText className="size-4" aria-hidden />
                      Invoice
                      <span className="sr-only"> for {p.receiptNo}</span>
                    </ViewLink>
                    <DownloadIcon href={`/api/client/projects/${encodeURIComponent(project.code)}/payments/${p.id}/invoice`} title={`Invoice ${p.receiptNo}`} className="text-primary" />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
