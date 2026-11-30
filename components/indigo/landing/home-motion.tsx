"use client";
import { useEffect } from "react";

/** Progressive enhancement: content stays visible without JS or with reduced motion. */
export function HomeMotion() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const elements = document.querySelectorAll<HTMLElement>("[data-home-reveal]");
    if (!("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) { entry.target.classList.add("home-visible"); observer.unobserve(entry.target); }
      });
    }, { threshold: 0.08 });
    elements.forEach((element) => { if (element.getBoundingClientRect().top > window.innerHeight) { element.classList.add("home-pending"); observer.observe(element); } });
    const art = document.querySelector<HTMLElement>("[data-home-art]");
    const desktop = window.matchMedia("(min-width: 900px)");
    let frame = 0;
    const scroll = () => {
      if (!desktop.matches || !art || frame) return;
      frame = requestAnimationFrame(() => { art.style.transform = `translate3d(0, ${Math.min(window.scrollY, 700) * 0.08}px, 0)`; frame = 0; });
    };
    window.addEventListener("scroll", scroll, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("scroll", scroll); cancelAnimationFrame(frame); };
  }, []);
  return null;
}
