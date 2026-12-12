"use client";

import * as React from "react";
import Link from "next/link";
import { ChapterCalculator } from "@/components/services/ChapterCalculator";
import { SERVICES_VIEW_KEY } from "@/components/intake/BackToServices";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { LuArrowRight, LuCheck, LuChevronDown, LuSearch, LuSearchX, LuX } from "react-icons/lu";
import { QuantityStepper } from "@/components/services/QuantityStepper";
import {
  cartProblem,
  cartTotals,
  decodeCart,
  encodeCart,
  isCartable,
  isReportService,
  maxCopies,
  MAX_CART_LINES,
  type CartLine,
} from "@/lib/cart";
import { isPublicationService, MAX_PAPERS } from "@/lib/publication-pricing";
import { isPerPageService } from "@/lib/formatting/rules";
import { Input } from "@/components/ui/input";
import {
  baseOptionLabel,
  CHAPTER_SUBTABS,
  groupServices,
  hasFixedSection,
  isServiceTabKey,
  SERVICE_TABS,
  servicesOnTab,
  priceLabel,
  turnaroundLabel,
  type ChapterSubtabKey,
  type ServiceTabKey,
} from "@/lib/service-groups";
import { isRegistrationTemplate } from "@/lib/registration/rules";
import type { PublicService } from "@/lib/services/intake";
import { cn, formatNaira } from "@/lib/utils";

/** What the price list was showing, as kept in its own URL (`/services?tab=…&sub=…&q=…&cart=…`). */
export interface CatalogueState {
  tab?: string;
  sub?: string;
  q?: string;
  cart?: string;
  /** Carried into every form link: an ambassador's code and an instalment plan link. */
  ref?: string;
  plan?: string;
}

/** The query a form link carries on: the referral code and the plan link, when the page had them. */
function carryParams(carry: Pick<CatalogueState, "ref" | "plan">): URLSearchParams {
  const q = new URLSearchParams();
  if (carry.ref) q.set("ref", carry.ref);
  if (carry.plan) q.set("plan", carry.plan);
  return q;
}

