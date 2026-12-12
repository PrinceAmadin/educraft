"use client";

/**
 * The project registration order form (11 Dec 2026): first the projects the
 * student will order (one or more; the first ticked is the main one), then the
 * main project's own form with the topic optional. Two tabs at the top (12 Dec
 * 2026, founder): no topic yet, or topics not approved, where the student lists
 * the topics they already hold. The public link opens on the second.
 */

import * as React from "react";
import { LuCheck } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { IntakeForm, type ServiceProp } from "@/components/intake/IntakeForm";
import { degreeLevelForService, isPostgraduate } from "@/lib/degree-level";
import { REGISTRATION_TEXT, registrationChoices, toggleChoice, type RegistrationChoice, type RegistrationPick } from "@/lib/registration/rules";
import type { FormTemplate } from "@/lib/intake-templates";
import { cn, formatNaira } from "@/lib/utils";

export interface RegistrationOptionProp {
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  template: FormTemplate | null;
  variants: { id: string; name: string; priceAddon: number }[];
}

type UniversityOption = { id: string; name: string; abbreviation: string };

export function RegistrationIntake({
  service,
  options,
  universities,
  withTopics: startWithTopics,
  initialReferralCode,
}: {
  service: ServiceProp;
  options: RegistrationOptionProp[];
  universities: UniversityOption[];
  /** Which tab it opens on. */
  withTopics: boolean;
  initialReferralCode?: string;
}) {
  const usable = options.filter((o) => o.template);
  const [withTopics, setWithTopics] = React.useState(startWithTopics);
  const [picked, setPicked] = React.useState<RegistrationChoice[]>([]);
  const [phase, setPhase] = React.useState<"pick" | "form">("pick");
  const [error, setError] = React.useState<string | null>(null);

  const main = usable.find((o) => o.serviceCode === picked[0]?.serviceCode) ?? null;
  const picks: RegistrationPick[] = picked.map((p) => ({ serviceCode: p.serviceCode, variantId: p.variantId }));
  const names = picked.map((p) => p.label);

  function toggle(choice: RegistrationChoice) {
    setError(null);
    setPicked((list) => toggleChoice(list, choice));
  }
  function makeMain(choice: RegistrationChoice) {
    setPicked((list) => [choice, ...list.filter((p) => p.key !== choice.key)]);
  }
  function proceed() {
    if (!main) {
      setError("Tick the project you are registering for.");
      return;
    }
    setPhase("form");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (phase === "form" && main?.template) {
    return (
      <IntakeForm
        key={`${withTopics}:${main.template}:${picked.map((p) => p.key).join(",")}`}
        template={main.template}
        service={service}
        universities={universities}
        initialReferralCode={initialReferralCode}
        registration={{ picks, names, withTopics, onChangeProjects: () => setPhase("pick") }}
      />
    );
  }

  const groups = [
    { label: "Undergraduate", rows: usable.filter((o) => !isPostgraduate(degreeLevelForService(o.serviceCode))).flatMap(registrationChoices) },
    { label: "Postgraduate", rows: usable.filter((o) => isPostgraduate(degreeLevelForService(o.serviceCode))).flatMap(registrationChoices) },
  ].filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-8">
      <div role="tablist" aria-label={REGISTRATION_TEXT.tabsLabel} className="grid grid-cols-2 gap-1 rounded-xl bg-zone p-1">
        {[false, true].map((t) => (
          <button
            key={String(t)}
            type="button"
            role="tab"
            aria-selected={withTopics === t}
            onClick={() => setWithTopics(t)}
            className={cn(
              "min-h-12 rounded-lg px-2 text-sm font-medium transition-colors duration-fast",
              withTopics === t ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t ? REGISTRATION_TEXT.tabTopics : REGISTRATION_TEXT.tabNoTopic}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        {withTopics ? REGISTRATION_TEXT.linkIntro(service.basePrice) : REGISTRATION_TEXT.formIntro(service.basePrice)}
      </p>
      <section className="space-y-5">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">{REGISTRATION_TEXT.servicesQuestion}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{withTopics ? REGISTRATION_TEXT.servicesHintTopics : REGISTRATION_TEXT.servicesHint}</p>
        </div>
        {usable.length === 0 ? (
          <p className="rounded-xl bg-zone p-4 text-sm text-muted-foreground">No project can be registered online right now. Message us on WhatsApp.</p>
        ) : null}
        {groups.map((g) => (
          <div key={g.label} className="space-y-2">
            <p className="eyebrow">{g.label}</p>
            <ul className="divide-y divide-border/70">
              {g.rows.map((o) => {
                const on = picked.some((p) => p.key === o.key);
                const isMain = picked[0]?.key === o.key;
                return (
                  <li key={o.key} className="flex items-center gap-3 py-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => toggle(o)}
                      className="flex min-h-[48px] flex-1 items-center gap-3 rounded-lg text-left"
                    >
                      <span
                        className={cn(
                          "flex size-5 shrink-0 items-center justify-center rounded-md border",
                          on ? "border-primary bg-primary text-primary-foreground" : "border-input-border bg-input",
                        )}
                        aria-hidden
                      >
                        {on ? <LuCheck className="size-3.5" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">{o.label}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{formatNaira(o.price)}</span>
                      </span>
                    </button>
                    {isMain ? (
                      <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                        {REGISTRATION_TEXT.mainBadge}
                      </span>
                    ) : on ? (
                      <button
                        type="button"
                        onClick={() => makeMain(o)}
                        className="min-h-[44px] shrink-0 px-2 text-xs font-medium text-primary hover:underline"
                      >
                        Make main
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="button" onClick={proceed} disabled={usable.length === 0}>
          {withTopics ? REGISTRATION_TEXT.continueToTopics : "Continue"}
        </Button>
      </div>
    </div>
  );
}
