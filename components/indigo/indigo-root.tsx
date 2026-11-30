import type { ReactNode } from "react";
import { connection } from "next/server";
import { indigoFontVariables } from "@/lib/fonts";
import { isRegistrationClosed } from "@/lib/registration-status";
import { RegistrationClosedProvider } from "./registration-status";
import "@/styles/indigo-motion.css";

/* The Indigo Geometry page root: the Fraunces and Sora font variables and the
 * shared motion stylesheet. Each public page renders inside it. The font
 * variables stay off <html> so pages still outside the new design (sign-in
 * flows, dashboard, policies) do not download the new type.
 *
 * It also hands the REGISTRATION_CLOSED switch to the page's client
 * components. `connection()` renders every Indigo page per request, so the
 * switch takes effect without a rebuild. */
export const INDIGO_THEME_COLOR = "#141d33";

export async function IndigoRoot({ children }: { children: ReactNode }) {
  await connection();
  return (
    <div className={indigoFontVariables}>
      <RegistrationClosedProvider value={isRegistrationClosed()}>{children}</RegistrationClosedProvider>
    </div>
  );
}
