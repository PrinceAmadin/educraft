"use client";

import * as React from "react";
import { LuChevronDown, LuCircleAlert, LuCircleCheck, LuDownload, LuLoaderCircle, LuPresentation, LuRefreshCw, LuSparkles, LuTriangleAlert } from "react-icons/lu";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { Button, buttonVariants } from "@/components/ui/button";
import { SendDraft } from "@/components/projects/handoff/SendDraft";
import { stopsSending, type HandInState } from "@/lib/operations/hand-in";
import { useConfirm } from "@/components/ui/confirm";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/utils";
import { allThemes, customThemeKey, deckTheme, isCustomThemeKey, type ThemeKey, type ThemeTone } from "@/lib/presentation/themes";
import type { DeckView, PresentationState, StoredDeckChecks } from "@/lib/presentation/deck-run";
import { MAX_PLAN_ATTEMPTS } from "@/lib/presentation/slide-types";
import { ProgressBar } from "@/components/generation/ProgressBar";

/** Every sentence on this card, for the founder to read in one place. */
export const PRESENTATION_CARD_TEXT = {
  heading: "Defence slides",
  intro:
    "HQ builds the slides from the report itself: pick the chapters the defence covers and a theme, and one Claude run plans the slides and the speaker notes. Every number is checked against the report and every figure is one of its own pictures. Download it, correct it in PowerPoint, and upload the corrected deck under Documents.",
  specialistIntro:
    "The slides are part of your report. Pick the chapters the defence covers and a theme, and HQ plans the slides and the speaker notes from your chapters. Download the deck, correct it in PowerPoint against the report, and upload your version under Documents.",
  specialistNone: "This report has no defence slides yet. When the client adds them they appear here, and they are yours to build.",
  notIncluded: "This order does not include slides yet. Add a presentation to it (a paid slides order, or free from the CEO) and the deck can be built here.",
  waitingPayment: "Defence slides were added to this report and are waiting for the client's payment. They come to the report's specialist the moment it is paid.",
  nothingWritten: "No chapter is written yet. Decks are built from written chapters.",
  newDeck: "New deck",
  from: "From",
  to: "To",
  chapter: (n: number) => `Chapter ${n}`,
  wholeDocument: "The whole report",
  theme: "Theme",
  recommended: "HQ's pick",
  clientColour: "Client's colour",
  ownColour: "Another colour",
  clientColourHint: "The deck is built in this colour, lightened or deepened just enough to read on the slide.",
  dark: "Dark",
  white: "White",
  build: (label: string) => `Build deck on ${label}`,
  confirmBuild: (label: string) => ({
    title: `Build the deck on ${label}?`,
    description: "This spends Claude credits, about ₦100 to ₦300 depending on how long the chapters are. It takes a minute or two and runs on the server, so you can leave the page.",
    confirmLabel: "Build it",
  }),
  confirmRebuild: (n: number) => ({
    title: `Plan deck ${n} again?`,
    description: "The slides planned now are replaced and the credits are spent again. To change only the colours, use the theme below instead: that costs nothing.",
    confirmLabel: "Plan it again",
  }),
  planning: "Reading the chapters and planning the slides",
  stopped: "The run went quiet. It carries on by itself when this tab is open.",
  failed: "The plan stopped.",
  download: "Download .pptx",
  checkAgain: "Check again",
  applyTheme: "Use this theme",
  themeNote: "Changing the theme rebuilds the deck in the new colours with no Claude call.",
  rebuild: "Plan again",
  slides: (n: number) => `${n} slides`,
  outline: "The slides",
  checks: (failed: number, warned: number) => (failed ? `${failed} check(s) to fix before release, ${warned} to look at` : warned ? `All checks pass; ${warned} to look at` : "Every check passes"),
  paidBy: (free: boolean) => (free ? "Free slides" : "Paid slides"),
  included: "Included in the order",
  cost: (naira: number) => `Claude cost so far: ₦${naira.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`,
  loadError: "The slides could not be loaded.",
  progressLabel: "Deck progress",
  attempt: (n: number, of: number) => `Planning again, attempt ${n} of ${of}. The last plan had a fault HQ could not fix by itself.`,
  elapsed: (spent: string, usual: string) => `${spent} so far · usually about ${usual}`,
  overdue: (spent: string) => `${spent} so far · taking longer than usual`,
  builtIn: (t: string) => `Built in ${t}`,
  stoppedAfter: (t: string) => `Stopped after ${t}`,
  addHeading: "Add slides to this report",
  addIntro: (code: string, price: number | null) =>
    price === null ? `Slides for this report are sold as ${code}.` : `A linked ${code} order for ₦${price.toLocaleString("en-NG")}: the client gets a pay link on their dashboard, and the deck can be built here once it is paid.`,
  addPaid: "Add a paid slides order",
  confirmAdd: (code: string, price: number | null) => ({
    title: "Add a paid slides order?",
    description: `A new ${code} order${price === null ? "" : ` for ₦${price.toLocaleString("en-NG")}`} is created for this client and they are told to pay for it on their dashboard.`,
    confirmLabel: "Add it",
  }),
  giveFree: "Give slides free",
  requestFree: "Ask the CEO to make it free",
  reasonLabel: "Why free?",
  reasonHint: "A loyal client, a referral, a correction on our side: it is kept in the audit log.",
  sendFree: "Give free",
  sendRequest: "Send request",
  cancel: "Cancel",
  added: (code: string, free: boolean) => (free ? `Free slides order ${code} added.` : `Slides order ${code} added. The client has been told to pay for it.`),
  requested: "Sent to the CEO.",
} as const;

