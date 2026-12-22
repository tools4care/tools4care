// src/storefront/ResetPassword.jsx
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../supabaseClient";

export default function ResetPassword() {
  const navigate = useNavigate();
  const [pass, setPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [status, setStatus] = useState("idle"); // idle | loading | success | error
  const [message, setMessage] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (pass.length < 6) {
      setStatus("error");
      setMessage("Use at least 6 characters.");
      return;
    }
    if (pass !== confirmPass) {
      setStatus("error");
      setMessage("Passwords don't match.");
      return;
    }

    setStatus("loading");
    setMessage("");
    const { error } = await supabase.auth.updateUser({ password: pass });
    if (error) {
      setStatus("error");
      setMessage(error.message || "Could not update the password.");
      return;
    }

    setStatus("success");
    setMessage("Your password has been updated.");
    setTimeout(() => navigate("/store", { replace: true }), 1200);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md rounded-2xl border bg-white shadow-sm p-6">
        <h1 className="text-xl font-bold text-gray-900">Set a new password</h1>
        <p className="mt-1 text-sm text-gray-500">Choose a new password for your store account.</p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3">
          <input
            type="password"
            className="w-full border rounded-lg px-3 py-2"
            placeholder="New password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            required
            minLength={6}
            autoComplete="new-password"
          />
          <input
            type="password"
            className="w-full border rounded-lg px-3 py-2"
            placeholder="Confirm new password"
            value={confirmPass}
            onChange={(e) => setConfirmPass(e.target.value)}
            required
            minLength={6}
            autoComplete="new-password"
          />

          {message && (
            <div className={`p-2 rounded text-sm ${status === "success" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
              {message}
            </div>
          )}

          <button
            disabled={status === "loading" || status === "success"}
            className="w-full rounded-lg bg-gray-900 text-white py-2 font-semibold hover:bg-black disabled:opacity-60"
          >
            {status === "loading" ? "Saving…" : status === "success" ? "Password updated" : "Update password"}
          </button>
        </form>
      </div>
    </div>
  );
}
