"use client";

import * as React from "react";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { LuDownload, LuLoaderCircle, LuRefreshCw, LuSend, LuSparkles } from "react-icons/lu";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { DownloadWithFormat } from "@/components/documents/DownloadWithFormat";
import { topicPageApproved } from "@/lib/documents/download-formats";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/confirm";
import { TOPIC_STAFF_TEXT } from "@/lib/topics/rules";
import type { TopicView } from "@/lib/services/topic-view";
import { cn, formatDate, formatNaira } from "@/lib/utils";

/** Every sentence on this card, for the founder to read in one place. */
export const TOPIC_CARD_TEXT = {
  heading: "Topic package",
  intro: "The student paid a deposit for three topics and the page their supervisor approves. Check what HQ drafted before it reaches them.",
  held: (until: string, days: number) => `Credit and price held until ${until} (${days} day${days === 1 ? "" : "s"} left).`,
  expired: "The hold has ended.",
  intends: (service: string, price: number) => `Plans to order ${service} at ${formatNaira(price)}.`,
  credit: (n: number) => `Deposit in: ${formatNaira(n)}.`,
  drafting: "HQ is drafting the topics. This usually takes under a minute.",
  topics: (round: number) => `Round ${round} topics`,
  works: (n: number) => (n > 0 ? `${n.toLocaleString("en-NG")} published works found` : "Literature count not available"),
  sendTopics: "Send these topics to the student",
  draftAgain: "Draft new topics",
  confirmDraft: {
    title: "Draft a new set of topics?",
    description: "This spends Claude credits (about ₦30). The topics not yet sent are replaced.",
    confirmLabel: "Draft them",
  },
  newRound: "Draft the next round",
  pageDrafting: "HQ is drafting the page: the aim, objectives, research questions and an independent check. Allow two or three minutes.",
  pageHeading: "The page for the supervisor",
  check: (r: number, s: number, a: number) => `Independent check: related ${r}, strong ${s}, achievable ${a}`,
  changeNote: "What the supervisor asked to change",
  title: "Topic",
  aim: "Aim",
  objectives: "Objectives (one per line, each starting \"To\")",
  questions: "Research questions (one per line, one per objective, or leave empty)",
  save: "Save changes",
  saved: "Saved.",
  download: "Download the page",
  sendPage: "Send the page to the student",
  redraftPage: "Draft the page again",
  confirmRedraftPage: {
    title: "Draft the page again?",
    description: "This spends Claude credits (about ₦70) and replaces the aim, objectives and questions, including your edits.",
    confirmLabel: "Draft it again",
  },
  startProject: "Start the project for them",
  confirmStart: {
    title: "Start the project now?",
    description: "The order becomes the project they planned, at the held price, with their deposit counted. Do this when they have paid or agreed to pay the rest of the downpayment.",
    confirmLabel: "Start it",
  },
  loadError: "The topic package could not be loaded.",
  // An ENT package (8 Dec 2026): business ideas, and a page for the lecturer.
  business: {
    intro: "The student paid a deposit for three business ideas for their ENT report, and the page their lecturer approves. Check what HQ drafted before it reaches them.",
    drafting: "HQ is drafting the business ideas. This usually takes under a minute.",
    round: (round: number) => `Round ${round} business ideas`,
    sendTopics: "Send these ideas to the student",
    draftAgain: "Draft new ideas",
    pageDrafting: "HQ is putting the chosen idea on the page for the lecturer.",
    pageHeading: "The page for the lecturer",
    name: "Business name",
    sells: "What it sells",
    customers: "Who the customers are, and where",
    place: "Where it will operate",
    why: "Why this business",
  },
};

type BusinessForm = { name: string; sells: string; customers: string; place: string; why: string };

