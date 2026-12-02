import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { AppShell } from "@/components/app/app-shell";
import { PreviewFiles } from "./preview-files";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "File viewer (design preview) | The Global Awakening" };

/* DESIGN PREVIEW with generated sample files, for reviewing the file tiles
 * and the viewer (PDF, converted PPTX / DOCX, image, PENDING, FAILED) without
 * real storage. Served in development, and in production only to the Super
 * Admin. ?open=notes|deck|doc|photo|pending|failed  &theme=light|dark  &island=dark */
export default async function FilesPreviewPage({ searchParams }: { searchParams: Promise<{ open?: string; theme?: string; island?: string }> }) {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") notFound();
  const params = await searchParams;
  const theme = params.theme === "light" || params.theme === "dark" ? params.theme : null;
  return (
    <AppShell viewer={{ name: "Preview account", email: "", views: ["student"], defaultView: "student", earnings: false }} activeId="classroom">
      <p role="note" className="mb-6 inline-flex rounded-full border border-border bg-muted px-4 py-1.5 text-sm font-semibold text-muted-foreground">
        Design preview · generated sample files
      </p>
      <h1 className="mb-2 text-3xl font-bold tracking-tight">Resources</h1>
      <p className="mb-6 text-lg text-muted-foreground">Files and links shared by your teachers, newest first.</p>
      <PreviewFiles open={params.open ?? null} theme={theme} dark={params.island === "dark" || theme === "dark"} />
    </AppShell>
  );
}
