import { db } from "@/lib/db";
import { retrievePayment, type MoneyMovesDispute, type MoneyMovesEvent, type MoneyMovesPayment } from "@/lib/moneymoves";
import { providerOfReference } from "@/lib/payment-types";
import { notifyFinance } from "@/lib/services/notifications";
import { resyncPaystackReference } from "@/lib/services/paystack-payments";
import { alertPaymentAttention, watDateTime } from "@/lib/services/team-alerts";
import { formatNaira } from "@/lib/utils";

/**
 * What HQ does with a Money Moves webhook. Money is only ever credited after
 * asking Money Moves again by reference (the same path as the client's return
 * page and finance's Sync), and crediting claims its row first, so an event
 * delivered twice credits once.
 *
 * Throws when something went wrong on our side: the route then answers 500 and
 * Money Moves tries again, up to five more times over about a day.
 */
export async function handleMoneyMovesEvent(event: MoneyMovesEvent): Promise<void> {
  switch (event.type) {
    case "payment.successful": {
      const ref = hqReference(event.data.object as MoneyMovesPayment);
      if (ref) await resyncPaystackReference(ref);
      return;
    }
    case "payment.underpaid": {
      const sent = event.data.object as MoneyMovesPayment;
      if (hqReference(sent)) await underpaid(await retrievePayment(sent.id));
      return;
    }
    case "dispute.created":
      await disputed(event.data.object as MoneyMovesDispute);
      return;
    default:
      return;
  }
}

/** A payment from HQ's own checkout, not a payment link made in their dashboard. */
function hqReference(p: MoneyMovesPayment): string | null {
  const ref = p.checkout_reference;
  return ref && providerOfReference(ref) === "MONEYMOVES" ? ref : null;
}

/** "EC-00012 (Ada Okafor)", or the client alone when the order is not a project yet. */
async function whose(p: MoneyMovesPayment): Promise<{ code: string | null; label: string }> {
  const name = p.customer?.name?.trim() || p.customer?.email?.trim() || null;
  let code = typeof p.metadata?.projectCode === "string" ? p.metadata.projectCode : null;
  if (!code && p.checkout_reference) {
    const staged = await db.pendingIntake.findUnique({ where: { reference: p.checkout_reference }, select: { resultProjectCode: true } });
    code = staged?.resultProjectCode ?? null;
  }
  const who = name ?? "a client";
  return { code, label: code ? `${code} (${who})` : `a new order from ${who}` };
}

async function underpaid(p: MoneyMovesPayment): Promise<void> {
  // Topped up or accepted since the event was sent: nothing to chase.
  if (p.status !== "underpaid") return;
  const { code, label } = await whose(p);
  const received = p.received_ngn ?? 0;
  const short = Math.max(0, p.amount_ngn - received);
  const next = "Money Moves is holding it and HQ has not marked the order paid. In Money Moves, accept what arrived or refund it.";
  await notifyFinance({
    title: "Client sent less than the full amount",
    message: `${formatNaira(received)} arrived for ${label}, ${formatNaira(short)} short. ${next} Reference ${p.reference}.`,
    type: "urgent",
    link: code ? `/admin/projects/${code}` : "/admin/finance/reconciliation",
  });
  alertPaymentAttention(p.reference, {
    subject: `Action needed: payment ${formatNaira(short)} short (${code ?? p.reference})`,
    heading: "A client sent less than the full amount",
    intro: next,
    rows: [
      { label: "For", value: label },
      { label: "Due", value: formatNaira(p.amount_ngn), mono: true },
      { label: "Arrived", value: formatNaira(received), mono: true },
      { label: "Short by", value: formatNaira(short), mono: true },
      { label: "Phone", value: p.customer?.phone ?? null, mono: true },
      { label: "Money Moves reference", value: p.reference, mono: true },
    ],
  });
}

async function disputed(d: MoneyMovesDispute): Promise<void> {
  const payment = await retrievePayment(d.payment);
  const { code, label } = await whose(payment);
  const by = d.reply_by ? watDateTime(new Date(d.reply_by)) : null;
  const who = d.kind === "bank_claim" ? "The client's bank is claiming this payment back" : "A client is disputing this payment";
  const next = `Reply in Money Moves${by ? ` by ${by}` : ""}. With no reply in time, it closes against EduCraft.`;
  await notifyFinance({
    title: "Payment disputed",
    message: `${who}: ${formatNaira(d.amount_ngn)} for ${label}. ${next} Reference ${d.reference}.`,
    type: "urgent",
    link: code ? `/admin/projects/${code}` : "/admin/finance/reconciliation",
  });
  alertPaymentAttention(d.reference, {
    subject: `Action needed${by ? ` by ${by}` : ""}: ${formatNaira(d.amount_ngn)} disputed (${code ?? d.reference})`,
    heading: "Payment disputed",
    intro: `${who}. ${next}`,
    rows: [
      { label: "For", value: label },
      { label: "Amount", value: formatNaira(d.amount_ngn), mono: true },
      { label: "Reason", value: d.reason.replace(/_/g, " ") },
      { label: "Reply by", value: by },
      { label: "Dispute reference", value: d.reference, mono: true },
      { label: "Payment reference", value: payment.reference, mono: true },
    ],
  });
}
