import { manualPaymentQr } from "@/services/sirah-manual-payment.service";

/** The bank QR image. The address carries the image's hash, so a replaced QR
 * is never served from a browser's cache of the old one. */
export async function GET(request: Request) {
  const qr = await manualPaymentQr();
  if (!qr) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const current = qr.sha.startsWith(new URL(request.url).searchParams.get("v") || "-");
  return new Response(new Uint8Array(qr.data), {
    headers: {
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": current ? "public, max-age=31536000, immutable" : "no-store",
    },
  });
}
