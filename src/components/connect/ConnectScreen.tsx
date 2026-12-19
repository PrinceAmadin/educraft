"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  LuArchive,
  LuArchiveRestore,
  LuArrowLeft,
  LuBellOff,
  LuCheck,
  LuEllipsisVertical,
  LuLoaderCircle,
  LuMegaphone,
  LuMessageSquarePlus,
  LuSearch,
  LuUsers,
  LuX,
} from "react-icons/lu";
import { ChatView } from "@/components/chat/ChatView";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/confirm";
import { fieldClasses } from "@/components/ui/input";
import { useDebounced, useLive } from "@/components/connect/live";
import type { ChatItem, ChatState } from "@/lib/chat/types";
import { TYPING_SHOW_MS, lastSeenLabel } from "@/lib/connect/rules";
import type { ChatHeader, ChatListItem, Contact } from "@/lib/services/connect";
import { cn } from "@/lib/utils";

type Filter = "all" | "unread" | "groups" | "archived";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" }, cache: "no-store" });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
  return data as T;
}

function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\s]/gu, " ").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

function when(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", hour12: false });
  const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (days < 7) return d.toLocaleDateString("en-NG", { weekday: "short" });
  return d.toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

function Avatar({ name, kind, size = "md" }: { name: string; kind: ChatListItem["kind"]; size?: "md" | "sm" }) {
  const cls = size === "md" ? "size-12 text-sm" : "size-9 text-xs";
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-primary/12 font-semibold text-primary", cls)} aria-hidden>
      {kind === "CHANNEL" ? <LuMegaphone className="size-5" /> : kind === "GROUP" ? <LuUsers className="size-5" /> : initials(name)}
    </span>
  );
}

