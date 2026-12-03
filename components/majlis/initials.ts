/** Up to two initials for an avatar. */
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

/* A steady colour per person, so a member is recognisable down a busy
 * timeline. Built only from theme tokens, so both light and dark hold. */
const TONES = [
  "bg-brand-soft text-accent-foreground",
  "bg-gold-soft text-gold",
  "bg-success-soft text-success",
  "bg-warning-soft text-warning",
  "bg-accent text-accent-foreground ring-1 ring-inset ring-primary/15",
  "bg-muted text-foreground/80",
] as const;

export function avatarTone(key: string) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return TONES[Math.abs(h) % TONES.length];
}
