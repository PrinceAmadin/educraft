"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  LuCircleCheck,
  LuMessageCircleQuestion,
  LuFileText,
  LuImage,
  LuLoaderCircle,
  LuMic,
  LuNotebookPen,
  LuPaperclip,
  LuSend,
  LuUpload,
  LuX,
} from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { VoiceRecorder, type RecordedNote } from "@/components/corrections/VoiceRecorder";
import { CORRECTION_TEXT, MAX_NOTE_CHARS, clock, inputKindForFile, type CorrectionInputKind } from "@/lib/corrections/rules";
import { AUDIO_EXTENSIONS } from "@/lib/files/policy";
import { uploadPrivateFile } from "@/lib/files/upload-client";
import type { ClientCorrectionsView, ClientQuestionView, CorrectionInputView, CorrectionSubmissionView } from "@/lib/services/corrections/intake";
import { formatDate } from "@/lib/utils";

const AUDIO_ACCEPT = AUDIO_EXTENSIONS.map((e) => `.${e}`).join(",") + ",audio/*";
const FILE_ACCEPT = ".docx,.pdf,.png,.jpg,.jpeg,.webp,image/*";

/**
 * The client's supervisor corrections (Correction Arm, Phase 1), on the
 * Supervisor tab: record or upload voice notes, add the marked Word file,
 * photos or a scan, type a note, pick which chapter each is about, then Send.
 * Everything added is kept on the server, so a reload never loses it.
 */
