import { getSessionIdentity } from "@/lib/auth/session";
import { progressStaffAllowed } from "@/lib/lms/submission-reviews";
import { teacherMayReadSubmission } from "@/lib/lms/student-progress";
import { studentTaskDetail } from "@/lib/lms/tasks";
import { prisma } from "@/lib/prisma";
import { presignPrivateAttachment, presignResourceAttachment } from "@/lib/sirah/direct-upload";
import { attachmentInlineKind } from "@/lib/lms/attachment-preview";
import { DOCUMENT_URL_SECONDS } from "@/lib/sirah/spaces";
import { sirahResponseError } from "@/lib/sirah/http";
import { SirahError } from "@/services/sirah-registration.service";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const file = await prisma.lmsTaskAttachment.findUnique({ where: { id: (await params).id }, include: { submission: { select: { taskId: true, studentId: true } } } });
    if (!file) throw new SirahError("File not found.", 404);
    // Sīrah staff, Community Leads included (they review on Student progress).
    const admin = await progressStaffAllowed();
    if (!admin) {
      const user = await getSessionIdentity(request);
      const owner = user?.id === file.submission.studentId && await studentTaskDetail(user.id, file.submission.taskId);
      const teacher = user && !owner && await teacherMayReadSubmission(user, file.submission.studentId, file.submission.taskId);
      if (!owner && !teacher) throw new SirahError("File not found.", 404);
    }
    // ?disposition=inline previews a raster image or PDF in the browser (the
    // Student progress viewer); every other type, and the default, downloads.
    const inline = new URL(request.url).searchParams.get("disposition") === "inline" && attachmentInlineKind(file.contentType) !== null;
    const sign = inline ? presignResourceAttachment : presignPrivateAttachment;
    const url = await sign({ key: file.storageKey, contentType: file.contentType, filename: file.filename, expiresIn: DOCUMENT_URL_SECONDS });
    return new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) { return sirahResponseError(error); }
}
