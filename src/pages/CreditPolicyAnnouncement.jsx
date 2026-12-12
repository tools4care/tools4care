// src/pages/CreditPolicyAnnouncement.jsx
// One-time send queue for the new credit policy announcement (effective
// Jan 1, 2027): credit stays open only for CLIPPER/TRIMMER/SHAVER (max 3
// payments) — everything else becomes cash/Zelle/Cash App/Venmo/Apple
// Pay/card. Existing balances are untouched; this is messaging only.
//
// This is Tools4Care's own business tool (not a tenant feature) — gated
// in Sidebar.jsx to admin/supervisor with no tenant_id.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { useUsuario } from "../UsuarioContext";
import { usePermisos } from "../hooks/usePermisos";
import { useToast } from "../hooks/useToast";
import { phoneLink } from "../lib/arRisk";

const fmt = (n) =>
  Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

function chunkArray(arr, size = 150) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

function buildPolicyMessage(nombre, segment, balance) {
  const name = nombre || "cliente";
  const base = `Saludos ${name}, te escribo de Tools4Care. A partir de enero la compañía ajusta la política de crédito: el crédito quedará solo para máquinas (clipper, trimmer, shaver), a máximo 3 pagos. Los productos serán de contado: efectivo, Zelle, Cash App o tarjeta.`;
  if (segment === "with_balance") {
    return `${base} Tu balance actual es de ${fmt(balance)} y sigue igual — lo continuamos trabajando en las visitas como hasta ahora. Gracias por tu comprensión.`;
  }
  return `${base} Gracias por tu comprensión.`;
}