export function TopicReviewCard({ endpoint }: { endpoint: string }) {
  const confirm = useConfirm();
  const [view, setView] = React.useState<TopicView | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [titles, setTitles] = React.useState<Record<string, string>>({});
  const [form, setForm] = React.useState<{ title: string; aim: string; objectives: string; questions: string } | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [biz, setBiz] = React.useState<BusinessForm | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as (TopicView & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error ?? TOPIC_CARD_TEXT.loadError);
      setView(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : TOPIC_CARD_TEXT.loadError);
    }
  }, [endpoint]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // While HQ drafts (topics or the page), look again every 10 seconds.
  const latestRound = view ? Math.max(0, ...view.options.map((o) => o.round)) : 0;
  const drafting =
    !!view &&
    ((view.stage === "TOPICS_DRAFTING" && !view.options.some((o) => o.round === latestRound && !o.released)) || view.stage === "TOPIC_CHOSEN");
  React.useEffect(() => {
    if (!drafting) return;
    const t = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(t);
  }, [drafting, load]);

  React.useEffect(() => {
    setBiz(view?.page?.business ? { ...view.page.business } : null);
  }, [view?.page]);

  React.useEffect(() => {
    if (view?.page) {
      setForm({
        title: view.page.title,
        aim: view.page.aim,
        objectives: view.page.objectives.join("\n"),
        questions: view.page.questions.join("\n"),
      });
    }
  }, [view?.page]);

  async function post(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as (TopicView & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error ?? "That did not work. Try again.");
      setView(data);
      if (key === "save") setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (!view) {
    return error ? <p className="text-sm text-danger">{error}</p> : <p className="text-sm text-muted-foreground">Loading…</p>;
  }

  const unreleased = view.options.filter((o) => o.round === latestRound && !o.released);
  const rounds = Array.from(new Set(view.options.map((o) => o.round))).sort((a, b) => b - a);
  const until = view.holdUntil ? new Date(view.holdUntil) : null;
  const daysLeft = until ? Math.max(0, Math.ceil((until.getTime() - Date.now()) / 86_400_000)) : 0;
  const open = view.stage !== "UPGRADED" && view.stage !== "LAPSED";
  const isBusiness = view.mode === "BUSINESS";
  const spin = (key: string) => (busy === key ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null);

  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-foreground">{TOPIC_CARD_TEXT.heading}</h2>
          <span className="rounded-full bg-zone px-2.5 py-0.5 text-xs font-medium text-foreground">{TOPIC_STAFF_TEXT.stage[view.stage]}</span>
        </div>
        <p className="text-sm text-muted-foreground">{isBusiness ? TOPIC_CARD_TEXT.business.intro : TOPIC_CARD_TEXT.intro}</p>
        <p className="text-sm text-foreground">
          {view.expired ? TOPIC_CARD_TEXT.expired : until ? TOPIC_CARD_TEXT.held(formatDate(until), daysLeft) : null}{" "}
          {view.lockedServiceName && view.lockedPrice ? TOPIC_CARD_TEXT.intends(view.lockedServiceName, view.lockedPrice) : null}{" "}
          {TOPIC_CARD_TEXT.credit(view.credit)}
        </p>
      </section>

      {drafting && view.stage === "TOPICS_DRAFTING" ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LuLoaderCircle className="size-4 animate-spin" aria-hidden />
          {isBusiness ? TOPIC_CARD_TEXT.business.drafting : TOPIC_CARD_TEXT.drafting}
        </p>
      ) : null}

      {rounds.map((round) => {
        const options = view.options.filter((o) => o.round === round);
        const editable = round === latestRound && options.some((o) => !o.released);
        return (
          <section key={round} className="space-y-3">
            <h3 className="meta-label">{isBusiness ? TOPIC_CARD_TEXT.business.round(round) : TOPIC_CARD_TEXT.topics(round)}</h3>
            <ol className="space-y-4">
              {options.map((o) => (
                <li key={o.id} className={cn("rounded-2xl p-4", o.chosen ? "bg-success/10" : "bg-zone")}>
                  {editable ? (
                    <Input
                      value={titles[o.id] ?? o.title}
                      onChange={(e) => setTitles((t) => ({ ...t, [o.id]: e.target.value }))}
                      aria-label={`Topic ${o.position}`}
                    />
                  ) : (
                    <p className="font-semibold text-foreground">{o.title}</p>
                  )}
                  <p className="mt-2 text-sm text-muted-foreground">{o.rationale}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{isBusiness ? o.literatureNote : TOPIC_CARD_TEXT.works(o.worksFound)}</p>
                </li>
              ))}
            </ol>
          </section>
        );
      })}

      {open ? (
        <div className="flex flex-wrap gap-2">
          {view.stage === "TOPICS_DRAFTING" && unreleased.length > 0 ? (
            <Button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void post(
                  {
                    action: "release_topics",
                    edits: unreleased.filter((o) => titles[o.id] && titles[o.id] !== o.title).map((o) => ({ optionId: o.id, title: titles[o.id] })),
                  },
                  "release",
                )
              }
            >
              {spin("release") ?? <LuSend className="size-4" aria-hidden />}
              {isBusiness ? TOPIC_CARD_TEXT.business.sendTopics : TOPIC_CARD_TEXT.sendTopics}
            </Button>
          ) : null}
          {view.stage === "TOPICS_DRAFTING" || view.stage === "REJECTED" ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null}
              onClick={async () => {
                if (await confirm(TOPIC_CARD_TEXT.confirmDraft)) await post({ action: "new_round" }, "round");
              }}
            >
              {spin("round") ?? <LuRefreshCw className="size-4" aria-hidden />}
              {view.stage === "REJECTED" ? TOPIC_CARD_TEXT.newRound : isBusiness ? TOPIC_CARD_TEXT.business.draftAgain : TOPIC_CARD_TEXT.draftAgain}
            </Button>
          ) : null}
        </div>
      ) : null}

      {view.stage === "TOPIC_CHOSEN" ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LuLoaderCircle className="size-4 animate-spin" aria-hidden />
            {isBusiness ? TOPIC_CARD_TEXT.business.pageDrafting : TOPIC_CARD_TEXT.pageDrafting}
          </p>
          {/* If the draft failed (an alert says so), start it again from here. */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={async () => {
              if (await confirm(TOPIC_CARD_TEXT.confirmRedraftPage)) await post({ action: "draft_page" }, "draft_page");
            }}
          >
            {spin("draft_page") ?? <LuSparkles className="size-4" aria-hidden />}
            {TOPIC_CARD_TEXT.redraftPage}
          </Button>
        </div>
      ) : null}

      {view.page && form ? (
        <section className="space-y-4">
          <h3 className="text-base font-semibold text-foreground">{biz ? TOPIC_CARD_TEXT.business.pageHeading : TOPIC_CARD_TEXT.pageHeading}</h3>
          {view.page.check ? (
            <p className="text-sm text-muted-foreground">
              {TOPIC_CARD_TEXT.check(view.page.check.related, view.page.check.strong, view.page.check.achievable)}. {view.page.check.summary}
            </p>
          ) : null}
          {view.page.changeNote ? (
            <div className="rounded-2xl bg-gold/10 p-4 text-sm">
              <p className="font-medium text-foreground">{TOPIC_CARD_TEXT.changeNote}</p>
              <p className="mt-1 text-foreground">{view.page.changeNote}</p>
            </div>
          ) : null}
          {biz ? (
            <>
              {(["name", "sells", "customers", "place", "why"] as const).map((key) => (
                <label key={key} className="block space-y-1.5 text-sm">
                  <span className="meta-label">{TOPIC_CARD_TEXT.business[key]}</span>
                  {key === "name" || key === "place" ? (
                    <Input value={biz[key]} onChange={(e) => setBiz({ ...biz, [key]: e.target.value })} disabled={!open} />
                  ) : (
                    <Textarea rows={3} value={biz[key]} onChange={(e) => setBiz({ ...biz, [key]: e.target.value })} disabled={!open} />
                  )}
                </label>
              ))}
            </>
          ) : (
            <>
          <label className="block space-y-1.5 text-sm">
            <span className="meta-label">{TOPIC_CARD_TEXT.title}</span>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} disabled={!open} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="meta-label">{TOPIC_CARD_TEXT.aim}</span>
            <Textarea rows={2} value={form.aim} onChange={(e) => setForm({ ...form, aim: e.target.value })} disabled={!open} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="meta-label">{TOPIC_CARD_TEXT.objectives}</span>
            <Textarea rows={6} value={form.objectives} onChange={(e) => setForm({ ...form, objectives: e.target.value })} disabled={!open} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="meta-label">{TOPIC_CARD_TEXT.questions}</span>
            <Textarea rows={6} value={form.questions} onChange={(e) => setForm({ ...form, questions: e.target.value })} disabled={!open} />
          </label>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {open ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  void post(
                    biz
                      ? { action: "save_business", ...biz }
                      : {
                      action: "save_page",
                      title: form.title,
                      aim: form.aim,
                      objectives: form.objectives.split("\n").map((s) => s.trim()).filter(Boolean),
                      questions: form.questions.split("\n").map((s) => s.trim()).filter(Boolean),
                    },
                    "save",
                  )
                }
              >
                {spin("save")}
                {TOPIC_CARD_TEXT.save}
              </Button>
            ) : null}
            <ViewLink href={`${endpoint}/page`} title="Topic page" className={buttonVariants({ variant: "outline" })} />
            {/* Sent to the client (approved by EduCraft): .docx or .pdf; a page still being checked stays in Word. */}
            {topicPageApproved(view.stage) ? (
              <DownloadWithFormat href={`${endpoint}/page`} fileName="topic-page.docx" title="Topic page" variant="button" label={TOPIC_CARD_TEXT.download} buttonClassName={cn(buttonVariants({ variant: "outline" }), "bg-transparent text-foreground hover:bg-elevated")} />
            ) : (
              <DownloadLink href={`${endpoint}/page`} className={buttonVariants({ variant: "outline" })}>
                <LuDownload className="size-4" aria-hidden />
                {TOPIC_CARD_TEXT.download}
              </DownloadLink>
            )}
            {view.stage === "PAGE_READY" || view.stage === "CHANGES_ASKED" ? (
              <Button type="button" disabled={busy !== null} onClick={() => void post({ action: "release_page" }, "release_page")}>
                {spin("release_page") ?? <LuSend className="size-4" aria-hidden />}
                {TOPIC_CARD_TEXT.sendPage}
              </Button>
            ) : null}
            {view.stage === "PAGE_READY" || view.stage === "CHANGES_ASKED" ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy !== null}
                onClick={async () => {
                  if (await confirm(TOPIC_CARD_TEXT.confirmRedraftPage)) await post({ action: "draft_page" }, "draft_page");
                }}
              >
                {spin("draft_page") ?? <LuSparkles className="size-4" aria-hidden />}
                {TOPIC_CARD_TEXT.redraftPage}
              </Button>
            ) : null}
          </div>
          {saved ? <p className="text-sm text-success">{TOPIC_CARD_TEXT.saved}</p> : null}
        </section>
      ) : null}

      {open && view.stage !== "TOPICS_DRAFTING" && !view.onRegistration ? (
        <div>
          <Button
            type="button"
            variant={view.stage === "APPROVED" ? "default" : "outline"}
            disabled={busy !== null}
            onClick={async () => {
              if (await confirm(TOPIC_CARD_TEXT.confirmStart)) await post({ action: "upgrade" }, "upgrade");
            }}
          >
            {spin("upgrade")}
            {TOPIC_CARD_TEXT.startProject}
          </Button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
