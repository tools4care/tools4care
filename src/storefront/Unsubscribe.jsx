// src/storefront/Unsubscribe.jsx
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "../supabaseClient";

export default function Unsubscribe() {
  const [params] = useSearchParams();
  const [status, setStatus] = useState("loading"); // loading | done | error | missing

  useEffect(() => {
    const clienteId = params.get("id");
    if (!clienteId) {
      setStatus("missing");
      return;
    }
    supabase.rpc("unsubscribe_cliente_email", { p_cliente_id: clienteId }).then(({ error }) => {
      setStatus(error ? "error" : "done");
    });
  }, [params]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md rounded-2xl border bg-white shadow-sm p-6 text-center">
        {status === "loading" && <p className="text-gray-700">Processing…</p>}
        {status === "done" && (
          <>
            <h1 className="text-xl font-bold text-gray-900">You're unsubscribed</h1>
            <p className="mt-2 text-sm text-gray-600">
              You won't receive marketing emails from Tools4Care anymore. You can still shop and manage orders at{" "}
              <a href="/store" className="text-blue-600 hover:underline">tools4care.com/store</a>.
            </p>
          </>
        )}
        {status === "missing" && <p className="text-gray-700">This link is missing the required information.</p>}
        {status === "error" && <p className="text-rose-700">Something went wrong. Please try again later.</p>}
      </div>
    </div>
  );
}
