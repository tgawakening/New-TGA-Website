"use client";
import { useActionState, useState } from "react";
import { checkHandinLink, HANDIN_LINK_MAX } from "@/lib/classwork/handin-link";
import { submitTaskAnswer } from "@/app/seerah/classroom/tasks/actions";
import s from "@/components/indigo/classroom/classroom.module.css";
import t from "./tasks.module.css";
import { DirectUpload } from "../uploads/direct-upload";

export function TaskAnswerForm({ taskId, initialAnswer, initialLink, initialSubmittedAt, attachments }: { taskId: string; initialAnswer: string; initialLink: string; initialSubmittedAt: string | null; attachments: { id: string; filename: string }[] }) {
  const [state, action, pending] = useActionState(submitTaskAnswer, {});
  const [link, setLink] = useState(initialLink);
  const [hasFiles, setHasFiles] = useState(false);
  const [problem, setProblem] = useState("");
  const submittedAt = state.submittedAt || initialSubmittedAt;
  // Files and/or a Google Docs link; typed answers are no longer collected
  // (one handed in before still shows, read-only).
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    const checked = checkHandinLink(link);
    const message = !checked.ok ? checked.error : !checked.link && !hasFiles && !attachments.length ? "Add a file or paste a Google Docs link." : "";
    setProblem(message);
    if (message) event.preventDefault();
  };
  return <>
    {(problem || state.error) && <p role="alert">{problem || state.error}</p>}
    {state.submittedAt && <p role="status">Your answer was submitted.</p>}
    <div className={t.submissionStatus}><span className={submittedAt ? t.statusSubmitted : t.statusPending}>{submittedAt ? "Submitted" : "Not submitted"}</span>{submittedAt && <time dateTime={submittedAt}>{new Date(submittedAt).toUTCString()}</time>}</div>
    <form action={action} onSubmit={onSubmit} noValidate className={t.studentForm} aria-busy={pending}><h2>Your submission</h2><input type="hidden" name="taskId" value={taskId} />
      {initialAnswer && <div><strong>Your notes</strong><p className={t.answer}>{initialAnswer}</p></div>}
      <p>Upload your work, or share a Google Doc. You can do both.</p>
      <strong>Upload documents</strong>
      {attachments.length > 0 && <div><strong>Attached files</strong><ul>{attachments.map(file => <li key={file.id}><a href={`/api/sirah/tasks/attachments/${encodeURIComponent(file.id)}`}>{file.filename}</a></li>)}</ul></div>}
      <DirectUpload key={state.submittedAt || "initial"} purpose="task" scope={taskId} name="attachmentToken" multiple preview onChosenChange={setHasFiles} />
      <label>Paste a Google Docs link<input type="url" inputMode="url" name="link" maxLength={HANDIN_LINK_MAX} placeholder="https://docs.google.com/document/d/..." value={link} onChange={e => setLink(e.target.value)} aria-describedby={`share-${taskId}`} /></label>
      <p id={`share-${taskId}`}>In Google Docs, press <strong>Share</strong>, then under General access choose <strong>Anyone with the link</strong> and <strong>Viewer</strong>. If you do not, your teacher cannot open it.</p>
      <button type="submit" className={s.btnTeal} disabled={pending}>{pending ? "Submitting…" : submittedAt ? "Update submission" : "Submit answer"}</button>
    </form>
  </>;
}