export default function CreditPolicyAnnouncement() {
  const { usuario } = useUsuario();
  const { isAdmin } = usePermisos();
  const { toast } = useToast();

  const [segment, setSegment] = useState("with_balance");
  const [vans, setVans] = useState([]);
  const [barberias, setBarberias] = useState([]);
  const [vanFiltro, setVanFiltro] = useState("");
  const [barberiaFiltro, setBarberiaFiltro] = useState("");
  const [hideSent, setHideSent] = useState(true);
  const [search, setSearch] = useState("");

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [searched, setSearched] = useState(false);
  const [sendingId, setSendingId] = useState(null);

  useEffect(() => {
    supabase.from("vans").select("id,nombre_van").order("nombre_van").then(({ data }) => setVans(data || []));
    supabase.from("barberias").select("id,nombre").order("nombre").then(({ data }) => setBarberias(data || []));
  }, []);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      let query = supabase.from("clientes_balance_v2").select("id,nombre,telefono,negocio,balance");
      query = segment === "with_balance" ? query.gt("balance", 0) : query.lte("balance", 0);
      const { data: balanceRows, error: balanceErr } = await query.order("balance", { ascending: false }).limit(3000);
      if (balanceErr) throw balanceErr;

      const ids = (balanceRows || []).map((r) => r.id);
      if (!ids.length) {
        setRows([]);
        setSearched(true);
        return;
      }

      const [clienteChunks, sentChunks, routeRows] = await Promise.all([
        Promise.all(chunkArray(ids).map((chunk) =>
          supabase.from("clientes").select("id,barberia_id").in("id", chunk).then(({ data, error: e }) => { if (e) throw e; return data || []; })
        )),
        Promise.all(chunkArray(ids).map((chunk) =>
          supabase.from("credit_policy_announcements").select("cliente_id,sent_at").in("cliente_id", chunk).order("sent_at", { ascending: false }).then(({ data, error: e }) => { if (e) throw e; return data || []; })
        )),
        supabase.from("rutas_barberias").select("barberia_id,van_id").then(({ data, error: e }) => { if (e) throw e; return data || []; }),
      ]);

      const barberiaByCliente = new Map();
      clienteChunks.flat().forEach((c) => barberiaByCliente.set(c.id, c.barberia_id || null));

      const sentByCliente = new Map();
      sentChunks.flat().forEach((s) => {
        if (!sentByCliente.has(s.cliente_id)) sentByCliente.set(s.cliente_id, s.sent_at);
      });

      const vanByBarberia = new Map();
      routeRows.forEach((r) => { if (r.barberia_id && r.van_id) vanByBarberia.set(r.barberia_id, r.van_id); });

      const barberiaNameById = new Map(barberias.map((b) => [b.id, b.nombre]));

      const combined = (balanceRows || []).map((r) => {
        const barberiaId = barberiaByCliente.get(r.id) || null;
        return {
          ...r,
          barberia_id: barberiaId,
          barberia_nombre: barberiaId ? barberiaNameById.get(barberiaId) || null : null,
          van_id: barberiaId ? vanByBarberia.get(barberiaId) || null : null,
          sent_at: sentByCliente.get(r.id) || null,
        };
      });

      setRows(combined);
      setSearched(true);
    } catch (e) {
      setError(e.message || "Could not load clients.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { setRows([]); setSearched(false); }, [segment]);

  const visibleRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (vanFiltro && r.van_id !== vanFiltro) return false;
      if (barberiaFiltro && r.barberia_id !== barberiaFiltro) return false;
      if (hideSent && r.sent_at) return false;
      if (term && !(r.nombre || "").toLowerCase().includes(term) && !(r.negocio || "").toLowerCase().includes(term)) return false;
      return true;
    });
  }, [rows, vanFiltro, barberiaFiltro, hideSent, search]);

  const stats = useMemo(() => ({
    total: rows.length,
    pending: rows.filter((r) => !r.sent_at).length,
    sent: rows.filter((r) => r.sent_at).length,
  }), [rows]);

  async function markSent(row) {
    setSendingId(row.id);
    try {
      const { error: insertError } = await supabase.from("credit_policy_announcements").insert({
        cliente_id: row.id,
        segment,
        balance_at_send: Number(row.balance || 0),
        sent_by: usuario?.id || null,
      });
      if (insertError) throw insertError;
      setRows((current) => current.map((r) => (r.id === row.id ? { ...r, sent_at: new Date().toISOString() } : r)));
    } catch (e) {
      toast.error("Could not mark as sent: " + e.message);
    } finally {
      setSendingId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h1 className="text-xl font-black text-slate-950">Credit Policy Announcement</h1>
        <p className="mt-1 text-sm text-slate-500">
          Send the new 2027 credit policy notice (machines only, cash for everything else) to clients. Existing balances are not changed — this only sends messages.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSegment("with_balance")}
            className={`rounded-xl px-4 py-2 text-sm font-bold ${segment === "with_balance" ? "bg-blue-600 text-white" : "border border-slate-200 text-slate-700"}`}
          >
            Clients with balance
          </button>
          <button
            type="button"
            onClick={() => setSegment("no_balance")}
            className={`rounded-xl px-4 py-2 text-sm font-bold ${segment === "no_balance" ? "bg-blue-600 text-white" : "border border-slate-200 text-slate-700"}`}
          >
            Clients without balance
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or business…"
            className="h-11 flex-1 min-w-[200px] rounded-xl border-2 border-slate-200 px-4 outline-none focus:border-blue-500"
          />
          {isAdmin && (
            <select value={vanFiltro} onChange={(e) => setVanFiltro(e.target.value)} className="h-11 rounded-xl border-2 border-slate-200 px-3 outline-none focus:border-blue-500">
              <option value="">All routes/vans</option>
              {vans.map((v) => <option key={v.id} value={v.id}>{v.nombre_van}</option>)}
            </select>
          )}
          <select value={barberiaFiltro} onChange={(e) => setBarberiaFiltro(e.target.value)} className="h-11 rounded-xl border-2 border-slate-200 px-3 outline-none focus:border-blue-500">
            <option value="">All shops</option>
            {barberias.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={hideSent} onChange={(e) => setHideSent(e.target.checked)} />
            Hide already sent
          </label>
          <button type="button" onClick={load} disabled={loading} className="h-11 rounded-xl bg-slate-900 px-5 text-sm font-black text-white disabled:opacity-50">
            {loading ? "Loading…" : "Load queue"}
          </button>
        </div>

        {searched && (
          <div className="mt-3 flex gap-4 text-sm font-bold text-slate-600">
            <span>{stats.total} total</span>
            <span className="text-amber-700">{stats.pending} pending</span>
            <span className="text-emerald-700">{stats.sent} sent</span>
          </div>
        )}
        {error && <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</div>}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {!searched ? (
          <div className="p-10 text-center text-sm text-slate-500">Pick a segment and click "Load queue".</div>
        ) : visibleRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">Nothing to show with these filters.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleRows.map((r) => {
              const message = buildPolicyMessage(r.nombre, segment, r.balance);
              const link = phoneLink(r.telefono, "sms", message);
              return (
                <div key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{r.nombre || "—"}</span>
                      {r.sent_at && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-black text-emerald-700">SENT</span>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {r.negocio || "—"}{r.barberia_nombre ? ` · ${r.barberia_nombre}` : ""}
                    </div>
                  </div>
                  {segment === "with_balance" && <div className="font-bold text-slate-700">{fmt(r.balance)}</div>}
                  {link ? (
                    <a
                      href={link}
                      onClick={() => markSent(r)}
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white hover:bg-emerald-700"
                    >
                      {sendingId === r.id ? "…" : r.sent_at ? "Resend" : "Send"}
                    </a>
                  ) : (
                    <span className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-400">No phone</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
