// Client-safe: shared by server config and the registration page.
// The env override is read on the server (it reaches the dashboard and
// registration through the order's paymentSupportUrl); client-only uses fall
// back to the default number.
const paymentSupportDigits = (process.env.SIRAH_PAYMENT_SUPPORT_WHATSAPP ?? "").replace(/\D/g, "");
export const PAYMENT_SUPPORT_URL = paymentSupportDigits
  ? `https://wa.me/${paymentSupportDigits}`
  : "https://wa.me/923191180546";