/** EduCraft Connect: the messenger (chat list + one chat), the same screen in every portal. */
export function ConnectScreen({ canMakeGroups, canMakeChannels }: { canMakeGroups: boolean; canMakeChannels: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("c");
  const [chats, setChats] = React.useState<ChatListItem[] | null>(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [query, setQuery] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [newOpen, setNewOpen] = React.useState<false | "direct" | "group">(false);
  const [forwarding, setForwarding] = React.useState<ChatItem | null>(null);

  const loadChats = React.useCallback(async () => {
    try {
      setChats((await api<{ chats: ChatListItem[] }>("/api/connect/chats")).chats);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => {
    void loadChats();
    const t = window.setInterval(() => void loadChats(), 60_000);
    return () => window.clearInterval(t);
  }, [loadChats]);
  const soon = useDebounced(() => void loadChats(), 500);
  // Who is typing where (the list says "typing…" in place of the last message for a few seconds).
  const [typingIn, setTypingIn] = React.useState<Record<string, number>>({});
  useLive((e) => {
    if (e.t === "conv") {
      soon();
      setTypingIn((t) => (t[e.id] ? (({ [e.id]: _gone, ...rest }) => rest)(t) : t));
    } else if (e.t === "ctyping") {
      setTypingIn((t) => ({ ...t, [e.id]: Date.now() }));
      window.setTimeout(() => setTypingIn((t) => (t[e.id] && Date.now() - t[e.id] >= TYPING_SHOW_MS - 50 ? (({ [e.id]: _gone, ...rest }) => rest)(t) : t)), TYPING_SHOW_MS);
    }
  });

  const open = (id: string | null) => router.push(id ? `${pathname}?c=${encodeURIComponent(id)}` : pathname, { scroll: false });

  const q = query.trim().toLowerCase();
  const visible = (chats ?? []).filter((c) => {
    if (filter === "archived" ? !c.archived : c.archived) return false;
    if (filter === "unread" && c.unread === 0) return false;
    if (filter === "groups" && c.kind === "DIRECT") return false;
    return !q || c.title.toLowerCase().includes(q) || (c.preview ?? "").toLowerCase().includes(q);
  });
  const archivedCount = (chats ?? []).filter((c) => c.archived).length;

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <section className={cn("min-w-0 space-y-3", openId && "hidden lg:block")} aria-label="Chats">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 font-display text-2xl font-bold tracking-tight text-foreground">Chats</h1>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="New chat" className="inline-flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-soft hover:bg-primary-hover">
                <LuMessageSquarePlus className="size-5" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={() => setNewOpen("direct")} className="min-h-11">New chat</DropdownMenuItem>
              {canMakeGroups ? <DropdownMenuItem onSelect={() => setNewOpen("group")} className="min-h-11">New group</DropdownMenuItem> : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <label className="relative block">
          <span className="sr-only">Search chats</span>
          <LuSearch className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className={cn(fieldClasses, "h-12 rounded-full pl-11 pr-4")} />
        </label>

        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Show">
          {(["all", "unread", "groups"] as const).map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={cn("h-9 shrink-0 rounded-full px-4 text-sm transition-colors", filter === f ? "bg-primary/15 font-medium text-primary" : "bg-zone text-muted-foreground hover:text-foreground")}>
              {f === "all" ? "All" : f === "unread" ? "Unread" : "Groups"}
            </button>
          ))}
        </div>

        {archivedCount > 0 || filter === "archived" ? (
          <button type="button" onClick={() => setFilter(filter === "archived" ? "all" : "archived")} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-foreground hover:bg-zone">
            {filter === "archived" ? <LuArrowLeft className="size-5 text-muted-foreground" aria-hidden /> : <LuArchive className="size-5 text-muted-foreground" aria-hidden />}
            <span className="flex-1 font-medium">{filter === "archived" ? "Back to chats" : "Archived"}</span>
            {filter !== "archived" ? <span className="font-mono text-xs text-muted-foreground">{archivedCount}</span> : null}
          </button>
        ) : null}

        {error ? <p role="alert" className="px-1 text-sm text-danger">{error}</p> : null}

        {chats === null ? (
          <div className="flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground"><LuLoaderCircle className="size-4 animate-spin" aria-hidden />Loading your chats</div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl bg-zone px-5 py-8 text-center">
            <p className="font-medium text-foreground">{chats.length === 0 ? "No chats yet" : "Nothing here"}</p>
            <p className="mt-1 text-sm text-muted-foreground">{chats.length === 0 ? "Start a chat with someone you work with." : "Try another filter or search."}</p>
            {chats.length === 0 ? (
              <button type="button" onClick={() => setNewOpen("direct")} className="mt-4 h-11 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary-hover">Start a chat</button>
            ) : null}
          </div>
        ) : (
          <ul className="-mx-1">
            {visible.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => open(c.id)} aria-current={openId === c.id ? "true" : undefined} className={cn("flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-zone", openId === c.id && "bg-zone")}>
                  <Avatar name={c.title} kind={c.kind} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">{c.title}</span>
                      <time className={cn("shrink-0 text-xs", c.unread ? "font-medium text-primary" : "text-muted-foreground")}>{when(c.lastMessageAt ?? c.createdAt)}</time>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      {typingIn[c.id] ? (
                        <span className="min-w-0 flex-1 truncate text-sm italic text-primary">typing…</span>
                      ) : (
                        <span className={cn("min-w-0 flex-1 truncate text-sm", c.unread ? "text-foreground" : "text-muted-foreground")}>{c.preview ?? c.subtitle}</span>
                      )}
                      {c.muted ? <LuBellOff className="size-4 shrink-0 text-muted-foreground" aria-label="Muted" /> : null}
                      {c.unread ? <span className={cn("min-w-5 shrink-0 rounded-full px-1.5 text-center font-mono text-[11px] leading-5", c.muted ? "bg-muted-foreground/30 text-foreground" : "bg-primary text-primary-foreground")} aria-label={`${c.unread} unread`}>{c.unread}</span> : null}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={cn("min-w-0", !openId && "hidden lg:block")} aria-label="Chat">
        {openId ? (
          <OpenChat key={openId} id={openId} onBack={() => open(null)} onChanged={loadChats} onForward={setForwarding} />
        ) : (
          <div className="flex h-[min(44rem,calc(100dvh-9rem))] flex-col items-center justify-center rounded-2xl bg-zone px-6 text-center">
            <LuMessageSquarePlus className="size-8 text-muted-foreground" aria-hidden />
            <p className="mt-3 font-medium text-foreground">Pick a chat</p>
            <p className="mt-1 max-w-xs text-sm text-muted-foreground">Your chats with the people you work with at EduCraft, in one place.</p>
          </div>
        )}
      </section>

      <NewChatDialog
        mode={newOpen}
        canMakeChannels={canMakeChannels}
        onClose={() => setNewOpen(false)}
        onOpened={(id) => {
          setNewOpen(false);
          void loadChats();
          open(id);
        }}
      />
      <ForwardDialog message={forwarding} chats={(chats ?? []).filter((c) => !c.archived)} onClose={() => setForwarding(null)} />
    </div>
  );
}

function OpenChat({ id, onBack, onChanged, onForward }: { id: string; onBack: () => void; onChanged: () => void; onForward: (m: ChatItem) => void }) {
  const [header, setHeader] = React.useState<ChatHeader | null>(null);
  const [initial, setInitial] = React.useState<ChatState | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [info, setInfo] = React.useState(false);
  const endpoint = `/api/connect/conversations/${encodeURIComponent(id)}/messages`;

  const loadHeader = React.useCallback(async () => {
    try {
      setHeader(await api<ChatHeader>(`/api/connect/conversations/${encodeURIComponent(id)}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  React.useEffect(() => {
    void loadHeader();
    api<ChatState>(`${endpoint}?read=1`)
      .then((s) => {
        setInitial(s);
        onChanged();
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [endpoint, loadHeader, onChanged]);
  const soon = useDebounced(() => void loadHeader(), 600);
  useLive((e) => {
    if (e.t === "conv" && e.id === id) soon();
  });
  // "online" / "last seen" moves on by itself: look again every minute while the chat is open.
  React.useEffect(() => {
    const t = window.setInterval(() => document.visibilityState === "visible" && void loadHeader(), 60_000);
    return () => window.clearInterval(t);
  }, [loadHeader]);
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);

  async function settings(body: object) {
    setError(null);
    try {
      await api(`/api/connect/conversations/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
      await loadHeader();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (error && !header) {
    return (
      <div className="rounded-2xl bg-zone px-6 py-10 text-center">
        <p className="font-medium text-foreground">{error}</p>
        <button type="button" onClick={onBack} className="mt-4 h-11 rounded-full bg-card px-5 text-sm shadow-soft">Back to chats</button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <header className="flex min-h-14 items-center gap-2">
        <button type="button" onClick={onBack} aria-label="Back to chats" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-zone lg:hidden">
          <LuArrowLeft className="size-5" aria-hidden />
        </button>
        {header ? (
          <>
            <button type="button" onClick={() => header.kind !== "DIRECT" && setInfo(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <Avatar name={header.title} kind={header.kind} size="sm" />
              <span className="min-w-0">
                <span className="block truncate font-semibold text-foreground">{header.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {header.kind === "DIRECT" ? lastSeenLabel(header.otherLastSeenAt) || header.subtitle : header.members.map((m) => m.name).join(", ")}
                </span>
              </span>
            </button>
            {header.isMember ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="Chat options" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-zone hover:text-foreground">
                    <LuEllipsisVertical className="size-5" aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  {header.kind !== "DIRECT" ? <DropdownMenuItem onSelect={() => setInfo(true)} className="min-h-11">{header.kind === "CHANNEL" ? "Channel info" : "Group info"}</DropdownMenuItem> : null}
                  {header.muted ? (
                    <DropdownMenuItem onSelect={() => settings({ mute: "off" })} className="min-h-11">Unmute</DropdownMenuItem>
                  ) : (
                    <>
                      <DropdownMenuItem onSelect={() => settings({ mute: "8h" })} className="min-h-11">Mute for 8 hours</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => settings({ mute: "1w" })} className="min-h-11">Mute for a week</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => settings({ mute: "always" })} className="min-h-11">Mute always</DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => settings({ archived: !header.archived })} className="min-h-11 gap-2">
                    {header.archived ? <LuArchiveRestore className="size-4" aria-hidden /> : <LuArchive className="size-4" aria-hidden />}
                    {header.archived ? "Unarchive" : "Archive"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        ) : (
          <span className="flex-1 text-sm text-muted-foreground">Loading</span>
        )}
      </header>
      {error ? <p role="alert" className="px-1 text-sm text-danger">{error}</p> : null}
      {header && initial ? (
        <ChatView
          endpoint={endpoint}
          uploadEndpoint={`/api/connect/conversations/${encodeURIComponent(id)}/upload`}
          filesBase={`/api/connect/conversations/${encodeURIComponent(id)}/files`}
          fileKinds="connect"
          initial={initial}
          placeholder="Message"
          emptyHint={header.kind === "DIRECT" ? `Say hello to ${header.title.split(" ")[0]}.` : "No messages yet."}
          typingName={(by) => {
            const m = header.members.find((x) => x.userId === by && !x.me);
            return m ? m.name.split(" ")[0] : null;
          }}
          personal={header.isMember}
          readOnly={!header.isMember}
          onForward={onForward}
          cannotPostNote={header.canPost ? null : header.kind === "CHANNEL" || header.onlyAdminsPost ? "Only admins can post here." : "You can't send messages in this chat."}
        />
      ) : (
        <div className="flex h-[min(44rem,calc(100dvh-11rem))] items-center justify-center rounded-2xl bg-zone"><LuLoaderCircle className="size-5 animate-spin text-muted-foreground" aria-label="Loading" /></div>
      )}
      {header && header.kind !== "DIRECT" ? <GroupInfo open={info} onClose={() => setInfo(false)} header={header} conversationId={id} onChanged={() => (void loadHeader(), onChanged())} onLeft={onBack} /> : null}
    </div>
  );
}

function usePeople(open: boolean) {
  const [query, setQuery] = React.useState("");
  const [people, setPeople] = React.useState<Contact[] | null>(null);
  React.useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      api<{ contacts: Contact[] }>(`/api/connect/contacts?q=${encodeURIComponent(query)}`)
        .then((d) => setPeople(d.contacts))
        .catch(() => setPeople([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [open, query]);
  return { query, setQuery, people };
}

function PeopleList({ people, picked, onPick, multi }: { people: Contact[] | null; picked: Set<string>; onPick: (c: Contact) => void; multi?: boolean }) {
  if (people === null) return <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><LuLoaderCircle className="size-4 animate-spin" aria-hidden />Loading</p>;
  if (people.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Nobody you can message matches that.</p>;
  return (
    <ul className="max-h-[50dvh] overflow-y-auto">
      {people.map((c) => (
        <li key={c.userId}>
          <button type="button" onClick={() => onPick(c)} aria-pressed={multi ? picked.has(c.userId) : undefined} className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-zone">
            <Avatar name={c.name} kind="DIRECT" size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-foreground">{c.name}</span>
              <span className="block text-xs text-muted-foreground">{c.roleLabel}</span>
            </span>
            {multi ? <span className={cn("inline-flex size-6 items-center justify-center rounded-full", picked.has(c.userId) ? "bg-primary text-primary-foreground" : "bg-zone")}>{picked.has(c.userId) ? <LuCheck className="size-4" aria-hidden /> : null}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

function NewChatDialog({ mode, canMakeChannels, onClose, onOpened }: { mode: false | "direct" | "group"; canMakeChannels: boolean; onClose: () => void; onOpened: (id: string) => void }) {
  const { query, setQuery, people } = usePeople(Boolean(mode));
  const [picked, setPicked] = React.useState<Map<string, Contact>>(new Map());
  const [title, setTitle] = React.useState("");
  const [channel, setChannel] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!mode) (setPicked(new Map()), setTitle(""), setChannel(false), setError(null), setQuery(""));
  }, [mode, setQuery]);

  async function start(body: object) {
    setBusy(true);
    setError(null);
    try {
      onOpened((await api<{ id: string }>("/api/connect/chats", { method: "POST", body: JSON.stringify(body) })).id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const group = mode === "group";
  return (
    <Dialog open={Boolean(mode)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{group ? "New group" : "New chat"}</DialogTitle>
          <DialogDescription>{group ? "Name it and pick who's in it. You'll be its admin." : "Only the people you work with appear here."}</DialogDescription>
        </DialogHeader>
        {group ? (
          <div className="space-y-3">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Group name" maxLength={60} className={cn(fieldClasses, "h-12 px-4")} aria-label="Group name" />
            {canMakeChannels ? (
              <label className="flex min-h-11 items-center gap-3 text-sm text-foreground">
                <input type="checkbox" checked={channel} onChange={(e) => setChannel(e.target.checked)} className="size-5 accent-primary" />
                Only admins post (a channel for announcements)
              </label>
            ) : null}
            {picked.size ? (
              <ul className="flex flex-wrap gap-2">
                {[...picked.values()].map((c) => (
                  <li key={c.userId}>
                    <button type="button" onClick={() => setPicked((p) => (p.delete(c.userId), new Map(p)))} className="inline-flex h-8 items-center gap-1 rounded-full bg-primary/12 pl-3 pr-2 text-sm text-primary">
                      {c.name.split(" ")[0]}<LuX className="size-3.5" aria-label={`Remove ${c.name}`} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <label className="relative block">
          <span className="sr-only">Search people</span>
          <LuSearch className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or role" className={cn(fieldClasses, "h-12 rounded-full pl-11 pr-4")} />
        </label>
        <PeopleList
          people={people}
          multi={group}
          picked={new Set(picked.keys())}
          onPick={(c) => (group ? setPicked((p) => (p.has(c.userId) ? p.delete(c.userId) : p.set(c.userId, c), new Map(p))) : void start({ direct: c.userId }))}
        />
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {group ? (
          <button type="button" disabled={busy || picked.size === 0 || title.trim().length < 2} onClick={() => start({ group: { title, memberIds: [...picked.keys()], channel } })} className="h-12 w-full rounded-full bg-primary text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
            {busy ? "Making the group" : `Make the group${picked.size ? ` (${picked.size + 1} people)` : ""}`}
          </button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function GroupInfo({ open, onClose, header, conversationId, onChanged, onLeft }: { open: boolean; onClose: () => void; header: ChatHeader; conversationId: string; onChanged: () => void; onLeft: () => void }) {
  const confirm = useConfirm();
  const [title, setTitle] = React.useState(header.title);
  const [adding, setAdding] = React.useState(false);
  const { query, setQuery, people } = usePeople(open && adding);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => setTitle(header.title), [header.title]);

  async function change(group: object) {
    setError(null);
    try {
      await api(`/api/connect/conversations/${encodeURIComponent(conversationId)}`, { method: "PATCH", body: JSON.stringify({ group }) });
      onChanged();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  const memberIds = new Set(header.members.map((m) => m.userId));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && (onClose(), setAdding(false))}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{header.kind === "CHANNEL" ? "Channel info" : "Group info"}</DialogTitle>
          <DialogDescription>{header.builtIn ? "This group comes with your role. HQ keeps its members up to date." : `${header.members.length} people`}</DialogDescription>
        </DialogHeader>
        {header.canManage ? (
          <form onSubmit={(e) => (e.preventDefault(), void change({ action: "rename", title }))} className="flex gap-2">
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} aria-label="Group name" className={cn(fieldClasses, "h-12 flex-1 px-4")} />
            <button type="submit" disabled={title.trim() === header.title || title.trim().length < 2} className="h-12 rounded-full bg-card px-4 text-sm shadow-soft disabled:opacity-50">Rename</button>
          </form>
        ) : null}
        {header.canManage && header.kind === "GROUP" ? (
          <label className="flex min-h-11 items-center gap-3 text-sm text-foreground">
            <input type="checkbox" checked={header.onlyAdminsPost} onChange={(e) => void change({ action: "onlyAdminsPost", on: e.target.checked })} className="size-5 accent-primary" />
            Only admins can post
          </label>
        ) : null}

        {adding ? (
          <div className="space-y-2">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people to add" className={cn(fieldClasses, "h-12 rounded-full px-4")} aria-label="Search people to add" />
            <PeopleList people={people ? people.filter((p) => !memberIds.has(p.userId)) : null} picked={new Set()} onPick={(c) => void change({ action: "add", userIds: [c.userId] })} />
            <button type="button" onClick={() => setAdding(false)} className="h-11 w-full rounded-full bg-zone text-sm">Done</button>
          </div>
        ) : (
          <>
            {header.canManage ? <button type="button" onClick={() => setAdding(true)} className="h-11 w-full rounded-full bg-primary/12 text-sm font-medium text-primary">Add people</button> : null}
            <ul className="max-h-[45dvh] overflow-y-auto">
              {header.members.map((m) => (
                <li key={m.userId} className="flex min-h-14 items-center gap-3 px-1">
                  <Avatar name={m.name} kind="DIRECT" size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{m.name}</span>
                    <span className="block text-xs text-muted-foreground">{m.roleLabel}{m.admin ? " · Admin" : ""}</span>
                  </span>
                  {header.canManage && !m.me ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={`Options for ${m.name}`} className="inline-flex size-10 items-center justify-center rounded-full text-muted-foreground hover:bg-zone"><LuEllipsisVertical className="size-4" aria-hidden /></button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void change({ action: "admin", userId: m.userId, admin: !m.admin })} className="min-h-11">{m.admin ? "Stop being admin" : "Make admin"}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void change({ action: "remove", userId: m.userId })} className="min-h-11 text-danger focus:text-danger">Remove from group</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {header.isMember && !header.builtIn ? (
          <button
            type="button"
            onClick={async () => {
              if (!(await confirm({ title: "Leave this group?", description: "You stop getting its messages. An admin can add you back.", confirmLabel: "Leave", tone: "danger" }))) return;
              if (await change({ action: "leave" })) (onClose(), onLeft());
            }}
            className="h-11 w-full rounded-full text-sm font-medium text-danger hover:bg-danger/10"
          >
            Leave group
          </button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ForwardDialog({ message, chats, onClose }: { message: ChatItem | null; chats: ChatListItem[]; onClose: () => void }) {
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!message) (setPicked(new Set()), setError(null));
  }, [message]);
  async function send() {
    if (!message) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/connect/forward", { method: "POST", body: JSON.stringify({ messageId: message.id, to: [...picked] }) });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={Boolean(message)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Forward to</DialogTitle>
          <DialogDescription>Pick up to five chats.</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[50dvh] overflow-y-auto">
          {chats.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={picked.has(c.id)}
                onClick={() => setPicked((p) => (p.has(c.id) ? p.delete(c.id) : p.size < 5 && p.add(c.id), new Set(p)))}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-zone"
              >
                <Avatar name={c.title} kind={c.kind} size="sm" />
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">{c.title}</span>
                <span className={cn("inline-flex size-6 items-center justify-center rounded-full", picked.has(c.id) ? "bg-primary text-primary-foreground" : "bg-zone")}>{picked.has(c.id) ? <LuCheck className="size-4" aria-hidden /> : null}</span>
              </button>
            </li>
          ))}
        </ul>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        <button type="button" disabled={busy || picked.size === 0} onClick={() => void send()} className="h-12 w-full rounded-full bg-primary text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
          {busy ? "Forwarding" : "Forward"}
        </button>
      </DialogContent>
    </Dialog>
  );
}