export function ClientCorrectionsCard({ projectCode, initial, preview = false }: { projectCode: string; initial: ClientCorrectionsView; preview?: boolean }) {
  const [view, setView] = React.useState(initial);
  const [chapter, setChapter] = React.useState<string>("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [justSent, setJustSent] = React.useState(false);
  const base = `/api/client/projects/${encodeURIComponent(projectCode)}`;
  const chapterHint = chapter === "" ? null : Number(chapter);
  const draftItems = view.draft?.inputs ?? [];

  async function call(body: Record<string, unknown>): Promise<{ corrections: ClientCorrectionsView; draftId: string | null }> {
    const res = await fetch(`${base}/corrections`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { corrections?: ClientCorrectionsView; draftId?: string | null; error?: string } | null;
    if (!res.ok || !data?.corrections) throw new Error(data?.error ?? "Something went wrong. Try again.");
    setView(data.corrections);
    return { corrections: data.corrections, draftId: data.draftId ?? null };
  }

  async function draftId(): Promise<string> {
    if (view.draft) return view.draft.id;
    const { draftId: id } = await call({ action: "start" });
    if (!id) throw new Error("Something went wrong. Try again.");
    return id;
  }

  async function addFile(file: File, extra: { durationSec: number | null; recorded: boolean }) {
    if (!inputKindForFile(file.name)) throw new Error(CORRECTION_TEXT.wrongFile);
    const submissionId = await draftId();
    setProgress(0);
    try {
      const ref = await uploadPrivateFile(file, { endpoint: `${base}/upload`, purpose: "correction", targetId: submissionId, onProgress: setProgress });
      await call({
        action: "add_file",
        submissionId,
        file: { pathname: ref.pathname, ticket: ref.ticket, fileName: ref.fileName },
        chapterHint,
        durationSec: extra.durationSec,
        recorded: extra.recorded,
      });
    } finally {
      setProgress(null);
    }
  }

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setJustSent(false);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function keepRecording(rec: RecordedNote) {
    setError(null);
    setJustSent(false);
    await addFile(rec.file, { durationSec: rec.durationSec, recorded: true });
  }

  async function pickFiles(files: FileList | null, voice: boolean) {
    if (!files?.length) return;
    const list = Array.from(files);
    await run(voice ? "voice" : "files", async () => {
      for (const file of list) {
        const duration = voice ? await audioDuration(file) : null;
        await addFile(file, { durationSec: duration, recorded: false });
      }
    });
  }

  const questions = view.questions.length ? (
    <QuestionList
      questions={view.questions}
      disabled={preview}
      onAnswer={(itemId, answer) => call({ action: "answer", itemId, answer }).then(() => undefined)}
    />
  ) : null;

  if (!view.window.open && !view.draft && view.sent.length === 0 && !questions) {
    return (
      <section className="rounded-2xl bg-zone p-5 text-sm" aria-labelledby="corrections-heading">
        <h2 id="corrections-heading" className="font-semibold text-foreground">{CORRECTION_TEXT.title}</h2>
        <p className="mt-1 text-muted-foreground">{CORRECTION_TEXT.closed[view.window.reason]}</p>
      </section>
    );
  }

  // The founder's client preview shows the same form, switched off.
  const canEdit = view.window.open;

  return (
    <section className="space-y-6" aria-labelledby="corrections-heading">
      <div className="space-y-1.5">
        <h2 id="corrections-heading" className="text-base font-semibold text-foreground">{CORRECTION_TEXT.title}</h2>
        <p className="text-sm text-muted-foreground">{CORRECTION_TEXT.intro}</p>
        {view.window.open && view.window.afterDelivery && view.window.roundNumber ? (
          <p className="text-sm text-gold">{CORRECTION_TEXT.afterDelivery(view.window.roundNumber)}</p>
        ) : null}
        {!view.window.open ? <p className="text-sm text-muted-foreground">{CORRECTION_TEXT.closed[view.window.reason]}</p> : null}
      </div>

      {questions}

      <AnimatePresence>
        {justSent ? (
          <motion.p
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="flex items-start gap-2 rounded-2xl bg-success/10 p-4 text-sm text-foreground"
          >
            <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            <span>
              <span className="font-semibold">{CORRECTION_TEXT.sentTitle}</span> {CORRECTION_TEXT.sentBody}
            </span>
          </motion.p>
        ) : null}
      </AnimatePresence>

      {canEdit ? (
        <div className="space-y-6 rounded-2xl bg-zone p-4 sm:p-6">
          {preview ? <p className="text-xs text-muted-foreground">Preview: the client can record, upload and send here. The controls are switched off for you.</p> : null}
          <div className="space-y-1.5">
            <Label htmlFor="correction-chapter">{CORRECTION_TEXT.aboutLabel}</Label>
            <Select id="correction-chapter" value={chapter} onChange={(e) => setChapter(e.target.value)} disabled={preview || busy !== null}>
              {view.chapters.map((c) => (
                <option key={c.label} value={c.value ?? ""}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>

          <VoiceRecorder onKeep={keepRecording} disabled={preview || busy !== null || progress !== null} />

          <div className="grid gap-2 sm:grid-cols-2">
            <FilePickButton
              icon={<LuUpload className="size-4" aria-hidden />}
              label={CORRECTION_TEXT.uploadVoice}
              accept={AUDIO_ACCEPT}
              multiple
              disabled={preview || busy !== null || progress !== null}
              onPick={(f) => pickFiles(f, true)}
            />
            <FilePickButton
              icon={<LuPaperclip className="size-4" aria-hidden />}
              label={CORRECTION_TEXT.uploadFiles}
              accept={FILE_ACCEPT}
              multiple
              disabled={preview || busy !== null || progress !== null}
              onPick={(f) => pickFiles(f, false)}
            />
          </div>
          <p className="-mt-4 text-xs text-muted-foreground">{CORRECTION_TEXT.uploadVoiceHint}</p>

          {progress !== null ? (
            <div className="flex items-center gap-3" role="status">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-card">
                <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${progress}%` }} />
              </div>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">{progress}%</span>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="correction-note">{CORRECTION_TEXT.noteLabel}</Label>
            <Textarea id="correction-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE_CHARS} rows={4} disabled={preview} />
            <Button
              type="button"
              variant="outline"
              className="min-h-12"
              disabled={!note.trim() || busy !== null}
              onClick={() =>
                run("note", async () => {
                  const submissionId = await draftId();
                  await call({ action: "add_note", submissionId, text: note, chapterHint });
                  setNote("");
                })
              }
            >
              <LuNotebookPen className="size-4" aria-hidden />
              {CORRECTION_TEXT.addNote}
            </Button>
          </div>

          {draftItems.length > 0 ? (
            <div className="space-y-2">
              <p className="meta-label">To send ({draftItems.length})</p>
              <ul className="divide-y divide-border/60">
                {draftItems.map((item) => (
                  <InputRow
                    key={item.id}
                    item={item}
                    onRemove={() => run(`remove-${item.id}`, async () => void (await call({ action: "remove", inputId: item.id })))}
                    removing={busy === `remove-${item.id}`}
                    disabled={preview || busy !== null}
                  />
                ))}
              </ul>
            </div>
          ) : null}

          <Button
            type="button"
            className="min-h-12 w-full sm:w-auto"
            disabled={preview || busy !== null || progress !== null || (draftItems.length === 0 && !note.trim())}
            onClick={() =>
              run("send", async () => {
                const submissionId = await draftId();
                await call({ action: "send", submissionId, note, chapterHint });
                setNote("");
                setJustSent(true);
              })
            }
          >
            {busy === "send" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuSend className="size-4" aria-hidden />}
            {CORRECTION_TEXT.send}
          </Button>
        </div>
      ) : null}

      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}

      {view.sent.length > 0 ? <SentList sent={view.sent} /> : null}
    </section>
  );
}

function FilePickButton({
  icon,
  label,
  accept,
  multiple,
  disabled,
  onPick,
}: {
  icon: React.ReactNode;
  label: string;
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  onPick: (files: FileList | null) => void;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" variant="outline" className="h-auto min-h-12 w-full min-w-0 justify-start whitespace-normal py-3 text-left [&>svg]:shrink-0" disabled={disabled} onClick={() => ref.current?.click()}>
        {icon}
        <span className="min-w-0">{label}</span>
      </Button>
      <input
        ref={ref}
        type="file"
        className="sr-only"
        tabIndex={-1}
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          onPick(e.target.files);
          e.target.value = "";
        }}
      />
    </>
  );
}

const KIND_ICON: Record<CorrectionInputKind, React.ComponentType<{ className?: string }>> = {
  VOICE: LuMic,
  DOCUMENT: LuFileText,
  PDF: LuFileText,
  IMAGE: LuImage,
  TEXT: LuNotebookPen,
};

function inputLabel(item: CorrectionInputView): string {
  if (item.kind === "TEXT") return item.text ?? "";
  if (item.kind === "VOICE") return `Voice note${item.durationSec ? ` (${clock(item.durationSec)})` : ""}${item.recorded ? "" : `: ${item.fileName ?? ""}`}`;
  return item.fileName ?? "File";
}

function InputRow({ item, onRemove, removing, disabled }: { item: CorrectionInputView; onRemove?: () => void; removing?: boolean; disabled?: boolean }) {
  const Icon = KIND_ICON[item.kind];
  return (
    <li className="flex items-start gap-3 py-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className={item.kind === "TEXT" ? "whitespace-pre-line break-words text-sm text-foreground" : "truncate text-sm text-foreground"}>{inputLabel(item)}</p>
        <p className="text-xs text-muted-foreground">{item.chapterHint ? `Chapter ${item.chapterHint}` : CORRECTION_TEXT.wholeWork}</p>
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label="Remove"
          className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-50"
        >
          {removing ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuX className="size-4" aria-hidden />}
        </button>
      ) : null}
    </li>
  );
}

function SentList({ sent }: { sent: CorrectionSubmissionView[] }) {
  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-foreground">{CORRECTION_TEXT.history}</h3>
      {sent.map((s) => (
        <div key={s.id} className="space-y-1">
          <p className="text-xs text-muted-foreground">
            {s.sentAt ? formatDate(s.sentAt) : null}
            {s.roundNumber ? ` · Correction round ${s.roundNumber}` : null}
          </p>
          <ul className="divide-y divide-border/60">
            {s.inputs.map((i) => (
              <InputRow key={i.id} item={i} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Questions our team asked about the supervisor's corrections: open ones first, each answered here. */
function QuestionList({ questions, disabled, onAnswer }: { questions: ClientQuestionView[]; disabled: boolean; onAnswer: (itemId: string, answer: string) => Promise<void> }) {
  const open = questions.filter((q) => !q.answer).length;
  return (
    <div className="space-y-3" aria-labelledby="corrections-questions">
      <div className="space-y-1">
        <h3 id="corrections-questions" className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <LuMessageCircleQuestion className="size-4 text-primary" aria-hidden />
          {CORRECTION_TEXT.questionsTitle}
        </h3>
        {open > 0 ? <p className="text-sm text-muted-foreground">{CORRECTION_TEXT.questionsIntro}</p> : null}
      </div>
      <ul className="space-y-3">
        {questions.map((q) => (
          <QuestionRow key={q.id} q={q} disabled={disabled} onAnswer={onAnswer} />
        ))}
      </ul>
    </div>
  );
}

function QuestionRow({ q, disabled, onAnswer }: { q: ClientQuestionView; disabled: boolean; onAnswer: (itemId: string, answer: string) => Promise<void> }) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = `answer-${q.id}`;
  return (
    <li className={q.answer ? "space-y-1.5 rounded-2xl p-1 text-sm" : "space-y-2 rounded-2xl bg-zone p-4 text-sm"}>
      <p className="text-xs text-muted-foreground">
        {q.chapter ? `Chapter ${q.chapter}` : CORRECTION_TEXT.wholeWork}
        {q.askedAt ? ` · ${formatDate(q.askedAt)}` : ""}
      </p>
      <p className="font-medium text-foreground">{q.question}</p>
      {q.answer ? (
        <p className="whitespace-pre-line break-words text-muted-foreground">
          <span className="font-medium text-success">{CORRECTION_TEXT.answered}:</span> {q.answer}
        </p>
      ) : (
        <div className="space-y-2">
          <Label htmlFor={id}>{CORRECTION_TEXT.answerLabel}</Label>
          <Textarea id={id} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={3000} disabled={disabled || busy} />
          {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
          <Button
            type="button"
            className="min-h-12 w-full sm:w-auto"
            disabled={disabled || busy || text.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onAnswer(q.id, text.trim());
              } catch (e) {
                setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuSend className="size-4" aria-hidden />}
            {CORRECTION_TEXT.answerSend}
          </Button>
        </div>
      )}
    </li>
  );
}

/** A voice note's length from the file itself (null when the browser can't tell). */
function audioDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? Math.round(audio.duration) : null);
    audio.onerror = () => done(null);
    setTimeout(() => done(null), 4000);
    audio.src = url;
  });
}

