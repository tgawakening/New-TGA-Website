import type { SirahTerms } from "./config";

export type SirahAccessConsents = {
  earlyServiceRequested?: boolean;
  digitalContentConsented?: boolean;
};

// Required only by an approved version that explicitly includes these texts.
// General terms acceptance alone never supplies either express consent.
export function sirahAccessConsentsComplete(
  terms: Pick<
    SirahTerms,
    "earlyServiceRequestText" | "digitalContentConsentText"
  > | null,
  consents: SirahAccessConsents = {},
) {
  return (
    Boolean(terms) &&
    (!terms?.earlyServiceRequestText ||
      consents.earlyServiceRequested === true) &&
    (!terms?.digitalContentConsentText ||
      consents.digitalContentConsented === true)
  );
}

/** The flags a manual payer gives by submitting: the ones the separate
 * checkboxes used to set, each true where the approved terms carry its text
 * (no text, no checkbox, no flag). A flag the request already decided is
 * kept, so an explicit `false` still fails sirahAccessConsentsComplete. */
export function sirahSubmissionConsents(
  terms: Pick<
    SirahTerms,
    "earlyServiceRequestText" | "digitalContentConsentText"
  > | null,
  sent: SirahAccessConsents = {},
): SirahAccessConsents {
  return {
    earlyServiceRequested:
      sent.earlyServiceRequested ??
      (terms?.earlyServiceRequestText ? true : undefined),
    digitalContentConsented:
      sent.digitalContentConsented ??
      (terms?.digitalContentConsentText ? true : undefined),
  };
}
