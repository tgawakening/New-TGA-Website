"use client";
import { useActionState } from "react";
import { DirectUpload } from "@/components/sirah/uploads/direct-upload";
import { saveNote } from "@/app/seerah/classroom/notes/actions";
import styles from "@/components/sirah/tasks/tasks.module.css";

export function NoteForm({ scope, text }: { scope: string; text: string }) {
  const [state, action, pending] = useActionState(saveNote, {});
  return <form action={action} className={styles.studentForm}>
    <input type="hidden" name="scope" value={scope} />
    <DirectUpload purpose="note" scope={scope} required />
    <label>Optional reflection<textarea className={styles.answer} name="text" defaultValue={text} maxLength={50000} rows={4} /></label>
    {state.error && <p role="alert">{state.error}</p>}
    {state.saved && <p role="status">Your notes have been saved.</p>}
    <button type="submit" disabled={pending}>{pending ? "Saving?" : "Save notes"}</button>
  </form>;
}