function withQuery(path: string, q: URLSearchParams): string {
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * The public price list.
 *
 * Search filters by name (and by option and description, so "data analysis"
 * finds the FYP variant). Tabs narrow by level (8 Dec 2026: Undergraduate,
 * Postgraduate, Chapter-based, All). Rows are compact and separated by faint
 * dividers — no card per service. Every row goes straight to its form; ticking
 * several builds one order.
 *
 * The tab, sub-tab, search and ticked services live in the page's own URL
 * (replaceState, no history entries), so Back from a form, a reload, or a
 * phone reopening a discarded tab all land on the same view with the same
 * services ticked.
 */
export function ServicesCatalogue({
  services,
  initial = {},
  perExtra = 0,
}: {
  services: PublicService[];
  initial?: CatalogueState;
  /** The multi-service saving per extra service (naira). */
  perExtra?: number;
}) {
  const known = new Map(services.map((s) => [s.serviceCode, s]));
  const [query, setQuery] = React.useState(initial.q ?? "");
  const [tab, setTab] = React.useState<ServiceTabKey>(isServiceTabKey(initial.tab) ? initial.tab : "undergraduate");
  const [sub, setSub] = React.useState<ChapterSubtabKey>(
    CHAPTER_SUBTABS.some((t) => t.key === initial.sub) ? (initial.sub as ChapterSubtabKey) : "fyp"
  );
  const [expanded, setExpanded] = React.useState<string | null>(null);
  // The cart: kept in state and in this page's URL, handed to /order in the URL.
  const [cart, setCart] = React.useState<CartLine[]>(() =>
    decodeCart(initial.cart).filter((l, i, all) => known.has(l.serviceCode) && all.findIndex((x) => x.serviceCode === l.serviceCode) === i)
  );
  const carry = { ref: initial.ref, plan: initial.plan };

  // Keep the view in the URL, so Back and reload come back to it.
  React.useEffect(() => {
    const params = carryParams(carry);
    if (tab !== "undergraduate") params.set("tab", tab);
    if (tab === "chapters" && sub !== "fyp") params.set("sub", sub);
    if (query.trim()) params.set("q", query.trim());
    if (cart.length) params.set("cart", encodeCart(cart));
    const next = withQuery(window.location.pathname, params);
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, "", next);
    // For the forms' "All services" link: back to this exact view.
    try {
      window.sessionStorage.setItem(SERVICES_VIEW_KEY, next);
    } catch {
      // Private mode or storage off: the link opens the plain list instead.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, sub, query, cart]);

  const lineFor = (code: string) => cart.find((l) => l.serviceCode === code);
  const reportsInCart = cart
    .map((l) => services.find((s) => s.serviceCode === l.serviceCode))
    .filter((s): s is PublicService => Boolean(s && isReportService(s)));
  function toggleLine(s: PublicService) {
    setCart((cur) => {
      if (cur.some((l) => l.serviceCode === s.serviceCode)) {
        // Papers waiting on a report that leaves the cart stop waiting.
        return cur
          .filter((l) => l.serviceCode !== s.serviceCode)
          .map((l) => (l.after === s.serviceCode ? { ...l, after: undefined } : l));
      }
      if (cur.length >= MAX_CART_LINES) return cur;
      return [...cur, { serviceCode: s.serviceCode, quantity: 1, ...(isPublicationService(s.serviceCode) ? { papers: 1 } : {}) }];
    });
  }
  function updateLine(code: string, patch: Partial<CartLine>) {
    setCart((cur) => cur.map((l) => (l.serviceCode === code ? { ...l, ...patch } : l)));
  }
  function setChapterLine(s: PublicService, line: CartLine | null) {
    setCart((cur) => {
      const rest = cur.filter((l) => l.serviceCode !== s.serviceCode);
      if (!line) return rest;
      return rest.length >= MAX_CART_LINES ? cur : [...rest, line];
    });
  }

  const q = query.trim().toLowerCase();
  const visible = services.filter((s) => {
    if (!q) return true;
    return (
      s.serviceName.toLowerCase().includes(q) ||
      (s.description?.toLowerCase().includes(q) ?? false) ||
      s.variants.some((v) => v.name.toLowerCase().includes(q))
    );
  });
  // A search looks across every tab; a tab only narrows an empty search.
  const sections = groupServices(servicesOnTab(visible, q ? "all" : tab));

  return (
    <div>
      {/* ── Search ── */}
      <label className="relative block">
        <span className="sr-only">Search services</span>
        <LuSearch
          aria-hidden
          className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-subtle"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search services…"
          className="h-[52px] rounded-xl pl-11 pr-11 text-base"
          autoComplete="off"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-lg text-subtle transition-colors hover:text-foreground"
          >
            <LuX className="size-4" aria-hidden />
          </button>
        ) : null}
      </label>

      {/* ── Tabs: final year first (the core product), then everything else ── */}
      <div
        role="tablist"
        aria-label="Service categories"
        className="no-scrollbar mt-4 flex gap-1 overflow-x-auto rounded-xl bg-zone p-1"
      >
        {SERVICE_TABS.map((t) => {
          const on = !q && tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                setQuery("");
                setTab(t.key);
              }}
              className={cn(
                "min-h-11 flex-1 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-medium sm:px-3.5 sm:text-sm transition-colors duration-fast",
                on ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ── Results ── */}
      <div className="mt-10 space-y-12" aria-live="polite">
        {sections.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-zone px-6 py-14 text-center">
            <LuSearchX className="size-6 text-subtle" aria-hidden />
            <p className="text-sm font-medium text-foreground">
              No services match {q ? `“${query.trim()}”` : "this tab"}
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setTab("all");
              }}
              className="text-sm font-medium text-primary hover:underline"
            >
              Show every service
            </button>
          </div>
        ) : (
          sections.map(({ group, services: rows }) => (
            <section key={group.key} aria-labelledby={`group-${group.key}`}>
              <h2
                id={`group-${group.key}`}
                className="border-b border-border pb-3 text-lg font-semibold tracking-tight text-foreground"
              >
                {group.label}
              </h2>
              <ul className="divide-y divide-border/80">
                {rows
                  .filter((s) => !hasFixedSection(s.serviceCode))
                  .map((s) => (
                      <ServiceRow
                        key={s.id}
                        service={s}
                        open={expanded === s.id}
                        onToggle={() => setExpanded((cur) => (cur === s.id ? null : s.id))}
                        line={lineFor(s.serviceCode)}
                        onPick={() => toggleLine(s)}
                        onLine={(patch) => updateLine(s.serviceCode, patch)}
                        reports={reportsInCart}
                        cartFull={cart.length >= MAX_CART_LINES}
                        carry={carry}
                      />
                    ))}
              </ul>
              {group.key === "chapters"
                ? (() => {
                    const chapterServices = CHAPTER_SUBTABS.flatMap((t) => {
                      const svc = rows.find((s) => s.serviceCode === t.serviceCode);
                      return svc ? [{ ...t, service: svc }] : [];
                    });
                    const shown = chapterServices.find((t) => t.key === sub) ?? chapterServices[0];
                    if (!shown) return null;
                    return (
                      <div>
                        {chapterServices.length > 1 ? (
                          <div role="tablist" aria-label="Level" className="mt-4 flex gap-1.5">
                            {chapterServices.map((t) => (
                              <button
                                key={t.key}
                                type="button"
                                role="tab"
                                aria-selected={shown.key === t.key}
                                onClick={() => setSub(t.key)}
                                className={cn(
                                  "min-h-11 rounded-full px-4 text-[13.5px] font-medium transition-colors duration-fast",
                                  shown.key === t.key ? "bg-foreground text-background" : "bg-zone text-muted-foreground hover:text-foreground"
                                )}
                              >
                                {t.label}
                              </button>
                            ))}
                          </div>
                        ) : null}
                        <ChapterSection
                          key={shown.service.id}
                          service={shown.service}
                          fullName={shown.fullName}
                          carry={carry}
                          inCart={lineFor(shown.service.serviceCode)}
                          onCart={(line) => setChapterLine(shown.service, line)}
                        />
                      </div>
                    );
                  })()
                : null}
            </section>
          ))
        )}
      </div>

      <CartBar cart={cart} services={services} perExtra={perExtra} carry={carry} onClear={() => setCart([])} />
    </div>
  );
}