const THEMES = allThemes();
const ACTIVE = new Set(["PENDING", "PLANNING"]);

function chapterLabel(from: number, to: number, whole: boolean): string {
  if (whole) return PRESENTATION_CARD_TEXT.wholeDocument.toLowerCase();
  return from === to ? `Chapter ${from}` : `Chapters ${from} to ${to}`;
}

/** Runs of consecutive written chapters: a range must sit inside one. */
function runsOf(written: number[]): number[][] {
  const runs: number[][] = [];
  for (const n of [...written].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === n - 1) last.push(n);
    else runs.push([n]);
  }
  return runs;
}

/** The client's own colour: their pick from the order form, or any colour the specialist chooses. */
function CustomColourPicker({ value, tone, onChange, recommended }: { value: ThemeKey; tone: ThemeTone; onChange: (k: ThemeKey, t: ThemeTone) => void; recommended: ThemeKey }) {
  const selected = isCustomThemeKey(value);
  const hex = selected ? value.slice(7) : isCustomThemeKey(recommended) ? recommended.slice(7) : "0D9488";
  const shown = deckTheme(`custom:${hex}`, tone);
  const fromClient = isCustomThemeKey(recommended) && recommended === `custom:${hex}`;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          onClick={() => onChange(`custom:${hex}`, tone)}
          className={`flex min-h-[48px] items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors ${selected ? "bg-primary/10 text-foreground ring-2 ring-primary" : "bg-zone text-muted-foreground hover:text-foreground"}`}
        >
          <span className="relative inline-flex h-7 w-7 shrink-0 overflow-hidden rounded-full" aria-hidden style={{ background: `#${shown.tokens.base}`, boxShadow: `inset 0 0 0 1px #${shown.tokens.line}` }}>
            <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full" style={{ background: `#${shown.tokens.accent}` }} />
          </span>
          <span className="min-w-0">
            <span className="block font-medium text-foreground">{fromClient ? PRESENTATION_CARD_TEXT.clientColour : PRESENTATION_CARD_TEXT.ownColour}</span>
            <span className="block font-mono text-xs text-muted-foreground">#{hex}</span>
            {fromClient && recommended === value ? <span className="block text-xs text-primary">{PRESENTATION_CARD_TEXT.recommended}</span> : null}
          </span>
        </button>
        <label className="flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl bg-zone px-3 text-sm text-muted-foreground hover:text-foreground">
          <input
            type="color"
            value={`#${hex.toLowerCase()}`}
            onChange={(e) => {
              const key = customThemeKey(e.target.value);
              if (key) onChange(key, tone);
            }}
            className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
            aria-label={PRESENTATION_CARD_TEXT.ownColour}
          />
          {PRESENTATION_CARD_TEXT.ownColour}
        </label>
      </div>
      {selected ? <p className="text-xs text-muted-foreground">{PRESENTATION_CARD_TEXT.clientColourHint}</p> : null}
    </div>
  );
}

