"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { UPLOAD_MAX_BYTES, uploadFileProblem, uploadFileType, type UploadPurpose } from "@/lib/sirah/direct-upload-policy";
import styles from "./direct-upload.module.css";

type Item = { id: string; file: File; status: "uploading" | "done" | "error" | "cancelled"; progress: number; token?: string; error?: string };
/** onChosenChange: told whether any file is currently chosen (uploading, done
 * or failed), e.g. to enable a submit button; the submit guard below still
 * holds the form until every upload is done. preview: a drop zone, and each
 * chosen file shown as a card (a thumbnail for a photo, a type icon for a PDF
 * or document) with its own Remove button. thumbnail: the plain picker with
 * the same thumbnail / PDF icon beside the chosen file, and "Replace file"
 * once one is chosen (a payment receipt). onFileChange: told the uploaded
 * file (or null), so a form can still show it after submitting. Display
 * only: the type and size checks are the same in every mode. */
export function DirectUpload({ purpose, scope, name = "uploadToken", multiple = false, required = false, preview = false, thumbnail = false, onScope, onChosenChange, onFileChange }: { purpose: UploadPurpose; scope: string; name?: string; multiple?: boolean; required?: boolean; preview?: boolean; thumbnail?: boolean; onScope?: (scope: string) => void; onChosenChange?: (chosen: boolean) => void; onFileChange?: (file: File | null) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  useEffect(() => { onChosenChange?.(items.length > 0); }, [items, onChosenChange]);
  const uploaded = items.find(item => item.status === "done")?.file ?? null;
  useEffect(() => { onFileChange?.(uploaded); }, [uploaded, onFileChange]);
  const [message, setMessage] = useState("");
  const requests = useRef(new Map<string, XMLHttpRequest>());
  const attempts = useRef(new Map<string, string>());
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<Item[]>([]); current.current = items;
  useEffect(() => { const active = requests.current; return () => { for (const request of active.values()) request.abort(); }; }, []);
  useEffect(() => {
    const form = root.current?.closest("form"); if (!form) return;
    const guard = (event: SubmitEvent) => {
      const list = current.current;
      if (list.some(item => item.status !== "done") || (required && !list.some(item => item.status === "done"))) {
        event.preventDefault(); event.stopImmediatePropagation();
        setMessage(list.some(item => item.status === "uploading") ? "Wait for the upload to finish." : required && list.length === 0 && ["registration", "evidence", "legacy-evidence"].includes(purpose) ? "Please attach your payment receipt to continue." : "Complete or remove each upload before continuing.");
      }
    };
    form.addEventListener("submit", guard, true); return () => form.removeEventListener("submit", guard, true);
  }, [required, purpose]);
  function update(id: string, patch: Partial<Item>) { setItems(list => list.map(item => item.id === id ? { ...item, ...patch } : item)); }
  async function start(item: Item) {
    const attempt = crypto.randomUUID();
    attempts.current.set(item.id, attempt);
    update(item.id, { status: "uploading", progress: 0, error: undefined, token: undefined });
    try {
      const response = await fetch("/api/sirah/direct-upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose, scope, filename: item.file.name, size: item.file.size }) });
      const result = await response.json();
      if (!response.ok || !result.url || !result.token) throw new Error("Could not start upload. Tap retry.");
      if (attempts.current.get(item.id) !== attempt) return;
      const xhr = new XMLHttpRequest(); requests.current.set(item.id, xhr); xhr.open("PUT", result.url);
      xhr.upload.onprogress = event => { if (event.lengthComputable) update(item.id, { progress: Math.round(event.loaded * 100 / event.total) }); };
      xhr.onload = () => { void (async () => {
        if (attempts.current.get(item.id) !== attempt) return;
        requests.current.delete(item.id);
        if (xhr.status < 200 || xhr.status >= 300) { update(item.id, { status: "error", error: "Upload failed - tap retry." }); return; }
        try {
          const completed = await fetch("/api/sirah/direct-upload/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose, scope, token: result.token }) });
          const detail = await completed.json();
          if (attempts.current.get(item.id) !== attempt) return;
          if (!completed.ok) { update(item.id, { status: "error", error: detail.error || "Upload failed - tap retry." }); return; }
          update(item.id, { status: "done", progress: 100, token: result.token });
        } catch { if (attempts.current.get(item.id) === attempt) update(item.id, { status: "error", error: "Upload failed - tap retry." }); }
      })(); };
      xhr.onerror = () => { if (attempts.current.get(item.id) !== attempt) return; requests.current.delete(item.id); update(item.id, { status: "error", error: "Upload failed — tap retry." }); };
      xhr.onabort = () => { if (attempts.current.get(item.id) !== attempt) return; requests.current.delete(item.id); update(item.id, { status: "cancelled", error: "Upload cancelled." }); };
      xhr.send(item.file);
    } catch { if (attempts.current.get(item.id) === attempt) update(item.id, { status: "error", error: "Upload failed - tap retry." }); }
  }
  function cancel(id: string) { attempts.current.delete(id); requests.current.get(id)?.abort(); requests.current.delete(id); }
  function remove(id: string) { cancel(id); const next = current.current.filter(entry => entry.id !== id); current.current = next; setItems(next); setMessage(""); }
  function choose(files: FileList | null) {
    if (!files?.length) return;
    setMessage(""); onScope?.(scope);
    const selected = Array.from(files).slice(0, multiple ? Math.max(0, 5 - current.current.length) : 1);
    if (!multiple) { attempts.current.clear(); for (const request of requests.current.values()) request.abort(); requests.current.clear(); }
    const added = selected.map(file => { const error = uploadFileProblem(purpose, file.name, file.size); return { id: crypto.randomUUID(), file, status: error ? "error" as const : "uploading" as const, progress: 0, error }; });
    const next = multiple ? [...current.current, ...added] : added;
    current.current = next; setItems(next);
    if (files.length > selected.length) setMessage("You can add up to 5 files.");
    for (const item of added) if (!item.error) void start(item);
  }
  const accept = purpose === "resource" ? ".pdf,.ppt,.pptx" : purpose === "agreement" ? ".pdf" : purpose === "admin-evidence" ? ".jpg,.jpeg,.png,.pdf" : (purpose === "task" || purpose === "note") ? ".jpg,.jpeg,.png,.webp,.heic,.heif,.pdf,.doc,.docx" : ".jpg,.jpeg,.png,.webp,.pdf";
  const limit = `Maximum ${UPLOAD_MAX_BYTES[purpose] / 1024 / 1024} MB per file${multiple ? "; up to 5 files" : ""}.`;
  if (preview) {
    const full = multiple && items.length >= 5;
    return <div ref={root} className={styles.root}>
      <div
        className={`${styles.drop} ${dragging ? styles.dropActive : ""}`}
        onDragOver={event => { if (!full && event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={event => { event.preventDefault(); setDragging(false); if (!full) choose(event.dataTransfer.files); }}
      >
        <UploadGlyph />
        <p className={styles.dropTitle}>{full ? "You have added 5 files" : <>Drag files here, or <label className={styles.dropPick}>choose files<input type="file" accept={accept} multiple={multiple} onChange={event => { choose(event.currentTarget.files); event.currentTarget.value = ""; }} /></label></>}</p>
        <small>Photo, PDF or Word document. {limit}</small>
      </div>
      {items.length > 0 && <ul className={styles.cards} aria-label="Files to hand in">
        {items.map(item => <li key={item.id} className={`${styles.card} ${item.status === "error" || item.status === "cancelled" ? styles.cardError : ""}`}>
          <FileThumb file={item.file} />
          <div className={styles.cardBody}>
            <span className={styles.filename} title={item.file.name}>{item.file.name}</span>
            <span className={styles.cardMeta}>
              {item.status === "uploading" && <><progress max={100} value={item.progress} aria-label={`Uploading ${item.file.name}`} /> {item.progress}%</>}
              {item.status === "done" && <>{sizeLabel(item.file.size)} · Ready<input type="hidden" name={name} value={item.token} /></>}
              {(item.status === "error" || item.status === "cancelled") && <span role="alert">{item.error}</span>}
            </span>
          </div>
          <div className={styles.cardActions}>
            {(item.status === "error" || item.status === "cancelled") && !uploadFileProblem(purpose, item.file.name, item.file.size) && <button type="button" onClick={() => void start(item)}>Retry</button>}
            <button type="button" onClick={() => remove(item.id)} aria-label={`Remove ${item.file.name}`}>Remove</button>
          </div>
        </li>)}
      </ul>}
      {message && <p role="alert">{message}</p>}
    </div>;
  }
  return <div ref={root} className={styles.root}>
    <label className={styles.choose}>{multiple ? "Add files" : thumbnail && items.length ? "Replace file" : "Choose file"}<input type="file" accept={accept} multiple={multiple} onChange={event => { choose(event.currentTarget.files); event.currentTarget.value = ""; }} /></label>
    <small>{limit}</small>
    {items.map(item => <div key={item.id} className={styles.item}>
      {thumbnail && <FileThumb file={item.file} />}
      <span className={styles.filename}>{item.file.name}</span>
      {item.status === "uploading" && <><progress max={100} value={item.progress} aria-label={`Uploading ${item.file.name}`} /><span>{item.progress}%</span><button type="button" onClick={() => { attempts.current.delete(item.id); requests.current.get(item.id)?.abort(); requests.current.delete(item.id); update(item.id, { status: "cancelled", error: "Upload cancelled." }); }}>Cancel</button></>}
      {item.status === "done" && <><span>Uploaded</span><input type="hidden" name={name} value={item.token} /></>}
      {(item.status === "error" || item.status === "cancelled") && <><span role="alert">{item.error}</span>{!uploadFileProblem(purpose, item.file.name, item.file.size) && <button type="button" onClick={() => void start(item)}>Retry</button>}</>}
      {item.status !== "uploading" && <button type="button" onClick={() => setItems(list => list.filter(entry => entry.id !== item.id))}>Remove</button>}
    </div>)}
    {message && <p role="alert">{message}</p>}
  </div>;
}

const sizeLabel = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Browsers can draw these from a local file; HEIC/HEIF usually cannot. */
const PREVIEWABLE = new Set(["image/jpeg", "image/png", "image/webp"]);

/** A chosen receipt as the upload shows it: thumbnail or PDF icon, name. */
export function UploadedFilePreview({ file, note }: { file: File; note?: string }) {
  return <div className={styles.item}>
    <FileThumb file={file} />
    <span className={styles.filename}>{file.name}{note ? <><br /><small>{note}</small></> : null}</span>
  </div>;
}

/** A photo's thumbnail (a local object URL, freed when the card goes), or an
 * icon for a PDF or document. */
function FileThumb({ file }: { file: File }) {
  const type = uploadFileType(file.name);
  const attach = useCallback((img: HTMLImageElement | null) => {
    if (!img) return;
    const url = URL.createObjectURL(file);
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element -- a local blob: preview, never optimised
  if (PREVIEWABLE.has(type)) return <img ref={attach} alt="" className={styles.thumb} />;
  const kind = type === "application/pdf" ? "PDF" : type.startsWith("image/") ? "IMG" : "DOC";
  return <span className={`${styles.thumb} ${styles.fileIcon}`} data-kind={kind} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6" /></svg>
    <span>{kind}</span>
  </span>;
}

function UploadGlyph() {
  return <svg className={styles.dropIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>;
}
