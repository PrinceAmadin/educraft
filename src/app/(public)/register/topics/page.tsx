import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import { BackToServices } from "@/components/intake/BackToServices";
import { RegistrationIntake } from "@/components/intake/RegistrationIntake";
import { getHqContact } from "@/lib/services/hq-contact";
import { getRegistrationService, listRegistrationOptions } from "@/lib/services/registration-view";
import { formatNaira } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Register your topics" };

/**
 * The public registration link (11 Dec 2026, founder): for students who already
 * hold topics their supervisor has not approved yet (EduCraft gave many of them
 * topics before the topic package existed). They list their topics and pay only
 * the registration fee, never the topic fee.
 */
export default async function RegisterTopicsPage({ searchParams }: { searchParams: { ref?: string } }) {
  const [service, hq] = await Promise.all([getRegistrationService(), getHqContact()]);

  const ref = searchParams.ref?.trim();
  const referrer = ref ? await db.ambassador.findUnique({ where: { referralCode: ref }, select: { status: true } }) : null;
  const initialReferralCode = referrer && referrer.status !== "Suspended" && referrer.status !== "Terminated" ? ref : undefined;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-12">
      <BackToServices href="/services" />
      <div className="mb-9 mt-3">
        <h1 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight text-foreground sm:text-[2rem]">
          Register your project topics
        </h1>
        {service ? (
          <p className="mt-1 font-mono text-sm text-muted-foreground">{formatNaira(service.basePrice)} · comes off your project</p>
        ) : null}
      </div>
      {service ? (
        <RegistrationIntake
          withTopics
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
          universities={await db.university.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, abbreviation: true } })}
          initialReferralCode={initialReferralCode}
        />
      ) : (
        <div className="rounded-2xl bg-zone p-6 text-sm">
          <p className="font-medium text-foreground">Registration is not open online right now</p>
          <p className="mt-1 text-muted-foreground">
            Message us on {hq.phone} and we&apos;ll register you.
          </p>
          <Link href={hq.whatsappUrl} className="mt-4 inline-flex min-h-[48px] items-center text-sm font-medium text-primary hover:underline">
            Message us on WhatsApp
          </Link>
        </div>
      )}
    </div>
  );
}
