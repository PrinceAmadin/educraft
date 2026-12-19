"use client";

import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  LuArrowDown,
  LuCheck,
  LuCheckCheck,
  LuChevronDown,
  LuCircleAlert,
  LuCopy,
  LuEyeOff,
  LuFileText,
  LuForward,
  LuLoaderCircle,
  LuMic,
  LuPaperclip,
  LuPencil,
  LuPin,
  LuPinOff,
  LuReply,
  LuSend,
  LuStar,
  LuStarOff,
  LuTrash2,
  LuX,
} from "react-icons/lu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/confirm";
import { ChatFile, ChatPhoto, VoiceNotePlayer } from "@/components/chat/media";
import { VoiceNoteRecorder, type RecordedVoice } from "@/components/chat/VoiceNoteRecorder";
import { eventMatchesEndpoint, isTypingEvent } from "@/lib/connect/events";
import { TYPING_SEND_EVERY_MS, TYPING_SHOW_MS } from "@/lib/connect/rules";
import { useLive, useLiveConnected } from "@/components/connect/live";
import { MAX_BODY, MAX_FILES_PER_MESSAGE, POLL_MS, LIVE_POLL_MS, REACTIONS, canDelete, canEdit, dayKey, dayLabel, isAudio, isPhoto, isVideo, nextReaction, previewOf, type Reaction } from "@/lib/chat/rules";
import type { ChatItem, ChatState } from "@/lib/chat/types";
import { acceptAttribute } from "@/lib/files/policy";
import { MESSAGE_TARGET } from "@/lib/files/paths";
import { uploadPrivateFile, type UploadedRef } from "@/lib/files/upload-client";
import { cn } from "@/lib/utils";

export interface ChatViewProps {
  /** e.g. /api/worker/projects/EC-00067/chat/team */
  endpoint: string;
  uploadEndpoint: string;
  /** Where a file in this chat downloads from: `${filesBase}/${fileId}`. */
  filesBase: string;
  initial: ChatState;
  placeholder: string;
  emptyHint: string;
  /** The line under the box ("The COO is told at once."). */
  note?: string | null;
  /** The admin's look at the client's page: nothing can be sent or changed. */
  readOnly?: boolean;
  /** The founder sees what a deleted message said. */
  founder?: boolean;
  /** Photos, files and voice notes. */
  allowFiles?: boolean;
  /** Which kinds of file the picker offers: a project chat's, or a Connect chat's (adds phone videos). */
  fileKinds?: "message" | "connect";
  /** Connect chats: Star and "Delete for me" in the message menu. */
  personal?: boolean;
  /** Connect chats: Forward in the message menu (the screen picks where to). */
  onForward?: (m: ChatItem) => void;
  /**
   * Who "is typing" (Connect 1.8). A project chat's typing always comes from the other side, so it is one name
   * ("EduCraft HQ" for a client); a Connect chat names the member by id. Leave it out and typing isn't shown.
   */
  typingName?: string | ((userId: string) => string | null);
  /** Set when the viewer may read and react but not write (a channel's members): shown instead of the box. */
  cannotPostNote?: string | null;
}

interface PendingFile {
  key: string;
  name: string;
  progress: number | null;
  ref: UploadedRef | null;
  error: string | null;
  /** A picked photo or video, shown small before sending (an object URL, released when the chip goes). */
  preview?: { url: string; video: boolean };
}

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * A chat that works like WhatsApp: your messages on the right, date separators, replies, reactions, pinned
 * messages, edits and deletes, ticks, photos, files and voice notes. It asks for news every few seconds while
 * it is on screen (an unchanged chat costs one small query), and only then marks the other side's messages
 * read: the admin project page mounts every tab at once, hidden.
 */
