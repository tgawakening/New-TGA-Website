import { cn } from "@/lib/utils";

/** Mushir's mark: a lantern. Drawn in currentColor so it takes its colour
 * from wherever it sits. Mushir only; not the TGA brand mark. The flame is
 * tagged so the panel can bring it to life (components/mushir/mushir.css);
 * anywhere else it is a still, single-colour mark. */
export function MushirLanternIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={cn("shrink-0", className)}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M7.4 8.4 C7.4 6.1 9.4 4.7 12 4.7 C14.6 4.7 16.6 6.1 16.6 8.4 C17.9 11.3 17.9 15.4 16.3 18.2 L7.7 18.2 C6.1 15.4 6.1 11.3 7.4 8.4 Z M10.1 10.6 C10.1 9.5 10.9 8.9 12 8.9 C13.1 8.9 13.9 9.5 13.9 10.6 L13.9 15.3 L10.1 15.3 Z"
      />
      <path className="mushir-flame" d="M12 10.9 C13 12.1 13.3 12.9 12.8 13.8 C12.5 14.4 11.5 14.4 11.2 13.8 C10.7 12.9 11 12.1 12 10.9 Z" />
      <rect x="6.4" y="7.2" width="11.2" height="1.6" rx="0.7" />
      <rect x="6.1" y="17.3" width="11.8" height="1.6" rx="0.7" />
      <path d="M9.2 18.7 L14.8 18.7 L15.4 20.6 C15.5 20.9 15.3 21.2 15 21.2 L9 21.2 C8.7 21.2 8.5 20.9 8.6 20.6 Z" />
      <circle cx="12" cy="3.2" r="1.2" fill="none" stroke="currentColor" strokeWidth="1.1" />
      <rect x="11.4" y="3.9" width="1.2" height="1.2" />
    </svg>
  );
}
