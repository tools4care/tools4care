const CUSTOMER_COLUMNS = "id,nombre,negocio,telefono,email,direccion,balance";

// supabase-js queries have no built-in timeout. On a degraded (not fully
// dead) connection a page of this fetch can hang well past what feels
// responsive instead of failing fast — this used to mean the offline
// client cache used for search while offline could silently stay stale
// (or empty) forever because prepareOfflineData() never got a chance to
// finish and retry. Racing each page bounds how long a bad connection can
// block the whole offline-prep flow.
function withPageTimeout(promise, ms = 8000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("offline-prep-timeout")), ms)),
  ]);
}

export async function fetchAllCustomersForOffline(db, {
  view = "clientes_balance_v2",
  pageSize = 1000,
  maxRows = 10000,
} = {}) {
  const all = [];

  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await withPageTimeout(
      db
        .from(view)
        .select(CUSTOMER_COLUMNS)
        .order("nombre", { ascending: true })
        .range(from, Math.min(from + pageSize - 1, maxRows - 1))
    );

    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    all.push(...page);
    if (page.length < pageSize) break;
  }

  return all;
}