function ThemePicker({ value, tone, onChange, recommended }: { value: ThemeKey; tone: ThemeTone; onChange: (k: ThemeKey, t: ThemeTone) => void; recommended: ThemeKey }) {
  const dark = THEMES.filter((t) => t.tone === "dark");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={PRESENTATION_CARD_TEXT.theme}>
        {dark.map((t) => {
          const shown = deckTheme(t.key, tone);
          const selected = t.key === value;
          return (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(t.key, tone)}
              className={`flex min-h-[48px] items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors ${selected ? "bg-primary/10 text-foreground ring-2 ring-primary" : "bg-zone text-muted-foreground hover:text-foreground"}`}
            >
              <span className="relative inline-flex h-7 w-7 shrink-0 overflow-hidden rounded-full" aria-hidden style={{ background: `#${shown.tokens.base}`, boxShadow: `inset 0 0 0 1px #${shown.tokens.line}` }}>
                <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full" style={{ background: `#${shown.tokens.accent}` }} />
              </span>
              <span className="min-w-0">
                <span className="block font-medium text-foreground">{shown.name}</span>
                {t.key === recommended ? <span className="block text-xs text-primary">{PRESENTATION_CARD_TEXT.recommended}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      <CustomColourPicker value={value} tone={tone} recommended={recommended} onChange={onChange} />
      <div className="inline-flex rounded-xl bg-zone p-1" role="radiogroup" aria-label="Background">
        {(["dark", "white"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={tone === t}
            onClick={() => onChange(value, t)}
            className={`min-h-[40px] rounded-lg px-4 text-sm font-medium ${tone === t ? "bg-card text-foreground shadow-soft" : "text-muted-foreground"}`}
          >
            {t === "dark" ? PRESENTATION_CARD_TEXT.dark : PRESENTATION_CARD_TEXT.white}
          </button>
        ))}
      </div>
    </div>
  );
}

function RangePicker({ written, from, to, onChange }: { written: number[]; from: number; to: number; onChange: (f: number, t: number) => void }) {
  const run = runsOf(written).find((r) => r.includes(from)) ?? [from];
  const select = "min-h-[48px] w-full rounded-xl border border-input-border bg-input px-3 text-base text-foreground sm:w-44";
  return (
    <div className="flex flex-wrap gap-3">
      <label className="space-y-1.5">
        <span className="block text-sm font-medium text-foreground">{PRESENTATION_CARD_TEXT.from}</span>
        <select
          className={select}
          value={from}
          onChange={(e) => {
            const f = Number(e.target.value);
            const r = runsOf(written).find((x) => x.includes(f)) ?? [f];
            // Keep the end chapter when it still fits the new start; otherwise end where the start is.
            onChange(f, r.includes(to) && to >= f ? to : f);
          }}
        >
          {written.map((n) => (
            <option key={n} value={n}>
              {PRESENTATION_CARD_TEXT.chapter(n)}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1.5">
        <span className="block text-sm font-medium text-foreground">{PRESENTATION_CARD_TEXT.to}</span>
        <select className={select} value={to} onChange={(e) => onChange(from, Number(e.target.value))}>
          {run.filter((n) => n >= from).map((n) => (
            <option key={n} value={n}>
              {PRESENTATION_CARD_TEXT.chapter(n)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function CheckList({ checks }: { checks: StoredDeckChecks }) {
  const failed = checks.items.filter((c) => c.status === "FAIL").length;
  const warned = checks.items.filter((c) => c.status === "WARN").length;
  return (
    <div className="rounded-xl bg-zone p-4">
      <p className="text-sm font-medium text-foreground">{PRESENTATION_CARD_TEXT.checks(failed, warned)}</p>
      <ul className="mt-1 divide-y divide-border/60">
        {checks.items.map((c) => (
          <li key={c.id} className="py-2">
            <details open={c.status === "FAIL"}>
              <summary className="flex cursor-pointer list-none items-start gap-2">
                {c.status === "PASS" ? <LuCircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /> : c.status === "WARN" ? <LuTriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden /> : <LuCircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="text-sm font-medium text-foreground">{c.title}</span>
                  <span className="block text-sm text-muted-foreground">{c.summary}</span>
                </span>
                {c.details.length ? <LuChevronDown className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
              </summary>
              {c.details.length ? (
                <ul className="mt-2 space-y-1 pl-6 text-sm text-muted-foreground">
                  {c.details.map((d, i) => (
                    <li key={i} className="break-words">
                      {d}
                    </li>
                  ))}
                </ul>
              ) : null}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DeckBlock({ deck, endpoint, projectCode, handIn, standalone, state, specialist, onChange }: { projectCode: string; handIn: HandInState | undefined; standalone: boolean; deck: DeckView; endpoint: string; state: PresentationState; specialist: boolean; onChange: () => void }) {
  const confirm = useConfirm();
  const [themeKey, setThemeKey] = React.useState(deck.themeKey as ThemeKey);
  const [tone, setTone] = React.useState(deck.themeTone as ThemeTone);
  const [range, setRange] = React.useState({ from: deck.from, to: deck.to });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const running = ACTIVE.has(deck.status);
  const theme = deckTheme(deck.themeKey as ThemeKey, deck.themeTone as ThemeTone);
  const whole = !state.report.chapterReport;

  async function post(body: Record<string, unknown>, label: string) {
    setBusy(label);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? `Something went wrong (HTTP ${res.status}).`);
      onChange();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-4 py-6 first:pt-0" aria-labelledby={`deck-${deck.deckNumber}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="meta-label">
            Deck {deck.deckNumber} · {deck.order ? PRESENTATION_CARD_TEXT.paidBy(deck.order.proBono) : PRESENTATION_CARD_TEXT.included}
          </p>
          <h3 id={`deck-${deck.deckNumber}`} className="text-base font-semibold text-foreground">
            {whole ? PRESENTATION_CARD_TEXT.wholeDocument : deck.rangeLabel.charAt(0).toUpperCase() + deck.rangeLabel.slice(1)} · {theme.name}
          </h3>
        </div>
        {deck.status === "COMPLETED" ? (
          <div className="flex flex-wrap gap-2">
            <DownloadLink href={`${endpoint}/${deck.deckNumber}/pptx`} className={buttonVariants({ size: "sm" })}>
              <LuDownload className="h-4 w-4" aria-hidden />
              {PRESENTATION_CARD_TEXT.download}
            </DownloadLink>
            <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => post({ action: "recheck", deckNumber: deck.deckNumber }, "recheck")}>
              {busy === "recheck" ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuRefreshCw className="h-4 w-4" aria-hidden />}
              {PRESENTATION_CARD_TEXT.checkAgain}
            </Button>
          </div>
        ) : null}
      </div>

      {running ? <DeckProgress deck={deck} estimateSeconds={state.estimateSeconds} /> : null}
      {deck.status === "COMPLETED" && deck.completedAt ? (
        <p className="text-xs text-muted-foreground">{PRESENTATION_CARD_TEXT.builtIn(duration(Date.parse(deck.completedAt) - Date.parse(deck.startedAt)))}</p>
      ) : null}
      {deck.status === "FAILED" ? (
        <p className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {PRESENTATION_CARD_TEXT.failed} {deck.lastError}
            <span className="mt-1 block text-xs text-muted-foreground">{PRESENTATION_CARD_TEXT.stoppedAfter(duration(Date.parse(deck.completedAt ?? deck.startedAt) - Date.parse(deck.startedAt)))}</span>
          </span>
        </p>
      ) : null}

      {deck.slideTitles.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-foreground">
            {PRESENTATION_CARD_TEXT.outline} ({PRESENTATION_CARD_TEXT.slides(deck.checks?.slides ?? deck.slideTitles.length + 2)})
          </summary>
          <ol className="mt-2 list-decimal space-y-1 pl-6 text-muted-foreground">
            {deck.slideTitles.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ol>
        </details>
      ) : null}

      {deck.status === "COMPLETED" && deck.checks ? (
        <SendDraft
          side={specialist ? "worker" : "admin"}
          projectCode={projectCode}
          draft={{ kind: "deck", number: deck.deckNumber }}
          handIn={handIn}
          failed={deck.checks.items.filter(stopsSending).length}
          toQa={standalone}
          against="the report"
          onSent={onChange}
        />
      ) : null}

      {deck.checks ? <CheckList checks={deck.checks} /> : null}

      {deck.status === "COMPLETED" ? (
        <div className="space-y-3">
          <p className="text-sm font-medium text-foreground">{PRESENTATION_CARD_TEXT.theme}</p>
          <ThemePicker value={themeKey} tone={tone} recommended={state.recommended.key} onChange={(k, t) => { setThemeKey(k); setTone(t); }} />
          <p className="text-xs text-muted-foreground">{PRESENTATION_CARD_TEXT.themeNote}</p>
          {themeKey !== deck.themeKey || tone !== deck.themeTone ? (
            <Button variant="outline" disabled={Boolean(busy)} className="min-h-[48px]" onClick={() => post({ action: "theme", deckNumber: deck.deckNumber, themeKey, themeTone: tone }, "theme")}>
              {busy === "theme" ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {PRESENTATION_CARD_TEXT.applyTheme}
            </Button>
          ) : null}
        </div>
      ) : null}

      {!running ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-foreground">{PRESENTATION_CARD_TEXT.rebuild}</summary>
          <div className="mt-3 space-y-3">
            {!whole ? <RangePicker written={state.report.written} from={range.from} to={range.to} onChange={(f, t) => setRange({ from: f, to: t })} /> : null}
            <Button
              variant="outline"
              className="min-h-[48px]"
              disabled={Boolean(busy)}
              onClick={async () => {
                if (await confirm(PRESENTATION_CARD_TEXT.confirmRebuild(deck.deckNumber))) await post({ action: "rebuild", deckNumber: deck.deckNumber, from: range.from, to: range.to, themeKey, themeTone: tone }, "rebuild");
              }}
            >
              {busy === "rebuild" ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuSparkles className="h-4 w-4" aria-hidden />}
              {PRESENTATION_CARD_TEXT.rebuild}
            </Button>
          </div>
        </details>
      ) : null}

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!specialist && deck.costNaira > 0 ? <p className="text-xs text-muted-foreground">{PRESENTATION_CARD_TEXT.cost(deck.costNaira)}</p> : null}
      {deck.completedAt ? <p className="text-xs text-muted-foreground">Planned {formatDateTime(deck.completedAt)}</p> : null}
    </section>
  );
}

function NewDeck({ state, endpoint, onChange }: { state: PresentationState; endpoint: string; onChange: () => void }) {
  const confirm = useConfirm();
  const written = state.report.written;
  const firstRun = runsOf(written)[0] ?? [];
  const [range, setRange] = React.useState({ from: firstRun[0] ?? 1, to: firstRun[firstRun.length - 1] ?? 1 });
  const [themeKey, setThemeKey] = React.useState<ThemeKey>(state.recommended.key);
  const [tone, setTone] = React.useState<ThemeTone>(state.recommended.tone);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const whole = !state.report.chapterReport;
  const label = chapterLabel(range.from, range.to, whole);

  if (!written.length) return <p className="text-sm text-muted-foreground">{PRESENTATION_CARD_TEXT.nothingWritten}</p>;

  async function build() {
    if (!(await confirm(PRESENTATION_CARD_TEXT.confirmBuild(label)))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "start", from: range.from, to: range.to, themeKey, themeTone: tone }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? `Something went wrong (HTTP ${res.status}).`);
      onChange();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl bg-card p-5 shadow-soft" aria-labelledby="new-deck">
      <h3 id="new-deck" className="text-base font-semibold text-foreground">
        {PRESENTATION_CARD_TEXT.newDeck}
      </h3>
      {!whole ? <RangePicker written={written} from={range.from} to={range.to} onChange={(f, t) => setRange({ from: f, to: t })} /> : null}
      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">{PRESENTATION_CARD_TEXT.theme}</p>
        <ThemePicker value={themeKey} tone={tone} recommended={state.recommended.key} onChange={(k, t) => { setThemeKey(k); setTone(t); }} />
      </div>
      <Button className="min-h-[48px]" disabled={busy} onClick={build}>
        {busy ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuSparkles className="h-4 w-4" aria-hidden />}
        {PRESENTATION_CARD_TEXT.build(label)}
      </Button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  );
}

interface CardExtras {
  handIn?: Record<number, HandInState>;
  offer?: { serviceCode: string; price: number | null; unavailable: string | null; waiting: string | null } | null;
  can?: { addOrder: boolean; giveFree: boolean; requestFree: boolean };
}

/** Add a linked slides order to a report: paid, free (CEO) or a request to the CEO (COO). */
function AddSlides({ endpoint, offer, can, onChange }: { endpoint: string; offer: NonNullable<CardExtras["offer"]>; can: NonNullable<CardExtras["can"]>; onChange: () => void }) {
  const confirm = useConfirm();
  const [mode, setMode] = React.useState<"free" | "request" | null>(null);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNote({ ok: false, text: json.error ?? `Something went wrong (HTTP ${res.status}).` });
        return;
      }
      setNote({ ok: true, text: json.order ? PRESENTATION_CARD_TEXT.added(json.order.projectId, json.order.free) : PRESENTATION_CARD_TEXT.requested });
      setMode(null);
      setReason("");
      onChange();
    } finally {
      setBusy(false);
    }
  }

  const blocked = Boolean(offer.unavailable || offer.waiting);
  return (
    <section className="space-y-3 rounded-2xl bg-zone p-4">
      <h3 className="font-semibold text-foreground">{PRESENTATION_CARD_TEXT.addHeading}</h3>
      <p className="text-sm text-muted-foreground">{PRESENTATION_CARD_TEXT.addIntro(offer.serviceCode, offer.price)}</p>
      {offer.unavailable ? <p className="text-sm text-gold">{offer.unavailable}</p> : null}
      <div className="flex flex-wrap gap-2">
        {can.addOrder ? (
          <Button
            className="min-h-[48px]"
            disabled={busy || blocked}
            onClick={async () => {
              if (await confirm(PRESENTATION_CARD_TEXT.confirmAdd(offer.serviceCode, offer.price))) await send({ action: "add_order" });
            }}
          >
            {PRESENTATION_CARD_TEXT.addPaid}
          </Button>
        ) : null}
        {can.giveFree ? (
          <Button variant="outline" className="min-h-[48px]" disabled={busy || Boolean(offer.unavailable)} onClick={() => setMode(mode === "free" ? null : "free")}>
            {PRESENTATION_CARD_TEXT.giveFree}
          </Button>
        ) : null}
        {can.requestFree ? (
          <Button variant="outline" className="min-h-[48px]" disabled={busy} onClick={() => setMode(mode === "request" ? null : "request")}>
            {PRESENTATION_CARD_TEXT.requestFree}
          </Button>
        ) : null}
      </div>
      {mode ? (
        <div className="space-y-2">
          <label className="meta-label block" htmlFor="slides-free-reason">
            {PRESENTATION_CARD_TEXT.reasonLabel}
          </label>
          <Textarea id="slides-free-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder={PRESENTATION_CARD_TEXT.reasonHint} />
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-[48px]" disabled={busy || reason.trim().length < 3} onClick={() => void send({ action: mode === "free" ? "give_free" : "request_free", reason })}>
              {busy ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {mode === "free" ? PRESENTATION_CARD_TEXT.sendFree : PRESENTATION_CARD_TEXT.sendRequest}
            </Button>
            <Button variant="ghost" className="min-h-[48px]" disabled={busy} onClick={() => setMode(null)}>
              {PRESENTATION_CARD_TEXT.cancel}
            </Button>
          </div>
        </div>
      ) : null}
      {note ? <p className={`text-sm ${note.ok ? "text-success" : "text-danger"}`}>{note.text}</p> : null}
    </section>
  );
}


/** "1 min 23 s", "45 s", "1 h 4 min". */
function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/**
 * A deck being planned: a bar that fills against how long decks usually take
 * (held at 95% until it is done), the time so far, and which attempt this is
 * when a plan was sent back. The clock ticks every second between polls.
 */
function DeckProgress({ deck, estimateSeconds }: { deck: DeckView; estimateSeconds: number }) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const spentMs = now - Date.parse(deck.startedAt);
  const usualMs = Math.max(30, estimateSeconds) * 1000;
  // Waiting to start reads 0 to 5%; planning moves against the usual time, held under 95% until the
  // deck is really built (a plan sent back runs a little longer, never backwards).
  const pct = Math.round(deck.status === "PENDING" ? Math.min(5, spentMs / 2000) : Math.min(95, 5 + (spentMs / usualMs) * 90));
  return (
    <div className="space-y-2" role="status">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LuLoaderCircle className="h-4 w-4 animate-spin text-primary" aria-hidden />
        {deck.stopped ? PRESENTATION_CARD_TEXT.stopped : PRESENTATION_CARD_TEXT.planning}
      </p>
      <div className="flex max-w-xl items-center gap-3">
        <ProgressBar value={pct} label={PRESENTATION_CARD_TEXT.progressLabel} tone={deck.refusals ? "gold" : "primary"} className="flex-1" />
        <span className="w-11 shrink-0 text-right font-mono text-sm font-medium tabular-nums text-foreground">{pct}%</span>
      </div>
      <p className="font-mono text-xs text-muted-foreground">
        {spentMs > usualMs * 1.5 ? PRESENTATION_CARD_TEXT.overdue(duration(spentMs)) : PRESENTATION_CARD_TEXT.elapsed(duration(spentMs), duration(usualMs))}
      </p>
      {deck.refusals > 0 ? <p className="text-xs text-gold">{PRESENTATION_CARD_TEXT.attempt(Math.min(deck.refusals + 1, MAX_PLAN_ATTEMPTS), MAX_PLAN_ATTEMPTS)}</p> : null}
    </div>
  );
}

/** The Presentation tab of a report: build, follow, check, re-theme and download its defence decks. */
export function PresentationCard({ endpoint, projectCode, specialist = false }: { endpoint: string; projectCode: string; specialist?: boolean }) {
  const [state, setState] = React.useState<(PresentationState & CardExtras) | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? PRESENTATION_CARD_TEXT.loadError);
        return;
      }
      setError(null);
      setState(json as PresentationState & CardExtras);
    } catch {
      setError(PRESENTATION_CARD_TEXT.loadError);
    }
  }, [endpoint]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const anyRunning = state?.decks.some((d) => ACTIVE.has(d.status)) ?? false;
  React.useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [anyRunning, load]);

  const unpaid = state?.allowance?.orders.filter((o) => !o.paid) ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <LuPresentation className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-foreground">{PRESENTATION_CARD_TEXT.heading}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{specialist ? PRESENTATION_CARD_TEXT.specialistIntro : PRESENTATION_CARD_TEXT.intro}</p>
        </div>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!state && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          Loading
        </p>
      ) : null}
      {state ? (
        <>
          {unpaid.map((o) => (
            <p key={o.id} className="rounded-xl bg-gold/10 p-3 text-sm text-foreground">
              {PRESENTATION_CARD_TEXT.waitingPayment}
            </p>
          ))}
          {state.canStartNew ? (
            <NewDeck state={state} endpoint={endpoint} onChange={() => void load()} />
          ) : !state.decks.length && !unpaid.length ? (
            <p className="text-sm text-muted-foreground">{specialist ? PRESENTATION_CARD_TEXT.specialistNone : PRESENTATION_CARD_TEXT.notIncluded}</p>
          ) : null}
          {!specialist && state.offer && state.can && (state.can.addOrder || state.can.giveFree || state.can.requestFree) ? <AddSlides endpoint={endpoint} offer={state.offer} can={state.can} onChange={() => void load()} /> : null}
        </>
      ) : null}
      {state?.decks.length ? (
        <div className="divide-y divide-border/60">
          {state.decks.map((d) => (
            <DeckBlock key={`${d.deckNumber}-${d.status}-${d.completedAt ?? ""}-${d.themeKey}-${d.themeTone}`} deck={d} endpoint={endpoint} projectCode={projectCode} handIn={state.handIn?.[d.deckNumber]} standalone={state.allowance.standalone !== null} state={state} specialist={specialist} onChange={() => void load()} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
