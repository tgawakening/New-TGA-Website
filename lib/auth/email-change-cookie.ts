/** The email-change token rides in this short-lived, httpOnly cookie, scoped
 * to the confirmation page, so it never sits in a page URL that analytics or
 * a Referer header could carry off (the same pattern as the reset cookie).
 * The token's own expiry and single use are still checked on the server. */
export const EMAIL_CHANGE_COOKIE = "ga_email_change";
export const EMAIL_CHANGE_COOKIE_PATH = "/confirm-email-change";
export const EMAIL_CHANGE_COOKIE_SECONDS = 60 * 60;
