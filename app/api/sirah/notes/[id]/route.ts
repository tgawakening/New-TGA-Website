import { prisma } from "@/lib/prisma";
import { canReadNote } from "@/lib/lms/student-notes";
import { presignPrivateAttachment } from "@/lib/sirah/direct-upload";
import { DOCUMENT_URL_SECONDS } from "@/lib/sirah/spaces";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const note = await prisma.studentLessonNote.findUnique({ where: { id } });
  if (!note || !await canReadNote(note)) return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const url = await presignPrivateAttachment({ key: note.storageKey, filename: note.filename, contentType: note.contentType, expiresIn: DOCUMENT_URL_SECONDS });
  return new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