/** Where Continue goes: one plain line keeps today's single-service form; more goes to /order. */
function cartHref(cart: CartLine[], carry: Pick<CatalogueState, "ref" | "plan">): string {
  const only = cart.length === 1 ? cart[0] : null;
  const q = carryParams(carry);
  if (only && only.quantity === 1 && !only.after) {
    if (only.chapters?.length) q.set("chapters", only.chapters.join(","));
    if (only.papers && only.papers > 1) q.set("papers", String(only.papers));
    if (only.variantId) q.set("option", only.variantId);
    return withQuery(`/intake/${only.serviceCode}`, q);
  }
  q.delete("plan"); // an instalment plan link is one service at a time
  q.set("cart", encodeCart(cart));
  return withQuery("/order", q);
}

/** The running order: sticky at the bottom on every screen once something is ticked. */
function CartBar({
  cart,
  services,
  perExtra,
  carry,
  onClear,
}: {
  cart: CartLine[];
  services: PublicService[];
  perExtra: number;
  carry: Pick<CatalogueState, "ref" | "plan">;
  onClear: () => void;
}) {
  const reduced = useReducedMotion();
  const problem = cart.length ? cartProblem(cart, services) : null;
  const totals = cart.length && !problem ? cartTotals(cart, services, perExtra) : null;
  const projects = totals?.units.length ?? 0;
  return (
    <AnimatePresence>
      {cart.length > 0 ? (
        <motion.div
          key="cart"
          initial={reduced ? false : { y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={reduced ? undefined : { y: 24, opacity: 0 }}
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
          className="sticky bottom-0 z-20 -mx-4 mt-8 bg-background/95 px-4 py-3 pb-safe shadow-[0_-12px_24px_-18px_rgb(15_23_42/0.25)] backdrop-blur sm:mx-0 sm:rounded-2xl sm:bg-card sm:px-5 sm:shadow-soft"
          role="region"
          aria-label="Your order"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {cart.length} service{cart.length === 1 ? "" : "s"}
                {projects > cart.length ? <span className="text-muted-foreground"> · {projects} projects</span> : null}
              </p>
              {totals ? (
                <>
                  <p className="text-[13px] text-muted-foreground">
                    <span className="font-mono font-medium tabular-nums text-foreground">{formatNaira(totals.dueNow)}</span>
                    {" now · "}
                    <span className="font-mono font-medium tabular-nums text-foreground">{formatNaira(totals.total - totals.dueNow)}</span>
                    {" when it's finished"}
                  </p>
                  {totals.saving > 0 ? (
                    <p className="text-[13px] font-medium text-success">
                      Picking {cart.length} services saves you{" "}
                      <span className="font-mono tabular-nums">{formatNaira(totals.saving)}</span>
                    </p>
                  ) : null}
                </>
              ) : problem ? (
                <p className="text-[13px] text-danger">{problem}</p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onClear}
                className="min-h-11 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:text-foreground"
              >
                Clear
              </button>
              {totals ? (
                <Link
                  href={cartHref(cart, carry)}
                  className="inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-5 text-[0.9375rem] font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  Continue
                  <LuArrowRight className="size-[18px]" aria-hidden />
                </Link>
              ) : null}
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** The tick box that adds a service to the order (44px target, 20px box). */
function PickBox({ checked, disabled, label, onClick }: { checked: boolean; disabled?: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-lg disabled:opacity-40"
    >
      <span
        className={cn(
          "flex size-5 items-center justify-center rounded-md transition-colors duration-fast",
          checked ? "bg-primary text-primary-foreground" : "bg-input shadow-[inset_0_0_0_1.5px_rgb(100_116_139/0.55)]"
        )}
      >
        {checked ? <LuCheck className="size-3.5" aria-hidden /> : null}
      </span>
    </button>
  );
}

function ServiceRow({
  service,
  open,
  onToggle,
  line,
  onPick,
  onLine,
  reports,
  cartFull,
  carry,
}: {
  carry: Pick<CatalogueState, "ref" | "plan">;
  service: PublicService;
  open: boolean;
  onToggle: () => void;
  line?: CartLine;
  onPick: () => void;
  onLine: (patch: Partial<CartLine>) => void;
  reports: PublicService[];
  cartFull: boolean;
}) {
  const cartable = isCartable(service);
  const copies = maxCopies(service);
  const publication = isPublicationService(service.serviceCode);
  const reduced = useReducedMotion();
  const hasOptions = service.variants.length > 0;
  // A range's figures, or what a per-page formatting tier does, sit under the name.
  const showRange = ((service.pricingModel === "VARIABLE" && service.basePrice > 0) || isPerPageService(service.serviceCode) || isRegistrationTemplate(service.intakeFormTemplate)) && service.description;
  const panelId = `options-${service.id}`;

  const name = hasOptions ? (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={panelId}
      className="group/name inline-flex min-h-11 items-center gap-2 text-left text-[15px] font-medium text-foreground"
    >
      {service.serviceName}
      <LuChevronDown
        aria-hidden
        className={cn(
          "size-4 shrink-0 text-subtle transition-transform duration-fast group-hover/name:text-foreground",
          open && "rotate-180"
        )}
      />
    </button>
  ) : (
    <p className="flex min-h-11 items-center text-[15px] font-medium text-foreground">
      {service.serviceName}
    </p>
  );

  return (
    <li className="py-3 sm:py-2">
      <div className="flex items-start gap-1">
      {cartable ? (
        <PickBox
          checked={Boolean(line)}
          disabled={!line && cartFull}
          label={`Add ${service.serviceName} to your order`}
          onClick={onPick}
        />
      ) : (
        <span className="-ml-2 size-11 shrink-0" aria-hidden />
      )}
      <div className="grid min-w-0 flex-1 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[1fr_6.5rem_9.5rem_auto]">
        <div className="min-w-0">
          {name}
          {showRange ? (
            <p className="-mt-1 line-clamp-2 pb-1 text-[13px] text-muted-foreground">{service.description}</p>
          ) : null}
        </div>

        {/* Turnaround + price: stacked under the name on phones, columns from sm */}
        <span className="col-start-1 row-start-2 text-[13px] text-muted-foreground sm:col-start-auto sm:row-start-auto">
          {turnaroundLabel(service.estimatedDays)}
          <span className="font-mono font-medium tabular-nums text-foreground sm:hidden">
            {" · "}
            {priceLabel(service)}
          </span>
        </span>
        <span className="hidden text-right font-mono text-sm font-medium tabular-nums text-foreground sm:block">
          {priceLabel(service)}
        </span>

        <Link
          href={withQuery(`/intake/${service.serviceCode}`, carryParams(carry))}
          className="col-start-2 row-span-2 row-start-1 inline-flex min-h-11 items-center gap-1 justify-self-end text-sm font-medium text-primary hover:text-primary-hover sm:col-start-auto sm:row-span-1 sm:row-start-auto"
          aria-label={`Start ${service.serviceName}`}
        >
          Start
          <LuArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </div>
      </div>

      {line && (copies > 1 || publication) ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pb-2 pl-10 pt-1">
          {publication ? (
            <QuantityStepper
              value={line.papers ?? 1}
              max={MAX_PAPERS}
              noun="paper"
              onChange={(n) => onLine({ papers: n })}
            />
          ) : (
            <QuantityStepper value={line.quantity} max={copies} noun="copy" onChange={(n) => onLine({ quantity: n })} />
          )}
          {publication && reports.length > 0 ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[13.5px] text-foreground">
              <input
                type="checkbox"
                className="size-4 accent-[hsl(var(--primary))]"
                checked={Boolean(line.after)}
                onChange={(e) => onLine({ after: e.target.checked ? reports[0].serviceCode : undefined, variantId: undefined })}
              />
              <span>
                Write them from my {reports[0].serviceName.toLowerCase()} in this order
                <span className="block text-xs text-muted-foreground">You pay for the papers once it is approved.</span>
              </span>
            </label>
          ) : null}
        </div>
      ) : null}

      <AnimatePresence initial={false}>
        {hasOptions && open ? (
          <motion.ul
            id={panelId}
            key="options"
            initial={reduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={reduced ? undefined : { height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
            className="overflow-hidden"
          >
            {[
              { name: baseOptionLabel(service.variants), total: service.basePrice },
              ...service.variants.map((v) => ({ name: v.name, total: service.basePrice + v.priceAddon })),
            ].map((opt) => (
              <li
                key={opt.name}
                className="flex items-baseline justify-between gap-4 py-1.5 pl-4 text-[13.5px] first:mt-1 last:mb-2"
              >
                <span className="text-muted-foreground">{opt.name}</span>
                <span className="font-mono font-medium tabular-nums text-foreground">{formatNaira(opt.total)}</span>
              </li>
            ))}
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </li>
  );
}

/** The chapter-based report: pick chapters, see the sum, continue. Plain on purpose. */
function ChapterSection({
  service,
  fullName,
  carry,
  inCart,
  onCart,
}: {
  fullName: string;
  carry: Pick<CatalogueState, "ref" | "plan">;
  service: PublicService;
  inCart?: CartLine;
  onCart: (line: CartLine | null) => void;
}) {
  const [chapters, setChapters] = React.useState<number[]>(inCart?.chapters ?? []);
  const [withAnalysis, setWithAnalysis] = React.useState(Boolean(inCart?.variantId));
  const variant = service.variants[0];
  const addon = variant?.priceAddon ?? 0;
  // Once in the order, changing the chapters changes the order too.
  const inCartNow = Boolean(inCart);
  React.useEffect(() => {
    if (!inCartNow) return;
    onCart(
      chapters.length
        ? { serviceCode: service.serviceCode, quantity: 1, chapters, ...(withAnalysis && variant ? { variantId: variant.id } : {}) }
        : null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapters, withAnalysis]);

  const query = carryParams(carry);
  if (chapters.length > 0) query.set("chapters", chapters.join(","));
  if (withAnalysis && variant) query.set("option", variant.id);

  return (
    <div className="pt-4">
      <p className="max-w-[56ch] text-[13.5px] leading-relaxed text-muted-foreground">
        Each chapter is charged as a fixed share of the full {fullName} price.
      </p>
      <div className="mt-5">
        <ChapterCalculator
          chapters={chapters}
          onChapters={setChapters}
          withAnalysis={withAnalysis}
          onWithAnalysis={setWithAnalysis}
          basePrice={service.basePrice}
          serviceCode={service.serviceCode}
          analysisAddon={addon}
        />
      </div>
      {chapters.length > 0 ? (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() =>
              onCart(
                inCart
                  ? null
                  : { serviceCode: service.serviceCode, quantity: 1, chapters, ...(withAnalysis && variant ? { variantId: variant.id } : {}) }
              )
            }
            className="inline-flex h-12 items-center gap-2 rounded-xl bg-zone px-5 text-[0.9375rem] font-medium text-foreground hover:bg-zone/70"
          >
            {inCart ? <LuCheck className="size-4 text-primary" aria-hidden /> : null}
            {inCart ? "In your order (remove)" : "Add to order"}
          </button>
          <Link
            href={`/intake/${service.serviceCode}?${query.toString()}`}
            className="inline-flex h-12 items-center justify-between gap-6 bg-primary px-6 text-[0.9375rem] font-medium text-primary-foreground [clip-path:polygon(0_0,100%_0,100%_calc(100%-11px),calc(100%-11px)_100%,0_100%)] hover:bg-primary-hover"
          >
            Continue
            <LuArrowRight className="size-[18px]" aria-hidden />
          </Link>
        </div>
      ) : null}
    </div>
  );
}
