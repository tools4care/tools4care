// Sentry's SDK (core + browser tracing + session replay) is one of the
// heaviest dependencies in this app — bundling it statically pulled it into
// the main vendor chunk, so every visitor (including anonymous storefront
// shoppers) downloaded it before the app could even render. Loading it with
// a dynamic import() gives it its own chunk that fetches in the background
// after the initial paint, instead of blocking it.
let Sentry = null;

const dsn = import.meta.env.VITE_SENTRY_DSN;
const sentryEnabled = Boolean(dsn) && import.meta.env.MODE !== "test";

function numberEnv(name, fallback) {
  const raw = import.meta.env[name];
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function isExpectedAbort(event, hint) {
  const original = hint?.originalException;
  const exception = event?.exception?.values?.[0];
  const name = original?.name || exception?.type;
  const message = String(original?.message || exception?.value || event?.message || "").toLowerCase();

  return name === "AbortError" || message.includes("signal is aborted") || message.includes("the operation was aborted");
}

export async function initSentry() {
  if (!sentryEnabled) return;

  Sentry = await import("@sentry/react");

  // The public storefront doesn't need session replay — it's the heaviest
  // part of the SDK and isn't worth the extra download for an anonymous
  // shopper's page; the POS (used internally) keeps full tracing + replay.
  const isStorefront = typeof window !== "undefined" && /^\/(store|checkout|auth\/callback)/.test(window.location.pathname);

  Sentry.init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE,
    integrations: isStorefront
      ? [Sentry.browserTracingIntegration()]
      : [Sentry.browserTracingIntegration(), Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true })],
    beforeSend(event, hint) {
      if (isExpectedAbort(event, hint)) return null;
      return event;
    },
    tracesSampleRate: numberEnv("VITE_SENTRY_TRACES_SAMPLE_RATE", 0.1),
    replaysSessionSampleRate: isStorefront ? 0 : numberEnv("VITE_SENTRY_REPLAYS_SESSION_SAMPLE_RATE", 0),
    replaysOnErrorSampleRate: isStorefront ? 0 : numberEnv("VITE_SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE", 1),
  });
}

export function identifySentryUser(usuario) {
  if (!Sentry) return;

  if (!usuario) {
    Sentry.setUser(null);
    Sentry.setTag("user_role", undefined);
    return;
  }

  Sentry.setUser({
    id: usuario.id,
    email: usuario.email,
    username: usuario.nombre,
  });
  Sentry.setTag("user_role", usuario.rol || "unknown");
}

export function setSentryVan(van) {
  if (!Sentry) return;

  if (!van) {
    Sentry.setContext("van", null);
    Sentry.setTag("van_id", undefined);
    return;
  }

  Sentry.setContext("van", {
    id: van.id,
    nombre: van.nombre || van.nombre_van,
    tipo: van.tipo,
  });
  Sentry.setTag("van_id", van.id);
}

// For the root error boundary — a React render error reported straight to
// Sentry if the SDK has finished loading by then; a no-op otherwise rather
// than blocking the fallback UI on it.
export function captureException(error, context) {
  if (!Sentry) return;
  Sentry.captureException(error, context);
}