export function ChatView({ endpoint, uploadEndpoint, filesBase, initial, placeholder, emptyHint, note, readOnly, founder, allowFiles = true, fileKinds = "message", personal, onForward, cannotPostNote, typingName }: ChatViewProps) {
  const confirm = useConfirm();
  const [state, setState] = React.useState<ChatState>(initial);
  const [inView, setInView] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [files, setFiles] = React.useState<PendingFile[]>([]);
  const [replyTo, setReplyTo] = React.useState<ChatItem | null>(null);
  const [editing, setEditing] = React.useState<ChatItem | null>(null);
  const [recording, setRecording] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [atBottom, setAtBottom] = React.useState(true);
  const [unseen, setUnseen] = React.useState(0);
  const [flash, setFlash] = React.useState<string | null>(null);
  const [pinIndex, setPinIndex] = React.useState(0);
  const root = React.useRef<HTMLDivElement>(null);
  const scroller = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const version = React.useRef(initial.version);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const items = state.items;
  const pinned = items.filter((m) => m.pinned);
  const uploading = files.some((f) => f.progress !== null);
  // Release each preview's object URL once its chip is gone (sent or removed).
  const previews = React.useRef(new Set<string>());
  React.useEffect(() => {
    const live = new Set(files.flatMap((f) => (f.preview ? [f.preview.url] : [])));
    for (const url of previews.current) if (!live.has(url)) URL.revokeObjectURL(url);
    previews.current = live;
  }, [files]);
  const ready = files.filter((f) => f.ref).map((f) => f.ref!);

  const scrollToEnd = React.useCallback((smooth = false) => {
    const s = scroller.current;
    if (s) s.scrollTo({ top: s.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  const refresh = React.useCallback(
    async (force = false) => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible" && !force) return;
      try {
        const res = await fetch(`${endpoint}?read=1${force ? "" : `&since=${encodeURIComponent(version.current)}`}`, { cache: "no-store" });
        if (res.status === 204 || !res.ok) return;
        const next = (await res.json()) as ChatState;
        version.current = next.version;
        setState((prev) => {
          const added = next.items.filter((m) => !prev.items.some((p) => p.id === m.id) && !m.mine).length;
          if (added) setUnseen((u) => u + added);
          return next;
        });
      } catch {
        /* offline for a moment: try again next time */
      }
    },
    [endpoint],
  );

  // On screen: refresh now and every few seconds (and on returning to the tab).
  React.useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // Live (EduCraft Connect): a change to this chat refreshes it at once; polling slows to a safety net.
  const live = useLiveConnected();
  const shown = React.useRef(false);
  shown.current = inView && !readOnly;
  const [typing, setTyping] = React.useState<string | null>(null);
  const typingTimer = React.useRef<number | null>(null);
  const stopTyping = React.useCallback(() => {
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = null;
    setTyping(null);
  }, []);
  React.useEffect(() => () => {
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
  }, []);
  useLive((e) => {
    if (!shown.current || !eventMatchesEndpoint(e, endpoint)) return;
    if (!isTypingEvent(e)) {
      // A change (usually their message landing) ends "typing".
      stopTyping();
      void refresh();
      return;
    }
    if (!typingName) return;
    const name = typeof typingName === "string" ? typingName : e.t === "ctyping" ? typingName(e.by) : null;
    if (!name) return;
    setTyping(name);
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => setTyping(null), TYPING_SHOW_MS);
  });
  // Saying "I'm typing": at most every few seconds, only while there's something in the box.
  const lastTypingSent = React.useRef(0);
  function sayTyping(text: string) {
    if (!typingName || !text.trim() || Date.now() - lastTypingSent.current < TYPING_SEND_EVERY_MS) return;
    lastTypingSent.current = Date.now();
    void fetch(endpoint, { method: "PUT", keepalive: true }).catch(() => undefined);
  }
  React.useEffect(() => {
    if (!inView || readOnly) return;
    void refresh(true);
    const t = window.setInterval(() => void refresh(), live ? LIVE_POLL_MS : POLL_MS);
    const onVisible = () => void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [inView, readOnly, refresh, live]);

  // Start at the newest message; follow new ones only when already at the bottom.
  React.useEffect(() => scrollToEnd(), [inView, scrollToEnd]);
  const count = items.length;
  React.useEffect(() => {
    if (atBottom) {
      scrollToEnd(true);
      setUnseen(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the number of messages changes
  }, [count]);

  function onScroll() {
    const s = scroller.current;
    if (!s) return;
    const bottom = s.scrollHeight - s.scrollTop - s.clientHeight < 80;
    setAtBottom(bottom);
    if (bottom) setUnseen(0);
  }

  function jumpTo(id: string) {
    const el = document.getElementById(`chat-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(id);
    window.setTimeout(() => setFlash(null), 1600);
  }

  async function call(url: string, init: RequestInit) {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
    const data = (await res.json().catch(() => null)) as { error?: string; item?: ChatItem } | null;
    if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
    return data;
  }

  async function act(m: ChatItem, body: object) {
    setError(null);
    try {
      await call(`${endpoint}/${m.id}`, { method: "PATCH", body: JSON.stringify(body) });
      await refresh(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function hide(m: ChatItem) {
    const ok = await confirm({ title: "Delete this message for you?", description: "It goes from your screen only. Everyone else still sees it.", confirmLabel: "Delete for me", tone: "danger" });
    if (!ok) return;
    await act(m, { action: "hide" });
  }

  async function remove(m: ChatItem) {
    const ok = await confirm({ title: "Delete this message for everyone?", description: "Everyone in this chat will see that a message was deleted.", confirmLabel: "Delete for everyone", tone: "danger" });
    if (!ok) return;
    setError(null);
    try {
      await call(`${endpoint}/${m.id}`, { method: "DELETE" });
      await refresh(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function attach(list: FileList | null) {
    if (!list) return;
    setError(null);
    const room = MAX_FILES_PER_MESSAGE - files.length;
    const picked = Array.from(list).slice(0, Math.max(0, room));
    if (list.length > picked.length) setError(`Send up to ${MAX_FILES_PER_MESSAGE} files at a time.`);
    for (const file of picked) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const visual = isPhoto(file.name) || isVideo(file.name);
      const preview = visual ? { url: URL.createObjectURL(file), video: isVideo(file.name) } : undefined;
      setFiles((prev) => [...prev, { key, name: file.name, progress: 0, ref: null, error: null, preview }]);
      try {
        const ref = await uploadPrivateFile(file, { endpoint: uploadEndpoint, purpose: "message", targetId: MESSAGE_TARGET, onProgress: (p) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, progress: p } : f))) });
        setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, progress: null, ref } : f)));
      } catch (err) {
        const message = err instanceof Error ? err.message : "That file didn't upload.";
        setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, progress: null, error: message } : f)));
      }
    }
  }

  async function post(payload: { body: string; attachments: UploadedRef[]; voiceDurationSec?: number }) {
    const data = await call(endpoint, {
      method: "POST",
      body: JSON.stringify({
        body: payload.body,
        replyToId: replyTo?.id ?? null,
        voiceDurationSec: payload.voiceDurationSec ?? null,
        attachments: payload.attachments.map((r) => ({ pathname: r.pathname, ticket: r.ticket, fileName: r.fileName })),
      }),
    });
    if (data?.item) setState((prev) => ({ ...prev, items: [...prev.items, data.item!] }));
    setReplyTo(null);
    setAtBottom(true);
    void refresh(true);
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (busy || uploading) return;
    setError(null);
    if (editing) {
      if (!body) return;
      setBusy(true);
      try {
        await call(`${endpoint}/${editing.id}`, { method: "PATCH", body: JSON.stringify({ action: "edit", body }) });
        setEditing(null);
        setDraft("");
        await refresh(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!body && ready.length === 0) return;
    setBusy(true);
    try {
      await post({ body, attachments: ready });
      setDraft("");
      setFiles([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendVoice(v: RecordedVoice) {
    const ref = await uploadPrivateFile(v.file, { endpoint: uploadEndpoint, purpose: "message", targetId: MESSAGE_TARGET });
    await post({ body: "", attachments: [ref], voiceDurationSec: v.durationSec });
    setRecording(false);
  }

  function startEdit(m: ChatItem) {
    setReplyTo(null);
    setEditing(m);
    setDraft(m.body);
    window.setTimeout(() => box.current?.focus(), 50);
  }

  function startReply(m: ChatItem) {
    setEditing(null);
    setReplyTo(m);
    window.setTimeout(() => box.current?.focus(), 50);
  }

  // Grow the box with what is typed, up to about six lines.
  React.useLayoutEffect(() => {
    const t = box.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, 160)}px`;
  }, [draft]);

  const showMic = allowFiles && !editing && !draft.trim() && ready.length === 0 && !uploading;
  const pin = pinned.length ? pinned[pinIndex % pinned.length] : null;

  return (
    <div ref={root} className="flex h-[calc(100dvh-11rem)] min-h-[26rem] flex-col overflow-hidden rounded-2xl bg-zone sm:h-[min(44rem,calc(100dvh-9rem))]">
      {pin ? (
        <button
          type="button"
          onClick={() => {
            jumpTo(pin.id);
            setPinIndex((i) => i + 1);
          }}
          className="flex min-h-12 w-full shrink-0 items-center gap-2 bg-card px-4 text-left shadow-soft"
        >
          <LuPin className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-medium text-primary">Pinned message{pinned.length > 1 ? ` ${(pinIndex % pinned.length) + 1} of ${pinned.length}` : ""}</span>
            <span className="block truncate text-sm text-foreground">{previewOf({ kind: pin.kind, body: pin.body, voiceDurationSec: pin.voiceDurationSec, fileNames: pin.attachments.map((a) => a.fileName) })}</span>
          </span>
        </button>
      ) : null}

      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 sm:px-4">
        {items.length === 0 ? <p className="mx-auto mt-6 max-w-xs rounded-lg bg-card px-4 py-3 text-center text-sm text-muted-foreground shadow-soft">{emptyHint}</p> : null}
        <ol className="space-y-1" aria-label="Messages">
          {items.map((m, i) => {
            const prev = items[i - 1];
            const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
            const firstOfRun = newDay || !prev || prev.event !== undefined || prev.authorUserId !== m.authorUserId;
            return (
              <React.Fragment key={m.id}>
                {newDay ? (
                  <li className="sticky top-0 z-10 flex justify-center py-2" aria-label={dayLabel(m.createdAt)}>
                    <span className="rounded-lg bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-soft">{dayLabel(m.createdAt)}</span>
                  </li>
                ) : null}
                {m.event ? (
                  <li className="flex justify-center py-1">
                    <span className="max-w-[90%] rounded-lg bg-card/80 px-3 py-1.5 text-center text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{m.event}</span> · {time(m.createdAt)}
                      {m.body ? <span className="mt-1 block whitespace-pre-wrap break-words text-left text-foreground">{m.body}</span> : null}
                    </span>
                  </li>
                ) : (
                  <Bubble
                    m={m}
                    firstOfRun={firstOfRun}
                    flash={flash === m.id}
                    readOnly={readOnly}
                    founder={founder}
                    filesBase={filesBase}
                    onReply={() => startReply(m)}
                    onReact={(emoji) => act(m, { action: "react", emoji: nextReaction(m.reactions.find((r) => r.mine)?.emoji ?? null, emoji) })}
                    onEdit={() => startEdit(m)}
                    onPin={() => act(m, { action: "pin", pinned: !m.pinned })}
                    onDelete={() => remove(m)}
                    onJump={jumpTo}
                    onStar={personal ? () => act(m, { action: "star", starred: !m.starred }) : undefined}
                    onHide={personal ? () => hide(m) : undefined}
                    onForward={onForward && !m.deleted ? () => onForward(m) : undefined}
                  />
                )}
              </React.Fragment>
            );
          })}
        </ol>
      </div>

      {!atBottom ? (
        <div className="relative">
          <button type="button" onClick={() => scrollToEnd(true)} aria-label="Go to the newest message" className="absolute -top-14 right-4 inline-flex size-11 items-center justify-center rounded-full bg-card text-foreground shadow-soft">
            <LuArrowDown className="size-5" aria-hidden />
            {unseen > 0 ? <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-primary px-1 text-center font-mono text-[11px] text-primary-foreground">{unseen}</span> : null}
          </button>
        </div>
      ) : null}

      {/* Connect 1.8: one quiet line, the way WhatsApp says it; announced politely to screen readers. */}
      {typingName ? (
        <p aria-live="polite" className="h-5 shrink-0 truncate px-4 text-xs italic text-primary">
          {typing ? `${typing} is typing…` : ""}
        </p>
      ) : null}

      {readOnly ? null : cannotPostNote ? (
        <p className="shrink-0 px-4 pb-4 pt-2 text-center text-sm text-muted-foreground">{cannotPostNote}</p>
      ) : (
        <div className="shrink-0 space-y-2 px-2 pb-2 pt-1 sm:px-3">
          {error ? (
            <p role="alert" className="flex items-start gap-2 px-1 text-sm text-danger">
              <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </p>
          ) : null}
          {recording ? (
            <VoiceNoteRecorder onSend={sendVoice} onCancel={() => setRecording(false)} />
          ) : (
            <form onSubmit={send} className="flex items-end gap-2">
              <div className="min-w-0 flex-1 overflow-hidden rounded-3xl bg-card shadow-soft">
                {replyTo || editing ? (
                  <div className="m-1.5 mb-0 flex items-start gap-2 rounded-xl border-l-4 border-primary bg-foreground/5 px-3 py-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-primary">{editing ? "Editing" : `Replying to ${replyTo!.authorName}`}</p>
                      <p className="truncate text-xs text-muted-foreground">{previewOf({ ...(editing ?? replyTo)!, fileNames: (editing ?? replyTo)!.attachments.map((a) => a.fileName) })}</p>
                    </div>
                    <button type="button" aria-label={editing ? "Stop editing" : "Cancel the reply"} onClick={() => (editing ? (setEditing(null), setDraft("")) : setReplyTo(null))} className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground">
                      <LuX className="size-4" aria-hidden />
                    </button>
                  </div>
                ) : null}
                {files.length ? (
                  <ul className="flex flex-wrap gap-1.5 px-2 pt-2" aria-label="Files to send">
                    {files.map((f) => (
                      <li key={f.key} className={cn("flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs", f.error ? "bg-danger/10 text-danger" : "bg-zone text-foreground")}>
                        {f.preview && !f.error ? (
                          f.preview.video ? (
                            <video src={f.preview.url} muted playsInline preload="metadata" className="size-10 shrink-0 rounded-md bg-black object-cover" aria-hidden />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element -- a local object URL, not something next/image can optimise
                            <img src={f.preview.url} alt="" className="size-10 shrink-0 rounded-md object-cover" />
                          )
                        ) : f.progress !== null ? <LuLoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden /> : <LuFileText className="size-3.5 shrink-0" aria-hidden />}
                        <span className="max-w-[11rem] truncate">{f.error ?? f.name}</span>
                        {f.progress !== null ? <span className="font-mono tabular-nums">{f.progress}%</span> : (
                          <button type="button" onClick={() => setFiles((prev) => prev.filter((x) => x.key !== f.key))} className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:text-foreground" aria-label={`Remove ${f.name}`}>
                            <LuX className="size-3.5" aria-hidden />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="flex items-end">
                  <label className="sr-only" htmlFor={`${endpoint}-box`}>Your message</label>
                  <textarea
                    id={`${endpoint}-box`}
                    ref={box}
                    rows={1}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value.slice(0, MAX_BODY));
                      if (!editing) sayTyping(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      // Enter sends on a computer; on a phone Enter is a new line, as in WhatsApp.
                      if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                        e.preventDefault();
                        void send();
                      }
                      if (e.key === "Escape") (setEditing(null), setReplyTo(null));
                    }}
                    placeholder={placeholder}
                    className="max-h-40 min-h-12 flex-1 resize-none bg-transparent px-4 py-3 text-[15px] leading-6 text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  {!editing && allowFiles ? (
                    <button type="button" onClick={() => fileInput.current?.click()} disabled={files.length >= MAX_FILES_PER_MESSAGE} aria-label="Attach a photo or file" className="inline-flex size-12 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50">
                      <LuPaperclip className="size-5" aria-hidden />
                    </button>
                  ) : null}
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    accept={acceptAttribute(fileKinds)}
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(e) => {
                      void attach(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
              {showMic ? (
                <button type="button" onClick={() => setRecording(true)} aria-label="Record a voice note" className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-soft transition-colors hover:bg-primary-hover">
                  <LuMic className="size-5" aria-hidden />
                </button>
              ) : (
                <button type="submit" disabled={busy || uploading} aria-label={editing ? "Save the edit" : "Send message"} className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-soft transition-colors hover:bg-primary-hover disabled:opacity-50">
                  {busy ? <LuLoaderCircle className="size-5 animate-spin" aria-hidden /> : editing ? <LuCheck className="size-5" aria-hidden /> : <LuSend className="size-5" aria-hidden />}
                </button>
              )}
            </form>
          )}
          {note ? <p className="px-2 text-xs text-muted-foreground">{note}</p> : null}
        </div>
      )}
    </div>
  );
}

function Ticks({ tick }: { tick: ChatItem["tick"] }) {
  if (!tick) return null;
  if (tick === "sent") return <LuCheck className="size-3.5 text-muted-foreground" aria-label="Sent" />;
  return <LuCheckCheck className={cn("size-3.5", tick === "read" ? "text-sky-500" : "text-muted-foreground")} aria-label={tick === "read" ? "Read" : "Delivered"} />;
}

function Bubble({
  m,
  firstOfRun,
  flash,
  readOnly,
  founder,
  filesBase,
  onReply,
  onReact,
  onEdit,
  onPin,
  onDelete,
  onJump,
  onStar,
  onHide,
  onForward,
}: {
  m: ChatItem;
  firstOfRun: boolean;
  flash: boolean;
  readOnly?: boolean;
  founder?: boolean;
  filesBase: string;
  onReply: () => void;
  onReact: (emoji: Reaction) => void;
  onEdit: () => void;
  onPin: () => void;
  onDelete: () => void;
  onJump: (id: string) => void;
  onStar?: () => void;
  onHide?: () => void;
  onForward?: () => void;
}) {
  const reduce = useReducedMotion();
  // Swipe to reply is for fingers; a mouse drag would get in the way of selecting text.
  const [touch, setTouch] = React.useState(false);
  React.useEffect(() => setTouch(window.matchMedia("(pointer: coarse)").matches), []);
  const [menu, setMenu] = React.useState(false);
  const press = React.useRef<number | null>(null);
  const [showOriginal, setShowOriginal] = React.useState(false);
  const own = { authorUserId: m.mine ? "me" : "other", kind: m.kind, createdAt: m.createdAt, deletedAt: m.deleted ? m.createdAt : null };
  const editable = m.mine && canEdit(own, "me");
  const deletable = m.mine && canDelete(own, "me");
  const interactive = !readOnly && !m.deleted;

  // A long press opens the menu on a phone, as in WhatsApp.
  const startPress = () => {
    if (!interactive) return;
    press.current = window.setTimeout(() => {
      setMenu(true);
      navigator.vibrate?.(15);
    }, 450);
  };
  const endPress = () => {
    if (press.current) window.clearTimeout(press.current);
    press.current = null;
  };

  const photos = m.attachments.filter((a) => isPhoto(a.fileName));
  const voice = m.kind === "VOICE" ? m.attachments.find((a) => isAudio(a.fileName)) : undefined;
  const videos = m.attachments.filter((a) => isVideo(a.fileName));
  const others = m.attachments.filter((a) => !isPhoto(a.fileName) && !isVideo(a.fileName) && a !== voice);

  return (
    <li id={`chat-${m.id}`} className={cn("flex scroll-my-24", m.mine ? "justify-end" : "justify-start", firstOfRun && "pt-2")}>
      <motion.div
        drag={interactive && touch && !reduce ? "x" : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0, right: 0.35 }}
        dragSnapToOrigin
        onDragEnd={(_, info) => info.offset.x > 60 && onReply()}
        onPointerDown={startPress}
        onPointerUp={endPress}
        onPointerLeave={endPress}
        onPointerCancel={endPress}
        onContextMenu={(e) => {
          if (!interactive) return;
          e.preventDefault();
          setMenu(true);
        }}
        // A double-click replies on a computer (a phone swipes instead), as WhatsApp Web does.
        onDoubleClick={(e) => {
          if (!interactive || touch) return;
          e.preventDefault();
          window.getSelection()?.removeAllRanges();
          onReply();
        }}
        className={cn(
          "group relative max-w-[85%] select-text rounded-xl px-2.5 pb-1.5 pt-1.5 shadow-sm transition-colors sm:max-w-[70%]",
          m.mine ? "bg-[#d9f2ee] dark:bg-[#0f4c47]" : "bg-card",
          firstOfRun && (m.mine ? "rounded-tr-sm" : "rounded-tl-sm"),
          flash && "ring-2 ring-primary",
          m.reactions.length > 0 && "mb-4",
        )}
      >
        {firstOfRun && !m.mine ? <p className="mb-0.5 text-xs font-semibold text-primary">{m.authorName}</p> : null}

        {interactive ? (
          <DropdownMenu open={menu} onOpenChange={setMenu}>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="Message options" className={cn("absolute right-1 top-1 z-10 inline-flex size-7 items-center justify-center rounded-full bg-inherit text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:pointer-events-none", menu && "opacity-100")}>
                <LuChevronDown className="size-4" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={m.mine ? "end" : "start"} className="w-56">
              <div className="flex justify-between px-1 py-1.5" role="group" aria-label="React">
                {REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onReact(emoji);
                      setMenu(false);
                    }}
                    aria-label={`React ${emoji}`}
                    aria-pressed={m.reactions.some((r) => r.mine && r.emoji === emoji)}
                    className={cn("inline-flex size-9 items-center justify-center rounded-full text-xl transition-transform hover:scale-110", m.reactions.some((r) => r.mine && r.emoji === emoji) && "bg-primary/15")}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onReply} className="min-h-10 gap-2"><LuReply className="size-4" aria-hidden />Reply</DropdownMenuItem>
              {m.body ? <DropdownMenuItem onSelect={() => void navigator.clipboard?.writeText(m.body)} className="min-h-10 gap-2"><LuCopy className="size-4" aria-hidden />Copy</DropdownMenuItem> : null}
              {editable ? <DropdownMenuItem onSelect={onEdit} className="min-h-10 gap-2"><LuPencil className="size-4" aria-hidden />Edit</DropdownMenuItem> : null}
              <DropdownMenuItem onSelect={onPin} className="min-h-10 gap-2">{m.pinned ? <LuPinOff className="size-4" aria-hidden /> : <LuPin className="size-4" aria-hidden />}{m.pinned ? "Unpin" : "Pin"}</DropdownMenuItem>
              {onForward ? <DropdownMenuItem onSelect={onForward} className="min-h-10 gap-2"><LuForward className="size-4" aria-hidden />Forward</DropdownMenuItem> : null}
              {onStar ? <DropdownMenuItem onSelect={onStar} className="min-h-10 gap-2">{m.starred ? <LuStarOff className="size-4" aria-hidden /> : <LuStar className="size-4" aria-hidden />}{m.starred ? "Unstar" : "Star"}</DropdownMenuItem> : null}
              {onHide ? <DropdownMenuItem onSelect={onHide} className="min-h-10 gap-2 text-danger focus:text-danger"><LuEyeOff className="size-4" aria-hidden />Delete for me</DropdownMenuItem> : null}
              {deletable ? <DropdownMenuItem onSelect={onDelete} className="min-h-10 gap-2 text-danger focus:text-danger"><LuTrash2 className="size-4" aria-hidden />Delete for everyone</DropdownMenuItem> : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}

        {m.forwarded ? (
          <p className="mb-0.5 flex items-center gap-1 text-xs italic text-muted-foreground"><LuForward className="size-3" aria-hidden />Forwarded</p>
        ) : null}
        {m.replyTo && !m.deleted ? (
          <button type="button" onClick={() => onJump(m.replyTo!.id)} className="mb-1 block w-full rounded-md border-l-4 border-primary bg-foreground/5 px-2 py-1 text-left">
            <span className="block text-xs font-semibold text-primary">{m.replyTo.authorName}</span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{m.replyTo.preview}</span>
          </button>
        ) : null}

        {m.deleted ? (
          <p className="pr-14 text-[15px] italic text-muted-foreground">
            {m.mine ? "You deleted this message" : "This message was deleted"}
            {founder && m.deletedOriginal ? (
              <button type="button" onClick={() => setShowOriginal((v) => !v)} className="ml-2 text-xs not-italic text-primary underline">
                {showOriginal ? "Hide" : "Show what it said"}
              </button>
            ) : null}
            {showOriginal ? <span className="mt-1 block whitespace-pre-wrap not-italic text-foreground">{m.deletedOriginal}</span> : null}
          </p>
        ) : (
          <>
            {voice ? <VoiceNotePlayer href={`${filesBase}/${voice.id}`} durationSec={m.voiceDurationSec ?? 0} mine={m.mine} /> : null}
            {photos.length ? (
              <div className={cn("grid gap-1", photos.length > 1 && "grid-cols-2")}>
                {photos.map((a) => <ChatPhoto key={a.id} href={`${filesBase}/${a.id}`} fileName={a.fileName} />)}
              </div>
            ) : null}
            {videos.map((a) => (
              // preload="metadata": the first frame and length only; the rest streams when played (byte ranges).
              <video key={a.id} src={`${filesBase}/${a.id}`} controls playsInline preload="metadata" className="mt-1 max-h-80 w-full max-w-sm rounded-lg bg-black" aria-label={a.fileName} />
            ))}
            {others.length ? <div className="mt-1 space-y-1">{others.map((a) => <ChatFile key={a.id} href={`${filesBase}/${a.id}`} fileName={a.fileName} fileSize={a.fileSize} mine={m.mine} />)}</div> : null}
            {m.body ? <p className="whitespace-pre-wrap break-words pr-1 text-[15px] leading-snug text-foreground">{m.body}<span className="inline-block w-20" aria-hidden /></p> : null}
          </>
        )}

        <span className={cn("flex items-center justify-end gap-1 text-[11px] leading-none text-muted-foreground", m.body && !m.deleted ? "-mt-3.5" : "mt-1")}>
          {m.starred ? <LuStar className="size-3" aria-label="Starred" /> : null}
          {m.pinned ? <LuPin className="size-3" aria-label="Pinned" /> : null}
          {m.editedAt ? <span>Edited</span> : null}
          <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
          <Ticks tick={m.deleted ? null : m.tick} />
        </span>

        {m.reactions.length ? (
          <button
            type="button"
            disabled={!interactive}
            onClick={() => setMenu(true)}
            title={m.reactions.map((r) => `${r.emoji} ${r.names.join(", ")}`).join("\n")}
            className={cn("absolute -bottom-4 flex items-center gap-0.5 rounded-full bg-card px-1.5 py-0.5 text-sm shadow-soft", m.mine ? "right-2" : "left-2")}
          >
            {m.reactions.map((r) => <span key={r.emoji}>{r.emoji}</span>)}
            {m.reactions.reduce((n, r) => n + r.count, 0) > 1 ? <span className="ml-0.5 font-mono text-[11px] text-muted-foreground">{m.reactions.reduce((n, r) => n + r.count, 0)}</span> : null}
          </button>
        ) : null}
      </motion.div>
    </li>
  );
}
