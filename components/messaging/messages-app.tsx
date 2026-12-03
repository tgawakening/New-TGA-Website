"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { BroadcastNote, Contact, ListSummary, MessagingWorkspace, Person, ThreadContext } from "./workspace-data";
import s from "./messages.module.css";

type Attachment = { id: string; filename: string; contentType: string; sizeBytes: string };
type Message = { id: string; conversationId: string; senderPrincipalId: string; sequence: string; body: string | null; createdAt: string; editedAt: string | null; deletedAt: string | null; attachments: Attachment[] };
type Pending = { clientMessageId: string; conversationId: string; body: string; attachments: Attachment[]; createdAt: string; state: "sending" | "failed"; serverId?: string };
type Upload = { localId: string; file: File; state: "uploading" | "ready" | "error"; id?: string; error?: string };
type Mode = { kind: "REMINDER" | "APPRECIATION"; taskId: string; requestKey: string };
type Filter = "all" | "unread" | "students" | "staff" | `cohort:${string}`;

const THREAD_POLL_MS = 10_000;
const LIST_POLL_MS = 15_000;
const CONTEXT_REFRESH_MS = 60_000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ACCEPT = ".pdf,.doc,.docx,.ppt,.pptx,.epub,.txt,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp";
const AVATAR = ["#8ad2c6", "#e3b07e", "#9fb6e0", "#c6a7e0"];
const ROLE_PILL: Record<MessagingWorkspace["viewer"]["role"], string> = { SUPER_ADMIN: "SUPER ADMIN", MANAGER: "MANAGER", TEACHER: "TEACHER", STUDENT: "STUDENT" };

const json = { "Content-Type": "application/json" };
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { ...json, ...init?.headers } });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

