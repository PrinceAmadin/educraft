/** Payment providers: who takes a checkout, references, Money Moves checkout body, what counts as paid, webhook signatures (no DB, no network). */
import crypto from "crypto";
import { checkoutBody, isValidSignature, transactionFromCheckout, type MoneyMovesCheckout, type MoneyMovesPayment } from "@/lib/moneymoves";
import { chooseProvider, gatewayMethod, gatewayName, providerOfReference } from "@/lib/payment-types";

let passed = 0;
const failed: string[] = [];
function check(name: string, ok: boolean) {
  if (ok) passed++;
  else failed.push(name);
}

const live = { key: "sk_live_x", webhookSecret: "whsec_x", production: true };
check("no key: Paystack", chooseProvider({ production: true }) === "PAYSTACK");
check("live key + secret on the live site: Money Moves", chooseProvider(live) === "MONEYMOVES");
check("a TEST key never takes payments on the live site", chooseProvider({ ...live, key: "sk_test_x" }) === "PAYSTACK");
check("no webhook secret on the live site: stays on Paystack", chooseProvider({ ...live, webhookSecret: " " }) === "PAYSTACK");
check("a test key works off the live site", chooseProvider({ key: "sk_test_x", production: false }) === "MONEYMOVES");
check("PAYMENT_PROVIDER=paystack goes back", chooseProvider({ ...live, override: "Paystack" }) === "PAYSTACK");

check("an old project reference is Paystack's", providerOfReference("EC-00012-DP-1765000000000") === "PAYSTACK");
check("an old pay-first reference is Paystack's", providerOfReference("INTAKE-3f0c-mm") === "PAYSTACK");
check("-MM is Money Moves", providerOfReference("EC-00012-I2-1765000000000-MM") === "MONEYMOVES");
check("no reference", gatewayName(null) === "Paystack");
check("method label", gatewayMethod("INTAKE-x-MM", "bank_transfer") === "Money Moves (bank transfer)" && gatewayMethod("INTAKE-x", "card") === "Paystack (card)");

const body = checkoutBody({
  email: "ec-00012@no-email.educraft.ng",
  customerName: "Ada Okafor",
  amountNaira: 20000,
  reference: "EC-00012-DP-1-MM",
  callbackUrl: "https://educraft-hq.com/x",
  metadata: { projectCode: "EC-00012", leg: "downpayment", instalmentNo: 2 },
});
check("naira, never kobo", body.amount === 20000 && body.currency === "NGN");
check("the client pays the fee", body.fee_payer === "customer");
check("bank transfer only", JSON.stringify(body.methods) === '["bank_transfer"]');
check("the placeholder email is never sent", JSON.stringify(body.customer) === '{"name":"Ada Okafor"}');
check("open 48 hours", body.expires_in === 172800);

const payment: MoneyMovesPayment = {
  id: "p", mode: "test", status: "successful", reference: "MMB-X", checkout_reference: "R-MM", metadata: null, currency: "NGN",
  amount_ngn: 20400, received_ngn: 20400, method: "bank_transfer", paid_at: "2026-12-15T08:31:46.168Z",
};
const checkout = (status: MoneyMovesCheckout["status"], p: MoneyMovesPayment | null): MoneyMovesCheckout => ({
  id: "c", status, url: "", amount: 20000, currency: "NGN", reference: "R-MM", metadata: { leg: "balance" }, payment: p,
});
const paid = transactionFromCheckout("R-MM", checkout("paid", payment));
check("paid in full is success, in kobo, with our metadata", paid.status === "success" && paid.amount === 2_040_000 && paid.metadata?.leg === "balance");
for (const s of ["open", "expired", "cancelled"] as const) {
  check(`${s} is pending, never failed (a late transfer still counts)`, transactionFromCheckout("R-MM", checkout(s, null)).status === "pending");
}
check("underpaid is not success", transactionFromCheckout("R-MM", checkout("open", { ...payment, status: "underpaid", received_ngn: 20300 })).status === "pending");

const now = 1_792_271_452_000;
const raw = '{"id":"evt_1","type":"payment.successful"}';
const sign = (t: number, secret = "whsec_a") => `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
const t = now / 1000;
check("a good signature", isValidSignature(raw, sign(t), "whsec_a", now));
check("another secret", !isValidSignature(raw, sign(t, "whsec_b"), "whsec_a", now));
check("a changed body", !isValidSignature(raw + " ", sign(t), "whsec_a", now));
check("older than five minutes", !isValidSignature(raw, sign(t - 301), "whsec_a", now));
check("no header", !isValidSignature(raw, null, "whsec_a", now));
check("no secret configured refuses everything", !isValidSignature(raw, sign(t, ""), "", now) && !isValidSignature(raw, sign(t), undefined, now));
check("rubbish header", !isValidSignature(raw, "hello", "whsec_a", now));

console.log(`${passed} passed, ${failed.length} failed`);
for (const f of failed) console.log("  FAILED:", f);
process.exit(failed.length ? 1 : 0);
