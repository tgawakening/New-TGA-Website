import { getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/min";
import { countries } from "countries-list";

/* The profile form keeps the phone as two fields: the country's dial code and
 * the rest of the number. Some saved numbers were split in the wrong place
 * (e.g. "+9230" and "01234567" for a Pakistani mobile), so the form re-splits
 * the saved pair on load. Display and form state only: the profile API still
 * validates what is saved. */

const digits = (value: string) => (value || "").replace(/\D/g, "");

/** A country's international dial code, e.g. "PK" -> "+92" ("" if unknown). */
export function dialCodeFor(country: string) {
  const iso = (country || "").trim().toUpperCase();
  try {
    return `+${getCountryCallingCode(iso as CountryCode)}`;
  } catch {
    const phone = (countries as Record<string, { phone?: readonly number[] }>)[iso]?.phone?.[0];
    return phone ? `+${phone}` : "";
  }
}

/** The saved code and number, split so the code is exactly the country's dial
 * code (the selected country's whenever the number belongs to it) and the
 * number holds every other digit. */
export function initialPhone(savedCode: string, savedNumber: string, country: string) {
  const dial = dialCodeFor(country);
  const dialDigits = digits(dial);
  const numberRaw = (savedNumber || "").trim();
  // A number saved with its own "+" already carries its country code.
  const all = numberRaw.startsWith("+") ? digits(numberRaw) : digits(savedCode) + digits(numberRaw);
  const local = digits(numberRaw);

  // 1. The whole number parsed as international, with and without a leading
  //    trunk "0" after the code (e.g. "+92" + "0300…").
  const candidates = [all];
  if (!numberRaw.startsWith("+") && local.startsWith("0")) candidates.push(digits(savedCode) + local.slice(1));
  const valid = candidates.map((candidate) => (candidate ? parsePhoneNumberFromString(`+${candidate}`) : undefined)).filter((parsed) => parsed?.isValid());
  const match = valid.find((parsed) => !dialDigits || parsed!.countryCallingCode === dialDigits) ?? valid[0];
  // A valid number from another country keeps its own code rather than losing
  // digits; choosing a country in the form sets the code from then on.
  if (match) return { code: `+${match.countryCallingCode}`, number: String(match.nationalNumber) };

  // 2. No valid parse: split at the selected country's dial code.
  if (dialDigits && all.startsWith(dialDigits) && all.length > dialDigits.length) {
    return { code: dial, number: all.slice(dialDigits.length).replace(/^0+/, "") };
  }

  // 3. Leave the number as saved, under the country's dial code.
  return { code: dial || savedCode, number: local };
}
