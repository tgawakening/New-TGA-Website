/**
 * Referral partners for Sīrah registrations. An order's partnerCode says who
 * referred the student. It never affects access, cohort membership or email
 * scoping. Reporting keeps partner students apart from TGA's own ("direct")
 * students: the Overview counts and the default Students list are direct
 * only, and each partner's students are on the Partners page.
 *
 * Percentages live here so a partner's split is a one-line change. The current
 * month's report uses the value below, so a change applies from the moment it
 * ships. Keep an entry for as long as any order carries its code.
 */
export type SirahPartner = {
  /** Stored on SirahOrder.partnerCode. Never rename once used. */
  code: string;
  name: string;
  /** TGA's share of the fee, 0 to 100. The partner receives the rest. */
  tgaSharePercent: number;
};

export const SIRAH_PARTNERS: readonly SirahPartner[] = [
  { code: "muslim-identity", name: "Muslim Identity", tgaSharePercent: 70 },
];

export function partnerByCode(code: string | null | undefined): SirahPartner | null {
  return SIRAH_PARTNERS.find((partner) => partner.code === code) ?? null;
}

/** Display name. A code with no config entry is shown as such, never hidden. */
export function partnerLabel(code: string | null): string {
  if (!code) return "Direct (TGA)";
  return partnerByCode(code)?.name ?? `${code} (no split configured)`;
}

/**
 * Split a gross minor-unit amount between TGA and the partner. The shares
 * always add up to the gross: TGA's is rounded to the nearest minor unit and
 * the partner gets the remainder. No partner (or one with no config entry,
 * which partnerLabel flags) is 100% TGA.
 */
export function splitPartnerRevenue(grossMinor: number, partnerCode: string | null) {
  const percent = partnerByCode(partnerCode)?.tgaSharePercent ?? 100;
  const tgaShare = Math.round((grossMinor * percent) / 100);
  return { gross: grossMinor, tgaShare, partnerShare: grossMinor - tgaShare };
}

/** Overview revenue filter: everyone, direct students only, or one partner's. */
export const PARTNER_FILTERS: readonly { value: string; label: string }[] = [
  { value: "all", label: "All" },
  { value: "direct", label: "Direct" },
  ...SIRAH_PARTNERS.map(({ code, name }) => ({ value: code, label: name })),
];

/** A known filter value from the query string; anything else means "all". */
export function parsePartnerFilter(value: unknown): string {
  return PARTNER_FILTERS.find((filter) => filter.value === value)?.value ?? "all";
}

export function matchesPartnerFilter(partnerCode: string | null, filter: string): boolean {
  return filter === "all" || (filter === "direct" ? !partnerCode : partnerCode === filter);
}

/** Prisma filter for a partner filter value: everyone, direct students only
 * (no partnerCode) or one partner's students. */
export function partnerOrderWhere(filter: string): { partnerCode?: string | null } {
  if (filter === "all") return {};
  return { partnerCode: filter === "direct" ? null : filter };
}

/** Students list "Referral partner" filter: Direct only (the default), each
 * configured partner, or all. */
export const STUDENT_PARTNER_FILTERS: readonly { value: string; label: string }[] = [
  { value: "direct", label: "Direct only (TGA students)" },
  ...SIRAH_PARTNERS.map(({ code, name }) => ({ value: code, label: name })),
  { value: "all", label: "All students" },
];
