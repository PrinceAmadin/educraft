import Link from "next/link";
import { LuCheck, LuMinus } from "react-icons/lu";
import { TIER_COPY } from "@/lib/formatting/tier-copy";
import type { FormatTier } from "@/lib/formatting/rules";
import { cn } from "@/lib/utils";

/**
 * What a formatting tier does, in plain words (founder, 11 Dec 2026). Used on
 * the order form, the service page and the client's project page, so every
 * place says the same thing.
 */
export function FormattingTierPanel({
  tier,
  heading,
  switchHref,
  className,
}: {
  tier: FormatTier;
  /** Defaults to the tier's name. */
  heading?: string;
  /** "Need the writing fixed too?" / "Only need the layout?" link to the other tier. */
  switchHref?: string | null;
  className?: string;
}) {
  const copy = TIER_COPY[tier];
  const other = TIER_COPY[tier === "FORMAT_ONLY" ? "EDIT_AND_FORMAT" : "FORMAT_ONLY"];
  return (
    <section className={cn("space-y-4 rounded-2xl bg-zone p-4 sm:p-5", className)}>
      <h2 className="text-base font-semibold tracking-tight text-foreground">{heading ?? copy.name}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        {copy.summary.map((p) => (
          <p key={p}>{p}</p>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="meta-label mb-2">What we change</p>
          <ul className="space-y-1.5 text-sm text-foreground">
            {copy.changes.map((c) => (
              <li key={c} className="flex gap-2">
                <LuCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <span>{c}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-4">
          <div>
            <p className="meta-label mb-2">What stays yours</p>
            <ul className="space-y-1.5 text-sm text-foreground">
              {copy.untouched.map((c) => (
                <li key={c} className="flex gap-2">
                  <LuMinus className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="meta-label mb-2">Our promise</p>
            <ul className="space-y-1.5 text-sm text-foreground">
              {copy.promise.map((c) => (
                <li key={c} className="flex gap-2">
                  <LuCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      {switchHref ? (
        <p className="text-sm text-muted-foreground">
          {tier === "FORMAT_ONLY" ? "Need the writing fixed too? " : "Only need the layout? "}
          <Link href={switchHref} className="font-medium text-primary underline-offset-4 hover:underline">
            Choose {other.name}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
