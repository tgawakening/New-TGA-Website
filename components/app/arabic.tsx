import { cn } from "@/lib/utils";

/** An Arabic span: right-to-left, tagged so screen readers switch voice and
 * the Naskh companion face is used (styles/app-theme.css :lang(ar)). */
export function Ar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span lang="ar" dir="rtl" className={cn("font-arabic", className)}>
      {children}
    </span>
  );
}