const initials = (name: string) => name.replace(/[()]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join("") || "?";
function avatarColor(seed: string) { let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AVATAR[h % AVATAR.length]; }
const firstName = (name: string) => name.split(/\s+/)[0] || name;
const seq = (value: string) => BigInt(value);
function formatSize(bytes: string | number) { const n = Number(bytes); return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`; }
function fileBadge(name: string, type: string) {
  const ext = name.split(".").pop()?.toUpperCase() ?? "";
  if (type.startsWith("image/")) return "IMG";
  return ["PDF", "DOC", "DOCX", "PPT", "PPTX", "TXT", "EPUB"].includes(ext) ? ext.slice(0, 4) : "FILE";
}
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shortDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
function dayDiff(date: Date) { const a = new Date(); a.setHours(0, 0, 0, 0); const b = new Date(date); b.setHours(0, 0, 0, 0); return Math.round((a.getTime() - b.getTime()) / 86_400_000); }
function listTime(iso: string) { const date = new Date(iso); const diff = dayDiff(date); return diff === 0 ? clock.format(date) : diff === 1 ? "Yest" : shortDay.format(date); }
function dayLabel(iso: string) { const diff = dayDiff(new Date(iso)); return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : longDay.format(new Date(iso)); }

function Avatar({ person, size }: { person: Person; size?: "sm" | "md" }) {
  return <div className={`${s.av} ${size === "sm" ? s.avSm : size === "md" ? s.avMd : ""}`} style={{ background: avatarColor(person.userId ?? person.name) }} aria-hidden="true">{initials(person.name)}</div>;
}

function useVisibleInterval(callback: () => void, ms: number, enabled = true) {
  const saved = useRef(callback);
  useEffect(() => { saved.current = callback; }, [callback]);
  useEffect(() => {
    if (!enabled) return;
    const tick = () => { if (document.visibilityState === "visible") saved.current(); };
    const timer = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [ms, enabled]);
}

export function MessagesApp({ data, workspaceLabel, progressBase, initialConversation }: { data: MessagingWorkspace; workspaceLabel: string; progressBase: string | null; initialConversation?: string | null }) {
  const router = useRouter();
  const { viewer } = data;
  const [list, setList] = useState<ListSummary[]>(data.initialList);
  const [provisional, setProvisional] = useState<Record<string, ThreadContext>>({});
  const contexts = useMemo(() => { const map = new Map<string, ThreadContext>(); for (const [id, ctx] of Object.entries(provisional)) map.set(id, ctx); for (const ctx of data.threads) map.set(ctx.id, ctx); return map; }, [data.threads, provisional]);
  const [activeId, setActiveId] = useState<string | null>(initialConversation && data.threads.some(thread => thread.id === initialConversation) ? initialConversation : null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [hasEarlier, setHasEarlier] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Pending[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [uploads, setUploads] = useState<Record<string, Upload[]>>({});
  const [modes, setModes] = useState<Record<string, Mode | null>>({});
  const [notice, setNotice] = useState("");
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const lastContextRefresh = useRef(0);
  const marking = useRef<Record<string, string>>({});

  const refreshContext = useCallback((force = false) => {
    if (!force && Date.now() - lastContextRefresh.current < CONTEXT_REFRESH_MS) return;
    lastContextRefresh.current = Date.now();
    router.refresh();
  }, [router]);

  // Desktop opens the most recent conversation, like the target; mobile starts on the list.
  useEffect(() => {
    if (activeId || !list.length || !window.matchMedia("(min-width: 821px)").matches) return;
    setActiveId(list[0].id);
    // Only on first render: later the user's own choice wins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (activeId) url.searchParams.set("c", activeId); else url.searchParams.delete("c");
    window.history.replaceState(window.history.state, "", url);
    setMenuOpen(false);
    setNotice("");
  }, [activeId]);

  const totalUnread = list.reduce((sum, item) => sum + item.unread, 0);
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = totalUnread ? `(${totalUnread}) ${base}` : base;
  }, [totalUnread]);

  /* ---------- list ---------- */
  const loadList = useCallback(async () => {
    try {
      const items: ListSummary[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 10; page++) {
        const result: { items: ListSummary[]; nextCursor: string | null } = await api(`/api/v1/conversations?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        items.push(...result.items);
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      setList(items);
      if (items.some(item => !contexts.has(item.id))) refreshContext();
    } catch { /* keep the last list until the next poll */ }
  }, [contexts, refreshContext]);
  useVisibleInterval(loadList, LIST_POLL_MS);
  useVisibleInterval(() => refreshContext(), CONTEXT_REFRESH_MS);

  const summaries = useMemo(() => new Map(list.map(item => [item.id, item])), [list]);
  const ordered = useMemo(() => {
    const ids = new Set(list.map(item => item.id));
    const extra = [...contexts.keys()].filter(id => !ids.has(id)).map(id => ({ id, lastReadSequence: "0", unread: 0, lastMessage: null }) as ListSummary);
    return [...list, ...extra].sort((a, b) => (b.lastMessage?.createdAt ?? "").localeCompare(a.lastMessage?.createdAt ?? ""));
  }, [list, contexts]);

  const cohorts = useMemo(() => [...new Map([...contexts.values()].map(ctx => [ctx.cohort, ctx.cohortLabel])).entries()], [contexts]);
  const needle = query.trim().toLowerCase();
  const matches = (person: Person, label: string) => !needle || person.name.toLowerCase().includes(needle) || (person.email ?? "").toLowerCase().includes(needle) || label.toLowerCase().includes(needle);
  const visible = ordered.filter(item => {
    const ctx = contexts.get(item.id);
    if (!ctx || !matches(ctx.counterpart, ctx.cohortLabel)) return false;
    if (filter === "unread") return item.unread > 0;
    if (filter === "students") return ctx.counterpart.kind === "STUDENT";
    if (filter === "staff") return ctx.counterpart.kind === "STAFF";
    if (filter.startsWith("cohort:")) return ctx.cohort === filter.slice(7);
    return true;
  });
  // Students see who they can write to; staff find students by searching.
  const people = data.contacts.filter(contact => !Object.values(provisional).some(ctx => ctx.cohort === contact.cohort && (ctx.counterpart.userId ?? "office") === (contact.person.userId ?? "office")))
    .filter(contact => (viewer.isStaff ? needle.length >= 2 : true) && matches(contact.person, contact.cohortLabel))
    .filter(contact => filter === "all" || (filter === "students" && contact.person.kind === "STUDENT") || (filter === "staff" && contact.person.kind === "STAFF") || filter === `cohort:${contact.cohort}`)
    .slice(0, 30);

  async function startConversation(contact: Contact) {
    try {
      const { id } = await api<{ id: string }>("/api/v1/conversations/direct", { method: "POST", body: JSON.stringify({ cohort: contact.cohort, studentId: contact.studentId, staffUserId: contact.staffUserId }) });
      if (!contexts.has(id)) setProvisional(current => ({ ...current, [id]: { id, cohort: contact.cohort, cohortLabel: contact.cohortLabel, counterpart: contact.person, progress: null, counterpartRead: "0", reminderTasks: [], appreciateTasks: [], reviewTaskId: null } }));
      setActiveId(id);
      setQuery("");
      refreshContext(true);
      void loadList();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not open the conversation."); }
  }

  /* ---------- thread ---------- */
  const active = activeId ? contexts.get(activeId) ?? null : null;
  const thread = useMemo(() => (activeId ? messages[activeId] ?? [] : []), [activeId, messages]);

  const merge = useCallback((conversationId: string, incoming: Message[]) => {
    if (!incoming.length) return;
    setMessages(current => {
      const byId = new Map((current[conversationId] ?? []).map(message => [message.id, message]));
      for (const message of incoming) byId.set(message.id, message);
      return { ...current, [conversationId]: [...byId.values()].sort((a, b) => (seq(a.sequence) < seq(b.sequence) ? -1 : 1)) };
    });
    const ids = new Set(incoming.map(message => message.id));
    setPending(current => current.filter(item => !(item.serverId && ids.has(item.serverId))));
  }, []);

  const loadNewer = useCallback(async (conversationId: string) => {
    const known = messages[conversationId];
    if (!known) return;
    let after = known.length ? known[known.length - 1].sequence : "0";
    try {
      for (let page = 0; page < 10; page++) {
        const result = await api<{ items: Message[]; hasMore: boolean }>(`/api/v1/conversations/${conversationId}/messages?after=${after}&limit=100`);
        merge(conversationId, result.items);
        if (!result.hasMore || !result.items.length) break;
        after = result.items[result.items.length - 1].sequence;
      }
    } catch { /* retried on the next poll */ }
  }, [messages, merge]);

  useEffect(() => {
    if (!activeId || messages[activeId]) return;
    let cancelled = false;
    setLoadingThread(true);
    api<{ items: Message[]; hasMore: boolean }>(`/api/v1/conversations/${activeId}/messages?limit=50`)
      .then(result => { if (cancelled) return; setMessages(current => ({ ...current, [activeId]: result.items })); setHasEarlier(current => ({ ...current, [activeId]: result.hasMore })); stickToBottom.current = true; })
      .catch(error => { if (!cancelled) setNotice(error instanceof Error ? error.message : "Could not load messages."); })
      .finally(() => { if (!cancelled) setLoadingThread(false); });
    return () => { cancelled = true; };
  }, [activeId, messages]);

  useVisibleInterval(() => { if (activeId) void loadNewer(activeId); }, THREAD_POLL_MS, Boolean(activeId));

  async function loadEarlier() {
    if (!activeId || !thread.length) return;
    const stream = streamRef.current;
    const height = stream?.scrollHeight ?? 0;
    try {
      const result = await api<{ items: Message[]; hasMore: boolean }>(`/api/v1/conversations/${activeId}/messages?before=${thread[0].sequence}&limit=50`);
      stickToBottom.current = false;
      merge(activeId, result.items);
      setHasEarlier(current => ({ ...current, [activeId]: result.hasMore }));
      requestAnimationFrame(() => { if (stream) stream.scrollTop = stream.scrollHeight - height; });
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not load earlier messages."); }
  }

  // Follow new messages only when the reader is already at the bottom: a jump
  // when a conversation opens, a smooth glide for messages arriving in it.
  const followed = useRef<string | null>(null);
  useEffect(() => {
    const stream = streamRef.current;
    if (!stream || !stickToBottom.current) return;
    const glide = followed.current === activeId && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    followed.current = activeId;
    stream.scrollTo({ top: stream.scrollHeight, behavior: glide ? "smooth" : "auto" });
  }, [thread, pending, activeId]);
  const onScroll = () => { const stream = streamRef.current; if (stream) stickToBottom.current = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80; };

  // Reading a visible thread advances the durable read position.
  const markRead = useCallback(() => {
    if (!activeId || document.visibilityState !== "visible") return;
    const latest = messages[activeId]?.at(-1)?.sequence;
    const summary = summaries.get(activeId);
    if (!latest || (summary && seq(latest) <= seq(summary.lastReadSequence)) || marking.current[activeId] === latest) return;
    marking.current[activeId] = latest;
    api(`/api/v1/conversations/${activeId}/read`, { method: "POST", body: JSON.stringify({ sequence: latest }) })
      .then(() => setList(current => current.map(item => (item.id === activeId ? { ...item, lastReadSequence: latest, unread: 0 } : item))))
      .catch(() => { delete marking.current[activeId]; });
  }, [activeId, messages, summaries]);
  useEffect(() => { markRead(); }, [markRead]);
  useEffect(() => { document.addEventListener("visibilitychange", markRead); return () => document.removeEventListener("visibilitychange", markRead); }, [markRead]);

  // A reply from the other person means they have seen everything before it.
  const counterpartRead = useMemo(() => {
    if (!active) return BigInt(0);
    let read = seq(active.counterpartRead);
    for (const message of thread) if (message.senderPrincipalId !== viewer.principalId && seq(message.sequence) > read) read = seq(message.sequence);
    return read;
  }, [active, thread, viewer.principalId]);

  /* ---------- composer ---------- */
  const draft = activeId ? drafts[activeId] ?? "" : "";
  const files = activeId ? uploads[activeId] ?? [] : [];
  const mode = activeId ? modes[activeId] ?? null : null;
  const setDraft = (value: string) => activeId && setDrafts(current => ({ ...current, [activeId]: value }));
  const setFiles = (conversationId: string, update: (files: Upload[]) => Upload[]) => setUploads(current => ({ ...current, [conversationId]: update(current[conversationId] ?? []) }));
  useEffect(() => { const input = inputRef.current; if (input) { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight, 140)}px`; } }, [draft, activeId]);

  async function uploadFile(conversationId: string, file: File) {
    const localId = crypto.randomUUID();
    const fail = (error: string) => setFiles(conversationId, list => list.map(item => (item.localId === localId ? { ...item, state: "error", error } : item)));
    setFiles(conversationId, list => [...list, { localId, file, state: "uploading" }]);
    if (file.size > MAX_FILE_BYTES) return fail("Over 20 MB");
    if (!file.size) return fail("Empty file");
    try {
      const { id, uploadUrl } = await api<{ id: string; uploadUrl: string }>("/api/v1/attachments/uploads", { method: "POST", body: JSON.stringify({ conversationId, filename: file.name, contentType: file.type || "application/octet-stream", size: file.size }) });
      const put = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      if (!put.ok) throw new Error("Upload failed");
      await api(`/api/v1/attachments/${id}/complete`, { method: "POST", body: "{}" });
      setFiles(conversationId, list => list.map(item => (item.localId === localId ? { ...item, state: "ready", id } : item)));
    } catch (error) { fail(error instanceof Error && error.message.length < 70 ? error.message : "Upload failed"); }
  }
  function pickFiles(list: FileList | null) {
    if (!activeId || !list) return;
    for (const file of [...list].slice(0, Math.max(0, 10 - files.length))) void uploadFile(activeId, file);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function deliver(item: Pending, attachmentIds: string[]) {
    setPending(current => current.map(entry => (entry.clientMessageId === item.clientMessageId ? { ...entry, state: "sending" } : entry)));
    try {
      const result = await api<{ id: string }>(`/api/v1/conversations/${item.conversationId}/messages`, { method: "POST", body: JSON.stringify({ clientMessageId: item.clientMessageId, body: item.body, ...(attachmentIds.length ? { attachmentIds } : {}) }) });
      setPending(current => current.map(entry => (entry.clientMessageId === item.clientMessageId ? { ...entry, serverId: result.id } : entry)));
      await loadNewer(item.conversationId);
      void loadList();
    } catch (error) {
      setPending(current => current.map(entry => (entry.clientMessageId === item.clientMessageId ? { ...entry, state: "failed" } : entry)));
      setNotice(error instanceof Error ? error.message : "Message not sent.");
    }
  }
  const retryIds = useRef<Record<string, string[]>>({});

  async function send() {
    if (!activeId || !active) return;
    const body = draft.trim();
    if (mode) return sendBroadcast(body);
    const ready = files.filter(file => file.state === "ready");
    if ((!body && !ready.length) || files.some(file => file.state === "uploading")) return;
    const item: Pending = { clientMessageId: crypto.randomUUID(), conversationId: activeId, body, createdAt: new Date().toISOString(), state: "sending", attachments: ready.map(file => ({ id: file.id!, filename: file.file.name, contentType: file.file.type, sizeBytes: String(file.file.size) })) };
    retryIds.current[item.clientMessageId] = ready.map(file => file.id!);
    setPending(current => [...current, item]);
    setDraft("");
    setFiles(activeId, () => []);
    setNotice("");
    stickToBottom.current = true;
    await deliver(item, retryIds.current[item.clientMessageId]);
  }

  async function sendBroadcast(body: string) {
    if (!activeId || !active || !mode || !body || !active.counterpart.userId || sendingBroadcast) return;
    setSendingBroadcast(true);
    setNotice("");
    try {
      const result = await api<{ sent: number; skipped: number }>("/api/v1/message-broadcasts", { method: "POST", body: JSON.stringify({ requestKey: mode.requestKey, kind: mode.kind, cohort: active.cohort, taskId: mode.taskId, studentIds: [active.counterpart.userId], body }) });
      if (!result.sent) setNotice(mode.kind === "REMINDER" ? `${firstName(active.counterpart.name)} has already submitted this task, so no reminder was sent.` : `${firstName(active.counterpart.name)} hasn't submitted this task yet, so no appreciation was sent.`);
      setModes(current => ({ ...current, [activeId]: null }));
      setDraft("");
      stickToBottom.current = true;
      await loadNewer(activeId);
      void loadList();
      refreshContext(true);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not send."); }
    finally { setSendingBroadcast(false); }
  }

  function quick(kind: Mode["kind"]) {
    if (!activeId || !active) return;
    const tasks = kind === "REMINDER" ? active.reminderTasks : active.appreciateTasks;
    if (!tasks.length) return;
    if (mode?.kind === kind) { setModes(current => ({ ...current, [activeId]: null })); return; }
    setModes(current => ({ ...current, [activeId]: { kind, taskId: tasks[0].id, requestKey: crypto.randomUUID() } }));
    setDraft(template(kind, active, tasks[0].title));
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  function chooseTask(taskId: string) {
    if (!activeId || !active || !mode) return;
    const tasks = mode.kind === "REMINDER" ? active.reminderTasks : active.appreciateTasks;
    const previous = tasks.find(task => task.id === mode.taskId)?.title;
    const next = tasks.find(task => task.id === taskId)?.title ?? "";
    setModes(current => ({ ...current, [activeId]: { ...mode, taskId, requestKey: crypto.randomUUID() } }));
    if (previous && draft.includes(previous)) setDraft(draft.replace(previous, next));
  }
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } };

  const threadPending = pending.filter(item => item.conversationId === activeId && !(item.serverId && thread.some(message => message.id === item.serverId)));
  const canSend = Boolean(active) && !sendingBroadcast && (mode ? Boolean(draft.trim()) : (Boolean(draft.trim()) || files.some(file => file.state === "ready")) && !files.some(file => file.state === "uploading"));
  const staffView = viewer.isStaff && active?.counterpart.kind === "STUDENT";
  const progressHref = staffView && progressBase && active?.counterpart.userId ? `${progressBase}?cohort=${encodeURIComponent(active.cohort)}&student=${encodeURIComponent(active.counterpart.userId)}` : null;
  const reviewHref = staffView && progressBase && active?.reviewTaskId ? `${progressBase}?cohort=${encodeURIComponent(active.cohort)}&task=${encodeURIComponent(active.reviewTaskId)}` : null;

  function subline(item: ListSummary) {
    const last = item.lastMessage;
    if (!last) return "No messages yet";
    if (last.deletedAt) return "Message deleted";
    const note = data.broadcasts[last.id];
    const mine = last.senderPrincipalId === viewer.principalId;
    if (note) return note.kind === "REMINDER" ? `Reminder ${mine ? "sent" : "received"}${note.taskTitle ? ` · ${note.taskTitle} not submitted` : ""}` : `Appreciation ${mine ? "sent" : "received"} · ${last.body ?? ""}`;
    const body = last.body?.trim() || "Attachment";
    return mine ? `You: ${body}` : body;
  }
  const cohortLine = (ctx: ThreadContext) => (ctx.counterpart.kind === "STAFF" ? `Staff · ${ctx.counterpart.label}` : ctx.progress ? `${ctx.cohortLabel} · ${ctx.progress.total ? `${ctx.progress.percent}% done` : "No tasks yet"}` : ctx.cohortLabel);

  /* ---------- render ---------- */
  const view = activeId ? "thread" : "list";
  return (
    <div className={s.root}>
      <div className={s.top}>
        <div className={s.brand}>
          <div className={s.logo} aria-hidden="true">T</div>
          <div><h1>Messages</h1><div className={s.brandSub}>{workspaceLabel}</div></div>
        </div>
        <div className={s.me}><span className={s.meEmail}>{viewer.email}</span> <span className={s.pill}>{ROLE_PILL[viewer.role]}</span></div>
      </div>

      <div className={s.app} data-view={view}>
        {/* LEFT: conversations */}
        <section className={`${s.col} ${s.listCol}`} aria-label="Conversations">
          <div className={s.lhead}>
            <h2>Conversations{totalUnread ? <span className={s.srOnly}>, {totalUnread} unread</span> : null}</h2>
            <input className={s.search} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={viewer.isStaff ? "Search students or staff…" : "Search your teachers…"} aria-label="Search conversations" />
            <div className={s.chips} role="group" aria-label="Filter conversations">
              {([["all", "All"], ["unread", "Unread"], ["students", "Students"], ["staff", "Staff"]] as const).map(([key, label]) => (
                <button key={key} type="button" className={`${s.chip} ${filter === key ? s.chipOn : ""}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
              ))}
              {cohorts.map(([cohort, label]) => (
                <button key={cohort} type="button" className={`${s.chip} ${filter === `cohort:${cohort}` ? s.chipOn : ""}`} aria-pressed={filter === `cohort:${cohort}`} onClick={() => setFilter(`cohort:${cohort}`)}>{label}</button>
              ))}
            </div>
          </div>
          <div className={s.list}>
            {visible.map(item => {
              const ctx = contexts.get(item.id)!;
              const isActive = item.id === activeId;
              return (
                <button key={item.id} type="button" className={`${s.conv} ${isActive ? s.convActive : ""}`} aria-current={isActive ? "true" : undefined} onClick={() => setActiveId(item.id)}>
                  <Avatar person={ctx.counterpart} />
                  <div className={s.cMain}>
                    <div className={s.cTop}><span className={s.cName}>{ctx.counterpart.name}</span>{item.lastMessage ? <span className={s.cTime} suppressHydrationWarning>{listTime(item.lastMessage.createdAt)}</span> : null}</div>
                    <div className={`${s.cSub} ${item.unread ? s.cSubUnread : ""}`}>{subline(item)}</div>
                    <div className={s.cCohort}>{cohortLine(ctx)}</div>
                  </div>
                  {item.unread ? <div className={s.unread} aria-label={`${item.unread} unread`}>{item.unread > 99 ? "99+" : item.unread}</div> : null}
                </button>
              );
            })}
            {!visible.length && !people.length ? (
              <p className={s.listEmpty}>{needle || filter !== "all" ? "No conversations match." : viewer.isStaff ? "No conversations yet. Search for a student to start one." : "No conversations yet."}</p>
            ) : null}
            {people.length ? <>
              <div className={s.listLabel}>{viewer.isStaff ? "Start a conversation" : "Message your teachers"}</div>
              {people.map(contact => (
                <button key={contact.key} type="button" className={s.conv} onClick={() => void startConversation(contact)}>
                  <Avatar person={contact.person} />
                  <div className={s.cMain}>
                    <div className={s.cTop}><span className={s.cName}>{contact.person.name}</span><span className={s.newTag}>New</span></div>
                    <div className={s.cSub}>{contact.person.email ?? "Questions about your enrolment or the course"}</div>
                    <div className={s.cCohort}>{contact.person.kind === "STAFF" ? `Staff · ${contact.person.label}` : contact.cohortLabel}</div>
                  </div>
                </button>
              ))}
            </> : null}
          </div>
        </section>

        {/* RIGHT: thread */}
        <section className={`${s.col} ${s.threadCol}`} aria-label={active ? `Conversation with ${active.counterpart.name}` : "Conversation"}>
          {!active ? (
            <div className={s.emptyThread}><strong>Select a conversation</strong>Choose someone on the left to read and reply.</div>
          ) : <>
            <div className={s.thead}>
              <div className={s.who}>
                <button type="button" className={s.back} onClick={() => setActiveId(null)} aria-label="Back to conversations">←</button>
                <Avatar person={active.counterpart} size="md" />
                <div>
                  <div className={s.nm}>{active.counterpart.name}</div>
                  <div className={s.mt}><span className={s.dot} aria-hidden="true" />{[active.counterpart.email ?? active.counterpart.label, active.cohortLabel].join(" · ")}</div>
                </div>
              </div>
              <div className={s.thactions}>
                {progressHref ? <a className={`${s.ghost} ${s.wideOnly}`} href={progressHref}>View progress</a> : null}
                <button type="button" className={s.ghost} aria-label="More options" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>⋯</button>
                {menuOpen ? (
                  <div className={s.menu} role="menu">
                    {progressHref ? <button type="button" role="menuitem" onClick={() => { window.location.href = progressHref; }}>View progress</button> : null}
                    {active.counterpart.email ? <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(active.counterpart.email!); setMenuOpen(false); setNotice("Email address copied."); }}>Copy email address</button> : null}
                    <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void loadNewer(active.id); refreshContext(true); }}>Refresh conversation</button>
                  </div>
                ) : null}
              </div>
            </div>

            <div className={s.stream} ref={streamRef} onScroll={onScroll} aria-live="polite" aria-relevant="additions">
              {hasEarlier[active.id] ? <button type="button" className={`${s.ghost} ${s.earlier}`} onClick={() => void loadEarlier()}>Load earlier messages</button> : null}
              {loadingThread && !thread.length ? <p className={s.daysep}>Loading…</p> : null}
              {!loadingThread && !thread.length && !threadPending.length ? (
                <div className={s.streamEmpty}><strong>Start the conversation</strong>Messages are private between you and {active.counterpart.name}{viewer.isStaff ? "" : ", and only shared with the Sīrah team when needed"}.</div>
              ) : null}
              {thread.map((message, index) => {
                const mine = message.senderPrincipalId === viewer.principalId;
                const showDay = index === 0 || dayLabel(thread[index - 1].createdAt) !== dayLabel(message.createdAt);
                const note: BroadcastNote | undefined = data.broadcasts[message.id];
                return (
                  <FragmentRow key={message.id} day={showDay ? dayLabel(message.createdAt) : null}>
                    {note ? (
                      <div className={s.sys}>
                        {note.kind === "REMINDER" ? "Reminder" : "Appreciation"} from <b>{mine ? "you" : active.counterpart.name}</b>
                        {note.taskTitle ? (note.kind === "REMINDER" ? <> · Task “{note.taskTitle}” is not submitted yet</> : <> · Task “{note.taskTitle}” submitted</>) : null}
                      </div>
                    ) : null}
                    <div className={`${s.row} ${mine ? s.mine : s.them}`}>
                      {mine ? null : <Avatar person={active.counterpart} size="sm" />}
                      <div>
                        <div className={`${s.bub} ${message.deletedAt ? s.deleted : ""}`}>
                          {message.deletedAt ? "Message deleted" : message.body}
                          {message.deletedAt ? null : message.attachments.map(file => (
                            <a key={file.id} className={s.att} href={`/api/v1/attachments/${file.id}`} target="_blank" rel="noopener noreferrer">
                              <span className={s.ic}>{fileBadge(file.filename, file.contentType)}</span> {file.filename} · {formatSize(file.sizeBytes)}
                            </a>
                          ))}
                        </div>
                        <span className={s.meta} suppressHydrationWarning>
                          {clock.format(new Date(message.createdAt))}{message.editedAt && !message.deletedAt ? " · edited" : ""}
                          {mine ? (seq(message.sequence) <= counterpartRead ? <> <span className={s.tick} aria-label="Seen">✓✓</span></> : <> <span className={s.tickSent} aria-label="Sent">✓</span></>) : null}
                        </span>
                      </div>
                    </div>
                  </FragmentRow>
                );
              })}
              {threadPending.map(item => (
                <div key={item.clientMessageId} className={`${s.row} ${s.mine}`}>
                  <div>
                    <div className={s.bub}>
                      {item.body}
                      {item.attachments.map(file => <span key={file.id} className={s.att}><span className={s.ic}>{fileBadge(file.filename, file.contentType)}</span> {file.filename} · {formatSize(file.sizeBytes)}</span>)}
                    </div>
                    <span className={s.meta}>
                      {item.state === "failed" ? <><span className={s.failed}>Not sent</span><button type="button" className={s.retry} onClick={() => void deliver(item, retryIds.current[item.clientMessageId] ?? [])}>Retry</button></> : "Sending…"}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {staffView ? (
              <div className={s.quick}>
                <button type="button" className={`${s.qbtn} ${mode?.kind === "REMINDER" ? s.qbtnOn : ""}`} disabled={!active.reminderTasks.length} title={active.reminderTasks.length ? undefined : "Every available task is submitted"} onClick={() => quick("REMINDER")}><span aria-hidden="true">⏰</span> Send reminder</button>
                <button type="button" className={`${s.qbtn} ${mode?.kind === "APPRECIATION" ? s.qbtnOn : ""}`} disabled={!active.appreciateTasks.length} title={active.appreciateTasks.length ? undefined : "No submitted tasks yet"} onClick={() => quick("APPRECIATION")}><span aria-hidden="true">🎉</span> Appreciate</button>
                {reviewHref ? <a className={s.qbtn} href={reviewHref}><span aria-hidden="true">📄</span> Review submission</a> : <button type="button" className={s.qbtn} disabled title="No submissions yet"><span aria-hidden="true">📄</span> Review submission</button>}
              </div>
            ) : null}
            {mode ? (
              <div className={s.mode}>
                <span>{mode.kind === "REMINDER" ? "Reminder about" : "Appreciation for"}</span>
                <select value={mode.taskId} onChange={event => chooseTask(event.target.value)} aria-label="Task">
                  {(mode.kind === "REMINDER" ? active.reminderTasks : active.appreciateTasks).map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
                </select>
                <button type="button" className={s.modeClose} aria-label="Cancel" onClick={() => { setModes(current => ({ ...current, [active.id]: null })); setDraft(""); }}>×</button>
              </div>
            ) : null}
            {notice ? <p className={s.notice} role="status">{notice}</p> : null}
            {files.length ? (
              <div className={s.files}>
                {files.map(file => (
                  <span key={file.localId} className={`${s.fileChip} ${file.state === "error" ? s.fileError : ""}`}>
                    <span className={s.ic} style={{ width: 20, height: 20, fontSize: 9 }}>{fileBadge(file.file.name, file.file.type)}</span>
                    <span>{file.file.name}</span>
                    <small>{file.state === "uploading" ? "Uploading…" : file.state === "error" ? file.error : formatSize(file.file.size)}</small>
                    <button type="button" aria-label={`Remove ${file.file.name}`} onClick={() => setFiles(active.id, list => list.filter(item => item.localId !== file.localId))}>×</button>
                  </span>
                ))}
              </div>
            ) : null}
            <div className={s.composer}>
              <input ref={fileRef} type="file" hidden multiple accept={ACCEPT} onChange={event => pickFiles(event.target.files)} />
              <button type="button" className={s.attbtn} aria-label="Attach a file" disabled={Boolean(mode) || files.length >= 10} onClick={() => fileRef.current?.click()}>＋</button>
              <textarea ref={inputRef} className={s.cin} rows={1} value={draft} maxLength={20000} onChange={event => setDraft(event.target.value)} onKeyDown={onKey} placeholder="Write a message…" aria-label="Message" />
              <button type="button" className={s.send} disabled={!canSend} onClick={() => void send()}>{sendingBroadcast ? "Sending…" : "Send"}</button>
            </div>
          </>}
        </section>
      </div>
    </div>
  );
}

function FragmentRow({ day, children }: { day: string | null; children: ReactNode }) {
  return <>{day ? <div className={s.daysep} suppressHydrationWarning>{day}</div> : null}{children}</>;
}

function template(kind: Mode["kind"], ctx: ThreadContext, task: string) {
  const name = firstName(ctx.counterpart.name);
  return kind === "REMINDER"
    ? `Assalamu alaykum ${name}, a gentle reminder that “${task}” hasn't been submitted yet. Let me know if anything in the notes is unclear.`
    : `Mashallah ${name}, thank you for submitting “${task}”. Great work, keep it up!`;
}
