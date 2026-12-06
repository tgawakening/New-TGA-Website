import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import { GATED_FEATURES, type GatedFeature } from "@/lib/app/launch-flags";
import type { AppView } from "@/lib/app/nav";
import { Button } from "@/components/ui/button";
import { VineOrnament } from "./brand-mark";

/** The Coming-soon state for a feature that is not open to students yet
 * (lib/app/launch-flags). One calm panel: what it will be, and the way back
 * to the classes that are ready now. */
export function ComingSoon({ feature, view }: { feature: GatedFeature; /** The view the page is shown in: a teacher is sent to their own classes. */ view?: AppView }) {
  const { title, summary } = GATED_FEATURES[feature];
  const teacher = view === "teacher";
  return (
    <section aria-labelledby="coming-soon-title" className="relative isolate mx-auto mt-4 flex max-w-2xl flex-col items-center overflow-hidden rounded-[20px] bg-hero px-6 py-14 text-center text-hero-foreground ring-1 ring-hero-rule sm:px-12 sm:py-20">
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-gold-line" />
      <span aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(80%_70%_at_50%_0%,color-mix(in_oklab,var(--primary)_35%,transparent),transparent_70%)]" />
      <VineOrnament className="h-14 w-40 text-gold-line" />
      <p className="mt-6 text-sm font-semibold text-hero-muted">Coming soon</p>
      <h1 id="coming-soon-title" className="mt-2 text-[2.25rem] leading-[1.08] font-semibold tracking-[-0.02em] sm:text-5xl">
        {title}
      </h1>
      <p className="mt-4 max-w-md text-lg text-hero-muted">{summary}</p>
      <p className="mt-2 max-w-md text-lg text-hero-muted">We are opening it after the first weeks of classes, and will let you know as soon as it is ready.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {feature === "sponsor" ? (
          <Button asChild size="lg">
            <Link href="/dashboard">
              Go to my account <ArrowRightIcon aria-hidden="true" />
            </Link>
          </Button>
        ) : (
          <>
            <Button asChild size="lg">
              <Link href={teacher ? "/seerah/classroom/teaching" : "/classes"}>
                Go to your classes <ArrowRightIcon aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="secondary">
              <Link href="/today">Back to Today</Link>
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
