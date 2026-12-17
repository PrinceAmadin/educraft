import { LuPresentation, LuReceipt } from "react-icons/lu";
import { DownloadIcon } from "@/components/documents/viewer/FileRow";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { ClientPayButton } from "@/components/client/ClientPayButton";
import { formatDate, formatNaira } from "@/lib/utils";
import { SUB_ORDER_TEXT } from "@/lib/presentation/sub-order";
import { clientSlidesCharges } from "@/lib/services/presentation/client-slides";

const T = SUB_ORDER_TEXT.client;

/** Defence slides added to this project: each charge, paid once, with its receipt. Nothing when there are none. */
export async function ClientSlidesCharges({ reportId, preview }: { reportId: string; preview: boolean }) {
  const charges = await clientSlidesCharges(reportId);
  if (!charges.length) return null;
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <LuPresentation className="size-4 text-primary" aria-hidden />
        {T.heading}
      </h3>
      <ul>
        {charges.map((c) => (
          <li key={c.code} className="space-y-3 border-b border-border/40 py-3.5 last:border-0">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="text-[15px] font-medium text-foreground">
                {T.charge}
                {c.state !== "free" ? (
                  <>
                    {" "}
                    · <span className="font-mono">{formatNaira(c.amount)}</span>
                  </>
                ) : null}
              </p>
              <p className={`text-sm ${c.state === "to_pay" ? "text-gold" : "text-success"}`}>
                {c.state === "free" ? T.free : c.state === "paid" ? T.paid : c.payments.some((p) => p.status === "Pending") ? T.confirming : null}
              </p>
            </div>
            {c.state === "to_pay" ? (
              preview ? (
                <p className="text-sm font-medium text-foreground">[{T.pay(formatNaira(c.amount))}]</p>
              ) : (
                <ClientPayButton projectCode={c.code} leg="downpayment" label={T.pay(formatNaira(c.amount))} />
              )
            ) : null}
            {c.payments
              .filter((p) => p.status === "Confirmed")
              .map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {formatDate(p.date)}
                    {p.method ? ` · ${p.method}` : ""}
                  </span>
                  <span className="flex items-center">
                    <ViewLink href={`/api/client/projects/${encodeURIComponent(c.code)}/payments/${p.id}/receipt`} title={T.receipt} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary transition-colors hover:bg-zone">
                      <LuReceipt className="size-4" aria-hidden />
                      {T.receipt}
                    </ViewLink>
                    <DownloadIcon href={`/api/client/projects/${encodeURIComponent(c.code)}/payments/${p.id}/receipt`} title={T.receipt} className="text-primary" />
                  </span>
                </div>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
