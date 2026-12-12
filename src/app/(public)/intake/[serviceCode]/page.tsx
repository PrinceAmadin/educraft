import { BackToServices } from "@/components/intake/BackToServices";
import type { Metadata } from "next";
import { isTopicUpgradeService } from "@/lib/topics/rules";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getServiceByCode } from "@/lib/services/intake";
import { resolveTemplate } from "@/lib/intake-templates";
import { IntakeForm } from "@/components/intake/IntakeForm";
import { RegistrationIntake } from "@/components/intake/RegistrationIntake";
import { listRegistrationOptions } from "@/lib/services/registration-view";
import { formatNaira } from "@/lib/utils";
import { isChapterService, normalizeChapters } from "@/lib/chapter-pricing";
import { isPublicationService, normalizePaperCount } from "@/lib/publication-pricing";
import { isPerPageService } from "@/lib/formatting/rules";
import { getHqContact } from "@/lib/services/hq-contact";
import { listTopicUpgradeOptions } from "@/lib/services/topic-view";
import { resolvePlanOffer } from "@/lib/services/finance/payment-plans";
import { INSTALMENT_TEXT } from "@/lib/finance/instalment-rules";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: { serviceCode: string };
}): Promise<Metadata> {
  const service = await getServiceByCode(params.serviceCode);
  return { title: service ? `Start: ${service.serviceName}` : "Service not found" };
}

