// src/storefront/AuthCallback.jsx
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../supabaseClient";

export default function AuthCallback() {
  const navigate = useNavigate();
  const [msg, setMsg] = useState("Processing authentication…");
  const [err, setErr] = useState("");

  useEffect(() => {
    let cancelled = false;

    const url = new URL(window.location.href);
    const next =
      url.searchParams.get("next") ||
      url.searchParams.get("redirect") ||
      "/store";

    function goNext() {
      if (cancelled) return;
      cancelled = true;
      setMsg("All set! Redirecting…");
      setTimeout(() => navigate(next, { replace: true }), 300);
    }

    // The Supabase client is configured with detectSessionInUrl: true, so it
    // already parses this page's own URL (the ?code= from the email link)
    // and exchanges it for a session automatically, on its own, before this
    // effect even runs — re-parsing the URL ourselves here was racing
    // against that and usually losing, since by then the SDK had already
    // consumed and stripped the code. We just wait for the session it
    // produces instead of extracting the code ourselves.
    supabase.auth.getSession().then(({ data }) => {
      if (data?.session) goNext();
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === "SIGNED_IN" || event === "PASSWORD_RECOVERY" || event === "TOKEN_REFRESHED")) {
        goNext();
      }
    });

    // If no session shows up in a few seconds, the link was likely already
    // used (e.g. an email client that pre-fetches links) or has expired.
    const timeout = setTimeout(() => {
      if (cancelled) return;
      cancelled = true;
      setErr("This link is invalid or has already been used. Please request a new one.");
      setMsg("");
    }, 6000);

    return () => {
      cancelled = true;
      sub?.subscription?.unsubscribe();
      clearTimeout(timeout);
    };
  }, [navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md rounded-2xl border bg-white shadow-sm p-6 text-center">
        <h1 className="text-xl font-semibold">Authenticating…</h1>
        {msg && <p className="mt-2 text-gray-700">{msg}</p>}
        {err && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-700 text-sm">
            {err}
            <div className="mt-2">
              <a href="/store" className="text-blue-600 hover:underline">
                Back to the store
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
