"use client";

import { useEffect } from "react";

/**
 * Registers the service worker.
 *
 * Registration is best-effort and never blocks anything: a browser that refuses
 * it, or a context without one, still gets a fully working application — only
 * without the offline shell.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // Never in development. The worker caches static assets, and a development
    // server renames its chunks on every compile: a cached bundle paired with a
    // fresh page silently breaks hydration, leaving an interface that renders
    // perfectly and responds to nothing.
    if (process.env.NODE_ENV !== "production") {
      // Unregister anything left behind by a previous production build served
      // from the same origin, which would poison the development session.
      void navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => registrations.forEach((r) => void r.unregister()));
      return;
    }
    // Registration competes with the first render for bandwidth; waiting for
    // load keeps it from slowing down the screen the user is waiting for.
    const register = () => {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);

  return null;
}