export default async function IntakeServicePage({
  params,
  searchParams,
}: {
  params: { serviceCode: string };
  searchParams: { ref?: string; chapters?: string; papers?: string; option?: string; plan?: string; intended?: string };
}) {
  const [service, hq] = await Promise.all([getServiceByCode(params.serviceCode), getHqContact()]);
  if (!service) notFound();

  const template = resolveTemplate(service.intakeFormTemplate);

  // The price list can hand over a chapter choice and an option.
  const initialChapters = normalizeChapters(
    (searchParams.chapters ?? "")
      .split(",")
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n)),
    service.serviceCode
  );
  const initialVariantId = service.variants.some((v) => v.id === searchParams.option) ? searchParams.option : "";

  // The price list can hand over a paper count for the publication service.
  const initialPapers = searchParams.papers ? normalizePaperCount(Number(searchParams.papers)) : 1;

  // Validate a URL referral code so the form only prefills a real one.
  const ref = searchParams.ref?.trim();
  const referrer = ref
    ? await db.ambassador.findUnique({
        where: { referralCode: ref },
        select: { status: true },
      })
    : null;
  const initialReferralCode =
    referrer && referrer.status !== "Suspended" && referrer.status !== "Terminated"
      ? ref
      : undefined;

  // An instalment plan link. A bad one falls back to the standard terms, said plainly.
  const planLink = await resolvePlanOffer(searchParams.plan, { serviceCode: service.serviceCode });
  // An older trusted link the CEO has since replaced: carry on with the current one.
  if (planLink && !planLink.ok && planLink.reason === "replaced") {
    const keep = new URLSearchParams();
    for (const [k, v] of Object.entries(searchParams)) if (k !== "plan" && typeof v === "string") keep.set(k, v);
    keep.set("plan", planLink.token);
    redirect(`/intake/${encodeURIComponent(service.serviceCode)}?${keep.toString()}`);
  }
  // A trusted link that no longer works must not quietly turn into a pay-first form.
  const deadTrusted = planLink && !planLink.ok && (planLink.reason === "trusted_closed" || planLink.reason === "trusted_used") ? planLink.reason : null;
  const plan = planLink?.ok
    ? { token: (searchParams.plan ?? "").trim(), shares: planLink.shares, trusted: planLink.trusted, clientEmail: planLink.clientEmail }
    : null;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-12">
      <BackToServices href={initialReferralCode ? `/services?ref=${encodeURIComponent(initialReferralCode)}` : "/services"} />

      <div className="mb-9 mt-3">
        <h1 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight text-foreground sm:text-[2rem]">
          {service.serviceName}
        </h1>
        <p className="mt-1 font-mono text-sm text-muted-foreground">
          {service.pricingModel === "VARIABLE" && service.basePrice === 0
            ? "Price confirmed after review"
            : isChapterService(service.serviceCode)
              ? "Priced by the chapters you pick"
              : isPublicationService(service.serviceCode)
                ? "Priced by the number of papers"
                : isPerPageService(service.serviceCode)
                ? `${formatNaira(service.basePrice)} / page`
                : `${service.variants.length > 0 ? "from " : ""}${formatNaira(service.basePrice)}`}
          {template === "project_registration" ? " · comes off your project" : ` · ~${service.estimatedDays} days`}
        </p>
      </div>

      {planLink?.ok && planLink.trusted ? (
        <div className="mb-8 rounded-2xl bg-primary/10 p-4 text-sm">
          <p className="font-semibold text-foreground">{INSTALMENT_TEXT.trustedHeading}</p>
          <p className="mt-1 text-muted-foreground">
            {INSTALMENT_TEXT.trustedBody} You pay{" "}
            {planLink.shares.length
              ? INSTALMENT_TEXT.trustedSummary(planLink.shares)
              : INSTALMENT_TEXT.trustedStandardSummary(service.downpaymentPercentage)}
            .
          </p>
        </div>
      ) : planLink?.ok ? (
        <div className="mb-8 rounded-2xl bg-zone p-4 text-sm">
          <p className="font-semibold text-foreground">{INSTALMENT_TEXT.intakeHeading}</p>
          <p className="mt-1 text-muted-foreground">
            {INSTALMENT_TEXT.intakeBody} {INSTALMENT_TEXT.summary(planLink.shares)}.
          </p>
        </div>
      ) : deadTrusted ? null : planLink ? (
        <p role="status" className="mb-8 rounded-2xl bg-zone p-4 text-sm text-muted-foreground">
          {planLink.reason === "wrong_service" ? INSTALMENT_TEXT.linkWrongService : INSTALMENT_TEXT.linkInvalid}
        </p>
      ) : null}

      {deadTrusted ? (
        <div role="status" className="rounded-2xl bg-zone p-6 text-sm">
          <p className="font-medium text-foreground">
            {deadTrusted === "trusted_used" ? INSTALMENT_TEXT.trustedLinkUsedHeading : INSTALMENT_TEXT.trustedLinkClosedHeading}
          </p>
          <p className="mt-1 text-muted-foreground">
            {deadTrusted === "trusted_used" ? INSTALMENT_TEXT.trustedLinkUsed : INSTALMENT_TEXT.trustedLinkClosed}
          </p>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
            {deadTrusted === "trusted_used" ? (
              <Link href="/client" className="inline-flex min-h-[48px] items-center text-sm font-medium text-primary hover:underline">
                Go to my dashboard
              </Link>
            ) : (
              <a href={hq.whatsappUrl} className="inline-flex min-h-[48px] items-center text-sm font-medium text-primary hover:underline">
                Message us on WhatsApp ({hq.phone})
              </a>
            )}
            <Link
              href={`/intake/${encodeURIComponent(service.serviceCode)}`}
              className="inline-flex min-h-[48px] items-center text-sm text-muted-foreground hover:text-foreground hover:underline"
            >
              {INSTALMENT_TEXT.trustedLinkPayInstead}
            </Link>
          </div>
        </div>
      ) : template === "project_registration" ? (
        <RegistrationIntake
          withTopics={false}
          options={await listRegistrationOptions()}
          service={{
            serviceCode: service.serviceCode,
            serviceName: service.serviceName,
            basePrice: service.basePrice,
            estimatedDays: service.estimatedDays,
            expressDeliverySurcharge: null,
            expressSchedule: null,
            pricingModel: service.pricingModel,
            downpaymentPercentage: service.downpaymentPercentage,
            variants: [],
          }}
          universities={await db.university.findMany({
            orderBy: { name: "asc" },
            select: { id: true, name: true, abbreviation: true },
          })}
          initialReferralCode={initialReferralCode}
        />
      ) : template ? (
        <IntakeForm
          plan={plan}
          template={template}
          service={{
            serviceCode: service.serviceCode,
            serviceName: service.serviceName,
            basePrice: service.basePrice,
            estimatedDays: service.estimatedDays,
            expressDeliverySurcharge: service.expressDeliverySurcharge,
            expressSchedule: service.expressSchedule,
            pricingModel: service.pricingModel,
            downpaymentPercentage: service.downpaymentPercentage,
            variants: service.variants,
          }}
          universities={await db.university.findMany({
            orderBy: { name: "asc" },
            select: { id: true, name: true, abbreviation: true },
          })}
          initialReferralCode={initialReferralCode}
          initialChapters={initialChapters}
          initialPapers={initialPapers}
          initialVariantId={initialVariantId}
          topicUpgradeOptions={template === "academic_topic" ? await listTopicUpgradeOptions() : []}
          initialTopicIntended={template === "academic_topic" && isTopicUpgradeService(searchParams.intended) ? searchParams.intended : ""}
        />
      ) : (
        <div className="rounded-2xl bg-zone p-6 text-sm">
          <p className="font-medium text-foreground">This one we handle over WhatsApp</p>
          <p className="mt-1 text-muted-foreground">
            The online form for this service isn&apos;t ready yet. Message us on {hq.phone} or{" "}
            {hq.email} with your requirements and we&apos;ll take it from there.
          </p>
          <Link
            href="/services"
            className="mt-4 inline-flex text-sm font-medium text-primary hover:underline"
          >
            Choose another service
          </Link>
        </div>
      )}
    </div>
  );
}
