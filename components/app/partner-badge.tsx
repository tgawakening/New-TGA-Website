import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** "In partnership with <Partner>" for a student whose newest Sīrah order came
 * through a referral partner (its partnerCode, named by lib/sirah/partners.ts).
 * Display only. Renders nothing for a direct TGA student or an unknown code
 * (the caller passes null). Shown on Today, My account and the sidebar. */
export function PartnerBadge({ partner, className }: { partner: string | null | undefined; className?: string }) {
  if (!partner) return null;
  return (
    <Badge tone="brand" className={cn("max-w-full min-w-0 tracking-normal normal-case", className)} title={`In partnership with ${partner}`}>
      <span className="truncate">In partnership with {partner}</span>
    </Badge>
  );
}
