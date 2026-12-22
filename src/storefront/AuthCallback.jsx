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

    async function run() {
      try {
        // The "code" can come in the query (?code=) or, in some flows, in the hash (#...).
        const url = new URL(window.location.href);
        const codeFromQuery = url.searchParams.get("code");
        const codeFromHash = new URLSearchParams(url.hash.replace(/^#/, "?")).get("code");
        const code = codeFromQuery || codeFromHash;

        // Support an optional redirect: /auth/callback?next=/checkout
        const next =
          url.searchParams.get("next") ||
          url.searchParams.get("redirect") ||
          "/store";

        if (!code) {
          setErr("The verification code is missing from the URL.");
          setMsg("");
          return;
        }

        setMsg("Exchanging the code for a session…");
        const { error } = await supabase.auth.exchangeCodeForSession({ code });
        if (error) throw error;

        if (cancelled) return;
        setMsg("All set! Redirecting…");
        // Small delay so Supabase has time to update its auth state
        setTimeout(() => navigate(next, { replace: true }), 400);
      } catch (e) {
        if (cancelled) return;
        setErr(e?.message || "Could not complete authentication.");
        setMsg("");
      }
    }

    run();
    return () => {
      cancelled = true;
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
