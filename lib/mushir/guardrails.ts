/* Mushir's deen guardrail. Mushir is a product helper, not a scholar: questions
 * of rulings, fiqh, ʿaqīdah, tafsīr and the like are deferred, respectfully, to
 * the student's teachers and the TGA scholars. This check runs BEFORE any model
 * call, so it costs nothing and is deterministic; the system prompt carries the
 * same rule as a second line for anything that slips past these patterns. */

const PATTERNS: RegExp[] = [
  // Rulings and their vocabulary
  /\b(halal|haram|makruh|makrooh|mustahab|mubah|wajib|fard|fardh|farz|bid'?ah|bidah|shirk|kufr|sinful)\b/,
  /\b(fatwa|fatawa|fatwas|ruling|rulings|hukm|permissible|impermissible|forbidden in islam)\b/,
  /\b(allowed|permitted|ok|okay|acceptable|a sin|sin)\b[^.?!]{0,40}\b(in islam|islamically|for (a )?muslims?|in the deen|in the shariah|in shari'?ah)\b/,
  /\b(according to|in) (islam|the quran|the qur'?an|the sunnah|the shariah|shari'?ah|the madhhab|the madhab|hanafi|shafi'?i|maliki|hanbali)\b/,
  /\bis it (sunnah|sunna|haram|halal|bidah|bid'?ah|a sin|sinful|makruh|wajib|fard)\b/,
  // Disciplines
  /\b(fiqh|usul|aqeedah|aqidah|aqida|akeedah|tafsir|tafseer|tafsiir|madhhab|madhab|mazhab|ijtihad|taqlid)\b/,
  // Worship and personal-status questions
  /\bhow (do|should|to) (i |we )?(pray|perform salah|make wudu|do wudu|do ghusl|fast|give zakat|calculate zakat)\b/,
  /\b(zakat|zakah|nikah|talaq|khula|iddah|inheritance share|mahr)\b[^.?!]{0,40}\?/,
  // Interpretation of scripture
  /\b(what does|meaning of|explain|interpret|interpretation of)\b[^.?!]{0,30}\b(ayah|ayat|verse|surah|hadith|hadeeth|quran|qur'?an)\b/,
  /\b(is|was) (this|that|the) hadith (authentic|sahih|weak|da'?if|fabricated)\b/,
];

function normalise(text: string) {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯʻʿʾ]/g, "")
    .replace(/[‘’`]/g, "'")
    .toLowerCase();
}

/** True when the question asks for a religious ruling or scholarly explanation. */
export function isDeenQuestion(text: string): boolean {
  const t = normalise(text);
  return PATTERNS.some((p) => p.test(t));
}

export const DEFERRAL_REPLY =
  "That's a question for people of knowledge, and I'm only a guide to the TGA platform, so I won't attempt an answer. Please ask your teachers, in class or through Messages, and they and the TGA scholars will guide you properly. May Allah make it easy for you.";

export const UNKNOWN_REPLY =
  "I'm sorry, I don't have help notes on that, and I'd rather not guess. Your teachers can help with anything about the course itself, and the TGA team can help with your account or payments.";

/** For a guest (not signed in): there are no teachers or account to point to yet. */
export const GUEST_UNKNOWN_REPLY =
  "I'm sorry, I don't have a note on that, and I'd rather not guess. Please contact the TGA team and they'll help you.";

export const GUEST_DEFERRAL_REPLY =
  "That's a question for people of knowledge, and I'm only a guide to the TGA platform, so I won't attempt an answer. Once you're enrolled, please ask your teachers, and they and the TGA scholars will guide you properly. May Allah make it easy for you.";

export const LIMIT_REPLY =
  "I've reached my limit for written answers today, so please try again tomorrow, in shā' Allāh. In the meantime, here's the closest help I have:";

export const GUIDED_PREFIX = "Here's what I have on that:";
