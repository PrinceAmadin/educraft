"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert, Loader2, Plus, Pencil } from "lucide-react";
import { LuLayers, LuPackage, LuLink2, LuRotateCcw, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/forms/Field";
import { EmptyState } from "@/components/shared/EmptyState";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { CATEGORY_LABELS, CATEGORY_ORDER, TEMPLATE_CHOICES } from "@/lib/intake-templates";
import { isRegistrationTemplate } from "@/lib/registration/rules";
import { createServiceFormSchema, updateServiceFormSchema } from "@/lib/validations/settings";
import type { CreateServiceInput } from "@/lib/validations/settings";
import type { DeletedServiceRow, ServiceRow } from "@/lib/services/service-catalog";
import { deleteWarning } from "@/lib/service-delete";
import { PLACEABLE_TABS, SERVICE_GROUPS, autoGroupKey, autoTabsFor, hasFixedSection, type PlaceableTabKey } from "@/lib/service-groups";
import { formatNaira } from "@/lib/utils";
import {
  EXPRESS_GROUPS,
  PRICING_TEXT,
  computePrices,
  describeWorkedPrice,
  fieldLabel,
  ruleChip,
  validateRule,
  type ExpressGroup,
  type PriceChange,
  type PricedService,
  type PricingRule,
  type PricingSettings,
  type RuleKind,
} from "@/lib/price-rules";

function toPriced(rows: ServiceRow[]): PricedService[] {
  return rows.map((r) => ({
    id: r.id,
    code: r.serviceCode,
    name: r.serviceName,
    isActive: r.isActive,
    basePrice: r.basePrice,
    express: r.expressDeliverySurcharge,
    expressGroup: r.expressGroup,
    rule: r.pricingRule,
    variants: r.variants.map((v) => ({ ...v })),
  }));
}

const showNaira = (n: number | null) => (n === null ? "none" : formatNaira(n));

/** "Saving this also changes N services": every before → after, for a confirm step. */
function ChangeList({ changes }: { changes: PriceChange[] }) {
  return (
    <ul className="max-h-72 space-y-1.5 overflow-y-auto text-sm">
      {changes.map((c, i) => (
        <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg bg-zone px-3 py-2">
          <span className="min-w-0">
            <span className="font-mono text-xs text-foreground">{c.code}</span>{" "}
            <span className="text-muted-foreground">{fieldLabel(c.field)}</span>
          </span>
          <span className="font-mono tabular-nums text-foreground">
            {showNaira(c.from)} <span className="text-muted-foreground">→</span> {showNaira(c.to)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Shared shape the form works with — a superset of create/update inputs. */
type ServiceFormValues = Omit<CreateServiceInput, "serviceCode"> & {
  serviceCode?: string;
  isActive?: boolean;
};

const PRICING_MODELS = [
  { value: "FIXED", label: "Fixed" },
  { value: "VARIABLE", label: "Variable (priced per order)" },
  { value: "QUOTE", label: "Quote only" },
] as const;

export function ServiceCatalogManager({
  services,
  pricing,
  deleted,
  canManage,
}: {
  services: ServiceRow[];
  pricing: PricingSettings;
  deleted: DeletedServiceRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [deleting, setDeleting] = React.useState<ServiceRow | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<ServiceRow | null>(null);

  const grouped = React.useMemo(() => {
    const byCat = new Map<string, ServiceRow[]>();
    for (const s of services) {
      const list = byCat.get(s.category) ?? [];
      list.push(s);
      byCat.set(s.category, list);
    }
    return CATEGORY_ORDER.map((cat) => ({ cat, rows: byCat.get(cat) ?? [] })).filter(
      (g) => g.rows.length > 0
    );
  }, [services]);

  function openCreate() {
    setEditing(null);
    setDialogOpen(true);
  }
  function openEdit(row: ServiceRow) {
    setEditing(row);
    setDialogOpen(true);
  }
  function close(refresh: boolean) {
    setDialogOpen(false);
    setEditing(null);
    if (refresh) router.refresh();
  }

  return (
    <div className="space-y-6">
      <SharedPricing services={services} pricing={pricing} canManage={canManage} />

      {canManage ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4" aria-hidden />
            Add service
          </Button>
        </div>
      ) : null}

      {services.length === 0 ? (
        <EmptyState
          icon={LuPackage}
          title="No services yet"
          description="Add the first service clients can order."
        />
      ) : null}

      {grouped.map(({ cat, rows }) => (
        <div key={cat}>
          <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <LuLayers className="size-3.5" aria-hidden />
            {CATEGORY_LABELS[cat] ?? cat}
          </h3>

          {/* Mobile cards */}
          <div className="space-y-2 md:hidden">
            {rows.map((s) => (
              <div key={s.id} className="surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{s.serviceName}</p>
                    <p className="font-mono text-xs text-muted-foreground">{s.serviceCode}</p>
                  </div>
                  <Badge variant={s.isActive ? "success" : "neutral"}>
                    {s.isActive ? "Active" : "Inactive"}
                  </Badge>
                </div>
                <div className="mt-2 flex items-center justify-between text-sm">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono tabular-nums text-foreground">
                      {s.pricingModel === "FIXED" ? formatNaira(s.basePrice) : PRICING_MODELS.find((p) => p.value === s.pricingModel)?.label}
                    </span>
                    <RuleChip rule={s.pricingRule} />
                  </span>
                  <span className="text-xs text-muted-foreground">{s.downpaymentPercentage}% down</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{placementLabel(s)}</p>
                {canManage ? (
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="outline" className="min-h-11 flex-1" onClick={() => openEdit(s)}>
                      <Pencil className="size-4" aria-hidden />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11 text-danger hover:text-danger"
                      aria-label={`Delete ${s.serviceName}`}
                      onClick={() => setDeleting(s)}
                    >
                      <LuTrash2 className="size-4" aria-hidden />
                      Delete
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[13px] text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Service</th>
                  <th className="px-4 py-2.5 font-medium">Price</th>
                  <th className="px-4 py-2.5 font-medium">Downpayment</th>
                  <th className="px-4 py-2.5 font-medium">Days</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  {canManage ? <th className="px-4 py-2.5 font-medium" /> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{s.serviceName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{s.serviceCode}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{placementLabel(s)}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono tabular-nums text-foreground">
                        {s.pricingModel === "FIXED"
                          ? formatNaira(s.basePrice)
                          : PRICING_MODELS.find((p) => p.value === s.pricingModel)?.label}
                      </span>
                      <div className="mt-1"><RuleChip rule={s.pricingRule} /></div>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">
                      {s.downpaymentPercentage}%
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">
                      {s.estimatedDays}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={s.isActive ? "success" : "neutral"}>
                        {s.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </td>
                    {canManage ? (
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <Button size="sm" variant="ghost" onClick={() => openEdit(s)}>
                          <Pencil className="size-4" aria-hidden />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger hover:text-danger"
                          aria-label={`Delete ${s.serviceName}`}
                          onClick={() => setDeleting(s)}
                        >
                          <LuTrash2 className="size-4" aria-hidden />
                          Delete
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {deleted.length > 0 ? <DeletedServices rows={deleted} canManage={canManage} /> : null}

      <DeleteServiceDialog
        service={deleting}
        onClose={(changed) => {
          setDeleting(null);
          if (changed) router.refresh();
        }}
      />

      <Dialog open={dialogOpen} onOpenChange={(o) => !o && close(false)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          {dialogOpen ? (
            <ServiceForm
              key={editing?.id ?? "new"}
              initial={editing}
              services={services}
              pricing={pricing}
              onDone={() => close(true)}
              onCancel={() => close(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** "Undergraduate, Postgraduate · Project topic + approval page" */
function placementLabel(s: ServiceRow): string {
  const tabs = PLACEABLE_TABS.filter((t) => s.tabs.includes(t.key)).map((t) => t.label);
  const section = SERVICE_GROUPS.find((g) => g.key === s.section)?.label;
  return [tabs.length ? tabs.join(", ") : "All tab only", section].filter(Boolean).join(" · ");
}

function DeleteServiceDialog({ service, onClose }: { service: ServiceRow | null; onClose: (changed: boolean) => void }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => setError(null), [service]);

  async function remove() {
    if (!service) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/settings/services/${service.id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "That could not be deleted.");
      }
      onClose(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={service !== null} onOpenChange={(o) => !o && !busy && onClose(false)}>
      <DialogContent>
        {service ? (
          <>
            <DialogHeader>
              <DialogTitle>Delete {service.serviceName}?</DialogTitle>
              <DialogDescription>{deleteWarning(service.projectCount)}</DialogDescription>
            </DialogHeader>
            {error ? <p className="text-sm text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" size="sm" className="min-h-11" disabled={busy} onClick={() => onClose(false)}>
                Keep it
              </Button>
              <Button variant="destructive" size="sm" className="min-h-11" disabled={busy} onClick={remove}>
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                Delete service
              </Button>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Deleted services past projects still name: restorable, and nowhere else in HQ. */
function DeletedServices({ rows, canManage }: { rows: DeletedServiceRow[]; canManage: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function restore(id: string) {
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/settings/services/${id}`, { method: "POST" });
      if (!res.ok) throw new Error("That could not be restored.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be restored.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <details className="rounded-xl bg-zone p-4">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-foreground">
        Deleted services ({rows.length})
      </summary>
      <p className="text-xs text-muted-foreground">
        Kept because past projects used them. A restored service comes back switched off.
      </p>
      <ul className="mt-2 divide-y divide-border/80">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm text-foreground">{r.serviceName}</p>
              <p className="text-xs text-muted-foreground">
                <span className="font-mono">{r.serviceCode}</span> · {r.projectCount} project{r.projectCount === 1 ? "" : "s"}
              </p>
            </div>
            {canManage ? (
              <Button size="sm" variant="ghost" className="min-h-11" disabled={busy !== null} onClick={() => restore(r.id)}>
                {busy === r.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LuRotateCcw className="size-4" aria-hidden />}
                Restore
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </details>
  );
}

function RuleChip({ rule }: { rule: PricingRule | null }) {
  const label = ruleChip(rule);
  if (!label) return null;
  return (
    <Badge variant="info" className="gap-1 font-normal">
      <LuLink2 className="size-3" aria-hidden />
      {label}
    </Badge>
  );
}

/** The figures several services share: the combo discount and the express fees. */
function SharedPricing({
  services,
  pricing,
  canManage,
}: {
  services: ServiceRow[];
  pricing: PricingSettings;
  canManage: boolean;
}) {
  const router = useRouter();
  const [discount, setDiscount] = React.useState(String(pricing.comboDiscount));
  const [fees, setFees] = React.useState<Record<ExpressGroup, string>>({
    FINAL_YEAR: pricing.expressFees.FINAL_YEAR === null ? "" : String(pricing.expressFees.FINAL_YEAR),
    GENERAL: pricing.expressFees.GENERAL === null ? "" : String(pricing.expressFees.GENERAL),
  });
  const [confirm, setConfirm] = React.useState<PriceChange[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const usedBy = (g: ExpressGroup) => services.filter((s) => s.isActive && s.expressGroup === g).length;
  const comboCount = services.filter((s) => s.isActive && s.pricingRule?.kind === "BUNDLE" && s.pricingRule.discount === "SHARED").length;

  function next(): PricingSettings | null {
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const d = Number(discount);
    const f = { FINAL_YEAR: num(fees.FINAL_YEAR), GENERAL: num(fees.GENERAL) };
    const bad = (n: number | null) => n !== null && (!Number.isInteger(n) || n < 0);
    if (discount.trim() === "" || bad(d) || bad(f.FINAL_YEAR) || bad(f.GENERAL)) {
      setError("Use whole naira, 0 or more.");
      return null;
    }
    return { comboDiscount: d, expressFees: f };
  }

  function review() {
    setError(null);
    const settings = next();
    if (!settings) return;
    const { changes } = computePrices(toPriced(services), settings);
    if (changes.length === 0) {
      setError("Nothing would change.");
      return;
    }
    setConfirm(changes);
  }

  async function save() {
    const settings = next();
    if (!settings) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/settings/services/pricing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "That could not be saved.");
      }
      setConfirm(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-xl bg-zone p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-foreground">Shared pricing</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Change one figure here and every service that uses it is re-priced. {PRICING_TEXT.frozen}
      </p>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field
          label="Combo discount (₦)"
          htmlFor="comboDiscount"
          hint={`Taken off ${comboCount} combo${comboCount === 1 ? "" : "s"} using the shared discount`}
        >
          <Input
            id="comboDiscount"
            type="number"
            inputMode="numeric"
            min={0}
            disabled={!canManage}
            value={discount}
            onChange={(e) => setDiscount(e.target.value)}
          />
        </Field>
        {/* Express is priced per day since 8 Dec 2026 (Settings > Services > Express charges). The old
            flat group fees are kept in the data for orders priced under them, but no longer edited here. */}
        <p className="text-[13px] text-muted-foreground sm:col-span-2">
          Express is now priced for each day the client picks:{" "}
          <a href="/admin/settings/services/express" className="font-medium text-primary hover:underline">
            Express charges
          </a>
          .
        </p>
      </div>
      {error && !confirm ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
      {canManage ? (
        <div className="mt-4 flex justify-end">
          <Button size="sm" onClick={review}>Review changes</Button>
        </div>
      ) : null}

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && !saving && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Re-price {confirm?.length ?? 0} figure{confirm?.length === 1 ? "" : "s"}?</DialogTitle>
            <DialogDescription>{PRICING_TEXT.frozen}</DialogDescription>
          </DialogHeader>
          {confirm ? <ChangeList changes={confirm} /> : null}
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setConfirm(null)}>Back</Button>
            <Button size="sm" disabled={saving} onClick={save}>
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Save and re-price
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

type RuleChoice = RuleKind | "OWN";
type ExpressChoice = ExpressGroup | "OWN";

function ServiceForm({
  initial,
  services,
  pricing,
  onDone,
  onCancel,
}: {
  initial: ServiceRow | null;
  services: ServiceRow[];
  pricing: PricingSettings;
  onDone: () => void;
  onCancel: () => void;
}) {
  const isEdit = initial !== null;
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<{ data: ServiceFormValues; changes: PriceChange[] } | null>(null);

  // How the price is worked out.
  const rule0 = initial?.pricingRule ?? null;
  const [kind, setKind] = React.useState<RuleChoice>(rule0?.kind ?? "OWN");
  const [parts, setParts] = React.useState<{ code: string; variant: string }[]>(
    rule0?.kind === "BUNDLE" ? rule0.parts.map((p) => ({ code: p.code, variant: p.variant ?? "" })) : [{ code: "", variant: "" }, { code: "", variant: "" }],
  );
  const [ownDiscount, setOwnDiscount] = React.useState<string>(
    rule0?.kind === "BUNDLE" && rule0.discount !== "SHARED" ? String(rule0.discount) : "",
  );
  const [of, setOf] = React.useState(rule0 && rule0.kind !== "BUNDLE" ? rule0.of : "");
  const [percent, setPercent] = React.useState(rule0?.kind === "SHARE" ? String(rule0.percent) : "");
  const [expressChoice, setExpressChoice] = React.useState<ExpressChoice>(initial?.expressGroup ?? (isEdit ? "OWN" : "FINAL_YEAR"));

  // Where it sits on the price list. Until the founder touches either, a new
  // service follows the automatic placement for its code, category and form.
  const [placement, setPlacement] = React.useState<{ tabs: PlaceableTabKey[]; section: string } | null>(
    initial ? { tabs: initial.tabs, section: initial.section } : null,
  );

  const sources = services.filter((s) => s.isActive && s.id !== initial?.id);

  function buildRule(): PricingRule | null {
    if (kind === "OWN") return null;
    if (kind === "BUNDLE") {
      return {
        kind: "BUNDLE",
        parts: parts.filter((p) => p.code).map((p) => (p.variant ? { code: p.code, variant: p.variant } : { code: p.code })),
        discount: ownDiscount.trim() === "" ? "SHARED" : Number(ownDiscount),
      };
    }
    if (kind === "SHARE") return { kind: "SHARE", of, percent: Number(percent) };
    return { kind: "SAME_AS", of };
  }

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ServiceFormValues>({
    resolver: zodResolver(isEdit ? updateServiceFormSchema : createServiceFormSchema) as Resolver<ServiceFormValues>,
    defaultValues: isEdit
      ? {
          serviceName: initial.serviceName,
          category: initial.category,
          basePrice: initial.basePrice,
          pricingModel: initial.pricingModel,
          intakeFormTemplate: initial.intakeFormTemplate,
          estimatedDays: initial.estimatedDays,
          requiresDownpayment: initial.requiresDownpayment,
          downpaymentPercentage: initial.downpaymentPercentage,
          description: initial.description ?? "",
          deliverables: initial.deliverables ?? "",
          expressDeliverySurcharge: initial.expressDeliverySurcharge ?? undefined,
          sortOrder: initial.sortOrder,
          isActive: initial.isActive,
          maxQuantity: initial.maxQuantity,
        }
      : {
          serviceCode: "",
          serviceName: "",
          category: "ACADEMIC",
          basePrice: 0,
          pricingModel: "FIXED",
          intakeFormTemplate: "",
          estimatedDays: 7,
          maxQuantity: 1,
          requiresDownpayment: true,
          downpaymentPercentage: 45,
          description: "",
          deliverables: "",
          sortOrder: 0,
        },
  });

  // The template is a list now (11 Dec 2026); "Other" keeps a typed value for forms that finish on WhatsApp.
  const knownTemplate = (v: string | undefined) => TEMPLATE_CHOICES.some((c) => c.value === v);
  const [templateOther, setTemplateOther] = React.useState<boolean>(
    isEdit ? !knownTemplate(initial!.intakeFormTemplate) : false,
  );
  const templateValue = watch("intakeFormTemplate") ?? "";
  const registration = isRegistrationTemplate(templateValue);

  const code = (isEdit ? initial!.serviceCode : watch("serviceCode") ?? "").trim().toUpperCase();
  const autoSection = autoGroupKey({ serviceCode: code, category: watch("category") ?? "ACADEMIC", intakeFormTemplate: templateValue });
  const place = placement ?? { tabs: autoTabsFor(autoSection), section: autoSection };
  const sectionFixed = hasFixedSection(code);
  const typedPrice = Number(watch("basePrice")) || 0;
  const typedExpress = watch("expressDeliverySurcharge");
  const rule = buildRule();

  /** The catalogue as it would be after this save, worked out the same way the server does. */
  const preview = React.useMemo(() => {
    const base = toPriced(services);
    const mine: PricedService = {
      id: initial?.id,
      code: code || "NEW",
      name: initial?.serviceName ?? "New service",
      isActive: initial?.isActive ?? true,
      basePrice: typedPrice,
      express: expressChoice === "OWN" ? (typedExpress === undefined || (typedExpress as unknown) === "" ? null : Number(typedExpress)) : (initial?.expressDeliverySurcharge ?? null),
      expressGroup: expressChoice === "OWN" ? null : expressChoice,
      rule,
      variants: (initial?.variants ?? []).map((v) => ({ ...v })),
    };
    const after = isEdit ? base.map((s) => (s.code === initial!.serviceCode ? mine : s)) : [...base, mine];
    const problems = validateRule(mine.code, rule, after);
    if (problems.length) return { problems, worked: null, changes: [] as PriceChange[] };
    try {
      const { services: computed, changes } = computePrices(after, pricing);
      return {
        problems: [] as string[],
        worked: describeWorkedPrice(mine.code, computed, pricing, formatNaira),
        // Only other services: this one's own figures are on the form.
        changes: changes.filter((c) => c.code !== mine.code),
      };
    } catch {
      return { problems: [PRICING_TEXT.errors.cycle("")], worked: null, changes: [] as PriceChange[] };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, pricing, code, typedPrice, typedExpress, expressChoice, JSON.stringify(rule)]);

  async function send(data: ServiceFormValues) {
    setSubmitError(null);
    try {
      const payload = {
        ...data,
        tabs: place.tabs,
        section: place.section,
        pricingRule: rule,
        expressGroup: expressChoice === "OWN" ? null : expressChoice,
      };
      const res = await fetch(
        isEdit ? `/api/admin/settings/services/${initial!.id}` : "/api/admin/settings/services",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "That could not be saved.");
      }
      onDone();
    } catch (err) {
      setPending(null);
      setSubmitError(err instanceof Error ? err.message : "That could not be saved.");
    }
  }

  const onSubmit = async (data: ServiceFormValues) => {
    if (preview.problems.length) {
      setSubmitError(preview.problems.join(" "));
      return;
    }
    if (preview.changes.length > 0) {
      setPending({ data, changes: preview.changes });
      return;
    }
    await send(data);
  };

  if (pending) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            Saving this also changes {new Set(pending.changes.map((c) => c.code)).size} service
            {new Set(pending.changes.map((c) => c.code)).size === 1 ? "" : "s"}
          </DialogTitle>
          <DialogDescription>{PRICING_TEXT.frozen}</DialogDescription>
        </DialogHeader>
        <ChangeList changes={pending.changes} />
        {submitError ? <p className="text-sm text-danger">{submitError}</p> : null}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" size="sm" disabled={isSubmitting} onClick={() => setPending(null)}>Back</Button>
          <Button size="sm" disabled={isSubmitting} onClick={handleSubmit(send)}>
            {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Save and re-price
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isEdit ? `Edit ${initial.serviceName}` : "Add a service"}</DialogTitle>
        <DialogDescription>
          {isEdit
            ? "Changes apply to new orders — projects already priced keep their original figures."
            : "New services start active and appear immediately on /services and /intake."}
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {!isEdit ? (
            <Field
              label="Service code"
              required
              htmlFor="serviceCode"
              error={errors.serviceCode?.message}
              hint="Unique, e.g. FYP-FULL"
            >
              <Input id="serviceCode" autoComplete="off" className="font-mono uppercase" {...register("serviceCode")} />
            </Field>
          ) : null}
          <Field label="Name" required htmlFor="serviceName" error={errors.serviceName?.message}>
            <Input id="serviceName" {...register("serviceName")} />
          </Field>
          <Field label="Category" required htmlFor="category" error={errors.category?.message}>
            <Select id="category" {...register("category")}>
              {CATEGORY_ORDER.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c] ?? c}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Pricing model" htmlFor="pricingModel" error={errors.pricingModel?.message}>
            <Select id="pricingModel" {...register("pricingModel")}>
              {PRICING_MODELS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Base price (₦)"
            required
            htmlFor="basePrice"
            error={errors.basePrice?.message}
            hint={kind === "OWN" ? undefined : "Worked out from the rule below"}
          >
            <Input id="basePrice" type="number" inputMode="numeric" min={0} readOnly={kind !== "OWN"} className={kind !== "OWN" ? "opacity-60" : undefined} {...register("basePrice")} />
          </Field>
          <Field
            label="Estimated days"
            required={!registration}
            htmlFor="estimatedDays"
            error={errors.estimatedDays?.message}
            hint={registration ? "0 is fine: a registration's days start when the project is activated" : undefined}
          >
            <Input id="estimatedDays" type="number" inputMode="numeric" min={registration ? 0 : 1} max={180} {...register("estimatedDays")} />
          </Field>
          <Field
            label="Copies per order"
            htmlFor="maxQuantity"
            error={errors.maxQuantity?.message}
            hint="How many a client may order at once on the price list. 1 = one only. Each copy is its own project."
          >
            <Input id="maxQuantity" type="number" inputMode="numeric" min={1} max={10} {...register("maxQuantity")} />
          </Field>
          <Field
            label="Downpayment %"
            required
            htmlFor="downpaymentPercentage"
            error={errors.downpaymentPercentage?.message}
            hint="Overrides the general default for this service"
          >
            <Input
              id="downpaymentPercentage"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              {...register("downpaymentPercentage")}
            />
          </Field>
          {/* The flat express fee is retired (8 Dec 2026): express is set per day on Express charges. */}
        </div>

        <section className="space-y-3 rounded-xl bg-zone p-4">
          <fieldset>
            <legend className="text-sm font-medium text-foreground">Tabs on the Services page</legend>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Tick every tab it should appear in. The All tab always lists it.
            </p>
            <div className="mt-1 flex flex-wrap gap-x-6">
              {PLACEABLE_TABS.map((t) => (
                <label key={t.key} className="flex min-h-11 items-center gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={place.tabs.includes(t.key)}
                    onChange={(e) =>
                      setPlacement({
                        ...place,
                        tabs: e.target.checked ? [...place.tabs, t.key] : place.tabs.filter((k) => k !== t.key),
                      })
                    }
                  />
                  {t.label}
                </label>
              ))}
            </div>
          </fieldset>
          <Field
            label="Section"
            htmlFor="catalogueSection"
            hint={sectionFixed ? "The chapter calculator always has its own section" : "The heading it is listed under"}
          >
            <Select
              id="catalogueSection"
              value={place.section}
              disabled={sectionFixed}
              onChange={(e) => setPlacement({ ...place, section: e.target.value })}
            >
              {SERVICE_GROUPS.filter((g) => g.key !== "combos" || place.section === "combos").map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </Select>
          </Field>
        </section>

        <section className="space-y-3 rounded-xl bg-zone p-4">
          <Field label="How is this priced?" htmlFor="ruleKind">
            <Select id="ruleKind" value={kind} onChange={(e) => setKind(e.target.value as RuleChoice)}>
              {(["OWN", "BUNDLE", "SHARE", "SAME_AS"] as const).map((k) => (
                <option key={k} value={k}>{PRICING_TEXT.kinds[k]}</option>
              ))}
            </Select>
          </Field>

          {kind === "BUNDLE" ? (
            <div className="space-y-2">
              {parts.map((p, i) => {
                const src = services.find((x) => x.serviceCode === p.code);
                const options = (src?.variants ?? []).filter((v) => v.isActive);
                return (
                  <div key={i} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    <Select
                      aria-label={`Service ${i + 1}`}
                      value={p.code}
                      onChange={(e) => setParts((ps) => ps.map((x, j) => (j === i ? { code: e.target.value, variant: "" } : x)))}
                    >
                      <option value="">Choose a service</option>
                      {sources.map((x) => (
                        <option key={x.id} value={x.serviceCode}>{x.serviceCode} · {x.serviceName}</option>
                      ))}
                    </Select>
                    <Select
                      aria-label={`Option for service ${i + 1}`}
                      className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto"
                      value={p.variant}
                      disabled={options.length === 0}
                      onChange={(e) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, variant: e.target.value } : x)))}
                    >
                      <option value="">No option</option>
                      {options.map((v) => (
                        <option key={v.name} value={v.name}>{v.name} (+{formatNaira(v.priceAddon)})</option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-12 sm:row-start-auto"
                      aria-label="Remove this service"
                      disabled={parts.length <= 2}
                      onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))}
                    >
                      <LuTrash2 aria-hidden />
                    </Button>
                  </div>
                );
              })}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={parts.length >= 8}
                onClick={() => setParts((ps) => [...ps, { code: "", variant: "" }])}
              >
                <Plus className="size-4" aria-hidden />
                Add a service
              </Button>
              <Field
                label="Discount (₦)"
                htmlFor="ownDiscount"
                hint={`Blank = the shared combo discount (${formatNaira(pricing.comboDiscount)})`}
              >
                <Input
                  id="ownDiscount"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  placeholder={String(pricing.comboDiscount)}
                  value={ownDiscount}
                  onChange={(e) => setOwnDiscount(e.target.value)}
                />
              </Field>
            </div>
          ) : null}

          {kind === "SHARE" || kind === "SAME_AS" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Of which service" htmlFor="ruleOf">
                <Select id="ruleOf" value={of} onChange={(e) => setOf(e.target.value)}>
                  <option value="">Choose a service</option>
                  {sources.map((x) => (
                    <option key={x.id} value={x.serviceCode}>{x.serviceCode} · {x.serviceName}</option>
                  ))}
                </Select>
              </Field>
              {kind === "SHARE" ? (
                <Field label="Percentage" htmlFor="rulePercent" hint={PRICING_TEXT.rounding}>
                  <Input id="rulePercent" type="number" inputMode="decimal" min={1} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} />
                </Field>
              ) : null}
            </div>
          ) : null}

          {kind !== "OWN" ? (
            preview.problems.length ? (
              <p className="text-sm text-danger">{preview.problems.join(" ")}</p>
            ) : preview.worked ? (
              <p className="font-mono text-xs tabular-nums text-foreground">{preview.worked}</p>
            ) : null
          ) : null}
          {kind !== "OWN" ? (
            <p className="text-xs text-muted-foreground">
              Options with the same name as the source&apos;s (e.g. With Data Analysis) follow it too.
            </p>
          ) : null}
        </section>

        <Field
          label="Intake form"
          required
          htmlFor="intakeFormTemplateChoice"
          error={errors.intakeFormTemplate?.message}
          hint={
            registration
              ? "The client ticks the projects they will order, then fills the main project's own form. The topic is optional."
              : templateOther
                ? "A form HQ does not have finishes on WhatsApp"
                : undefined
          }
        >
          <Select
            id="intakeFormTemplateChoice"
            value={templateOther ? "__other" : knownTemplate(templateValue) ? templateValue : ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "__other") {
                setTemplateOther(true);
                setValue("intakeFormTemplate", "", { shouldValidate: false });
              } else {
                setTemplateOther(false);
                setValue("intakeFormTemplate", v, { shouldValidate: true, shouldDirty: true });
                if (isRegistrationTemplate(v) && !isEdit) {
                  // A registration is paid in one go and has no clock until it is activated.
                  setValue("estimatedDays", 0, { shouldValidate: true });
                  setValue("downpaymentPercentage", 100, { shouldValidate: true });
                }
              }
            }}
          >
            <option value="" disabled>
              Choose a form
            </option>
            {TEMPLATE_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
            <option value="__other">Other (finish on WhatsApp)</option>
          </Select>
        </Field>
        {templateOther ? (
          <Field label="Form name" htmlFor="intakeFormTemplate" error={errors.intakeFormTemplate?.message}>
            <Input id="intakeFormTemplate" autoComplete="off" {...register("intakeFormTemplate")} />
          </Field>
        ) : null}

        <Field label="Description" htmlFor="description" error={errors.description?.message}>
          <textarea
            id="description"
            rows={2}
            className="w-full rounded-lg border border-input-border bg-input p-3 text-sm text-foreground placeholder:text-subtle focus-visible:border-ring focus-visible:bg-card focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/20"
            {...register("description")}
          />
        </Field>
        <Field label="Deliverables" htmlFor="deliverables" error={errors.deliverables?.message}>
          <textarea
            id="deliverables"
            rows={2}
            className="w-full rounded-lg border border-input-border bg-input p-3 text-sm text-foreground placeholder:text-subtle focus-visible:border-ring focus-visible:bg-card focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/20"
            {...register("deliverables")}
          />
        </Field>

        <div className="flex flex-wrap gap-6">
          <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
            <input type="checkbox" className="size-4 shrink-0 accent-primary" {...register("requiresDownpayment")} />
            Requires downpayment
          </label>
          {isEdit ? (
            <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
              <input type="checkbox" className="size-4 shrink-0 accent-primary" {...register("isActive")} />
              Active (visible to clients)
            </label>
          ) : null}
        </div>

        {submitError ? (
          <p className="flex items-start gap-2 text-sm text-danger">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {submitError}
          </p>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {isEdit ? "Save changes" : "Add service"}
          </Button>
        </div>
      </form>
    </>
  );
}
