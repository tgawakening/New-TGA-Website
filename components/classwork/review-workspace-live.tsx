"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PreviewSourceProvider, SUBMISSION_SOURCE } from "@/components/files/preview-source";
import {
  reviewAnnotate,
  reviewComment,
  reviewDeleteAnnotation,
  reviewRefresh,
  reviewRelease,
  reviewSaveToBank,
  reviewScore,
  reviewSetRubric,
  reviewSetState,
} from "@/app/(app)/review/actions";
import { ReviewWorkspace, type ReviewActions, type WorkspaceData } from "./review-workspace";

/** The workspace wired to the real server actions and the submitted-files viewer source. */
export function ReviewWorkspaceLive({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const actions = React.useMemo<ReviewActions>(
    () => ({
      setState: reviewSetState,
      release: reviewRelease,
      addComment: reviewComment,
      addAnnotation: reviewAnnotate,
      deleteAnnotation: reviewDeleteAnnotation,
      score: reviewScore,
      saveToBank: reviewSaveToBank,
      async voiceNote(submissionId, audio, durationMs) {
        const form = new FormData();
        form.append("audio", audio, "voice-note");
        form.append("durationMs", String(Math.round(durationMs)));
        try {
          const response = await fetch(`/api/classwork/submissions/${encodeURIComponent(submissionId)}/voice-note`, { method: "POST", body: form, credentials: "same-origin" });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) return { ok: false, error: body.error || "The voice note could not be saved." };
          return reviewRefresh(submissionId);
        } catch {
          return { ok: false, error: "You seem to be offline. Try again." };
        }
      },
      audioHref: (commentId) => `/api/classwork/comments/${encodeURIComponent(commentId)}/audio`,
      setRubric: reviewSetRubric,
      markedHref: (fileId) => `/api/classwork/files/${encodeURIComponent(fileId)}/marked`,
    }),
    [],
  );
  return (
    <PreviewSourceProvider value={SUBMISSION_SOURCE}>
      <ReviewWorkspace data={data} actions={actions} onNavigate={(href) => router.push(href, { scroll: false })} />
    </PreviewSourceProvider>
  );
}
