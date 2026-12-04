import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/* The live-class schedule now lives on one page, Classes (/classes): the next
 * class, upcoming classes, and Past Classes with their recordings. Each class
 * opens its own page (recording, slides, resources, notes and tasks). This
 * address stays for old links, emails and calendar entries. */
export default function LiveSchedulePage() {
  redirect("/classes");
}
