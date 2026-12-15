/**
 * Fire-and-forget refresh of the management register sheet, called right
 * after a payment change has committed. Never throws, never blocks, and never
 * changes the caller's result: errors are logged only (the scheduled daily
 * sync catches anything missed). The queue reuses syncRegisterSheet(), does
 * nothing while the sheet is not configured, and folds a burst of changes into
 * one follow-up sync.
 *
 * Loaded lazily: the sync service imports the admin service (an import cycle)
 * and the Google client, which payment code and its tests need not load.
 */
export function refreshRegisterSheet() {
  void import("@/services/sirah-register-sync.service")
    .then(({ queueRegisterSheetSync }) => queueRegisterSheetSync())
    .catch((error) =>
      console.error("[sirah-register-sync] could not start", error instanceof Error ? error.message : error),
    );
}
