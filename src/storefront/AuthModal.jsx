// src/storefront/AuthModal.jsx
import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

export default function AuthModal({ open, mode = "login", onClose, onSignedIn }) {
  const [tab, setTab] = useState(mode); // "login" | "signup"
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState(""); // confirmation-email-sent message
  const [welcomeUser, setWelcomeUser] = useState(null); // just-created account, pending the welcome screen
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");

  useEffect(() => setTab(mode), [mode]);

  useEffect(() => {
    if (!open) {
      setEmail("");
      setPass("");
      setConfirmPass("");
      setName("");
      setPhone("");
      setErr("");
      setInfo("");
      setWelcomeUser(null);
      setForgotMode(false);
      setForgotEmail("");
    }
  }, [open]);

  async function ensureCustomerRow(userId, profile = {}) {
    if (!userId) return;
    await supabase.from("store_customers").upsert(
      {
        id: userId,
        name: profile.name ?? null,
        phone: profile.phone ?? null,
        address_json: profile.address_json ?? null,
      },
      { onConflict: "id" }
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErr("");
    setInfo("");
    setLoading(true);

    try {
      if (tab === "signup") {
        const normalizedEmail = email.trim().toLowerCase();
        if (pass !== confirmPass) {
          setErr("Passwords don't match.");
          setLoading(false);
          return;
        }

        // Send signup email with a redirect to /auth/callback?next=/store
        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password: pass,
          options: {
            // account_type: "portal_customer" tells the handle_new_user() DB
            // trigger to skip staff provisioning — without it, every
            // storefront signup was silently also created as an internal
            // "vendedor" (staff) account in public.usuarios.
            data: { name, role: "customer", account_type: "portal_customer" },
            emailRedirectTo: `${window.location.origin}/auth/callback?next=/store`,
          },
        });
        if (error) throw error;

        // If email confirmation is disabled in Supabase, a session comes back and we sign in directly.
        const sessionUser = data?.session?.user || null;
        const userId = sessionUser?.id || null;

        if (userId) {
          await ensureCustomerRow(userId, { name, phone });
          setWelcomeUser(sessionUser);
          return;
        }

        // If there's no session (confirmation required), show a notice and don't close.
        setInfo(
          "We sent a confirmation link to your email. Open it to finish signing in."
        );
        return;
      }

      // === LOGIN (password) ===
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password: pass,
      });
      if (error) throw error;

      const user = data?.user || data?.session?.user || null;
      await ensureCustomerRow(user?.id);
      onSignedIn?.(user);
      onClose?.();
    } catch (e) {
      const msg = String(e?.message || "").toLowerCase();
      if (msg.includes("invalid login")) {
        setErr("Invalid credentials. Check your email and password.");
      } else if (msg.includes("email") && msg.includes("not") && msg.includes("confirmed")) {
        setErr("Your email isn't confirmed yet. Check your inbox and finish verifying it.");
      } else if (msg.includes("already") && msg.includes("registered")) {
        setErr("This email is already registered. Please log in instead.");
      } else {
        setErr(e?.message || "Authentication error.");
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(e) {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      setErr("Enter your email.");
      return;
    }
    setErr("");
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(forgotEmail.trim(), {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });
    setLoading(false);
    if (error) {
      setErr(error.message || "Could not send the reset link.");
      return;
    }
    setForgotMode(false);
    setInfo("We sent a password reset link to your email. Open it to choose a new password.");
  }

  if (!open) return null;

  if (forgotMode) {
    return (
      <div className="fixed inset-0 z-[100]">
        <div className="absolute inset-0 bg-black/40" onClick={onClose} />
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <form onSubmit={handleForgotPassword} className="w-full max-w-md bg-white rounded-2xl shadow-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Reset your password</h2>
              <button type="button" onClick={onClose} className="text-gray-500 hover:text-black">✕</button>
            </div>
            <p className="text-sm text-gray-600">Enter your email and we'll send you a link to set a new password.</p>
            <input
              type="email"
              className="w-full border rounded-lg px-3 py-2"
              placeholder="Email"
              value={forgotEmail}
              onChange={(e) => setForgotEmail(e.target.value)}
              required
              autoFocus
            />
            {err && <div className="p-2 bg-red-50 text-red-700 rounded text-sm">{err}</div>}
            <button
              disabled={loading}
              className="w-full rounded-lg bg-gray-900 text-white py-2 font-semibold hover:bg-black disabled:opacity-60"
            >
              {loading ? "Sending…" : "Send reset link"}
            </button>
            <button
              type="button"
              onClick={() => { setForgotMode(false); setErr(""); }}
              className="w-full text-sm text-gray-500 hover:underline"
            >
              Back to log in
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (welcomeUser) {
    return (
      <div className="fixed inset-0 z-[100]">
        <div className="absolute inset-0 bg-black/40" />
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center text-2xl mx-auto mb-4">
              ✓
            </div>
            <h2 className="text-lg font-bold mb-2">Welcome{name ? `, ${name}` : ""}!</h2>
            <p className="text-sm text-gray-600">Your account is ready.</p>
            <button
              onClick={() => {
                onSignedIn?.(welcomeUser);
                onClose?.();
              }}
              className="mt-5 w-full rounded-lg bg-gray-900 text-white py-2 font-semibold hover:bg-black"
            >
              Continue to the store
            </button>
          </div>
        </div>
      </div>
    );
  }

  // After signup, if email confirmation is required there's no session yet
  // to sign the visitor into — show a dedicated confirmation screen instead
  // of leaving the same form (still with its submit button) sitting there
  // looking like nothing happened.
  if (info) {
    return (
      <div className="fixed inset-0 z-[100]">
        <div className="absolute inset-0 bg-black/40" onClick={onClose} />
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center text-2xl mx-auto mb-4">
              ✉️
            </div>
            <h2 className="text-lg font-bold mb-2">Check your email</h2>
            <p className="text-sm text-gray-600">{info}</p>
            <button
              onClick={onClose}
              className="mt-5 w-full rounded-lg bg-gray-900 text-white py-2 font-semibold hover:bg-black"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100]">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="absolute inset-0 flex items-center justify-center p-4">
        <form onSubmit={handleSubmit} className="w-full max-w-md bg-white rounded-2xl shadow-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">{tab === "signup" ? "Create account" : "Log in"}</h2>
            <button type="button" onClick={onClose} className="text-gray-500 hover:text-black">✕</button>
          </div>

          <div className="inline-flex rounded-lg border bg-white overflow-hidden">
            <button
              type="button"
              className={`px-3 py-2 text-sm ${tab === "login" ? "bg-gray-900 text-white" : "hover:bg-gray-50"}`}
              onClick={() => { setTab("login"); setErr(""); setInfo(""); setConfirmPass(""); }}
            >
              Log in
            </button>
            <button
              type="button"
              className={`px-3 py-2 text-sm ${tab === "signup" ? "bg-gray-900 text-white" : "hover:bg-gray-50"}`}
              onClick={() => { setTab("signup"); setErr(""); setInfo(""); setConfirmPass(""); }}
            >
              Create account
            </button>
          </div>

          {tab === "signup" && (
            <>
              <input
                className="w-full border rounded-lg px-3 py-2"
                placeholder="Full name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <input
                className="w-full border rounded-lg px-3 py-2"
                placeholder="Phone (optional)"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </>
          )}

          <input
            type="email"
            className="w-full border rounded-lg px-3 py-2"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            className="w-full border rounded-lg px-3 py-2"
            placeholder="Password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            required
            minLength={6}
          />
          {tab === "signup" && (
            <input
              type="password"
              className="w-full border rounded-lg px-3 py-2"
              placeholder="Confirm password"
              value={confirmPass}
              onChange={(e) => setConfirmPass(e.target.value)}
              required
              minLength={6}
            />
          )}
          {tab === "login" && (
            <button
              type="button"
              onClick={() => { setForgotMode(true); setForgotEmail(email); setErr(""); }}
              className="text-sm text-blue-600 hover:underline -mt-1"
            >
              Forgot password?
            </button>
          )}

          {err && <div className="p-2 bg-red-50 text-red-700 rounded text-sm">{err}</div>}

          <button
            disabled={loading}
            className="w-full rounded-lg bg-gray-900 text-white py-2 font-semibold hover:bg-black disabled:opacity-60"
          >
            {loading ? "Processing…" : tab === "signup" ? "Create account" : "Log in"}
          </button>

          <p className="text-xs text-gray-500 text-center">
            By continuing you agree to our terms and privacy policy.
          </p>
        </form>
      </div>
    </div>
  );
}
