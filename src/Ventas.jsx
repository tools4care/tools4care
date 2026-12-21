// src/Ventas.jsx - PARTE 1 DE 3 (Imports, Constantes, Helpers)
import { lazy, Suspense, useEffect, useState, useRef, useMemo, useCallback } from "react";
import { useToast } from "./hooks/useToast";
import { supabase } from "./supabaseClient";
import { useVan } from "./hooks/VanContext";
import { useUsuario } from "./UsuarioContext";
import { usePermisos } from "./hooks/usePermisos";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getClientHistory, evaluateCredit } from "./agents/creditAgent";
import { evaluarReglasCredito, generarPlanPago, buildPaymentAgreementSMS } from "./lib/creditRulesEngine";
import { getAcuerdosResumen, getAcuerdosActivos, crearAcuerdo, aplicarPagoAAcuerdos, actualizarVencidas, getDiasDeudaMasVieja, isAgreementSystemAvailable } from "./lib/paymentAgreements";
import { getCxcCliente, subscribeClienteLimiteManual } from "./lib/cxc";
import { computeSaleFinancials, calcularPagoMinimo, policyLimit, getClientBalance, r2 } from "./lib/saleFinancials";
import { isCloudPendingSale, resolvePendingSaleClient } from "./lib/pendingSale";
import { logAudit } from "./lib/auditLog";
import { createSubmitGuard } from "./lib/submitGuard";
import { usePendingSalesCloud } from "./hooks/usePendingSalesCloud";
import { useStoreMode } from "./hooks/useStoreMode";
import { useLocationSettings } from "./hooks/useLocationSettings";
import { buildCustomerDisplaySnapshot, publishCustomerDisplay } from "./lib/customerDisplay";
import { isPoleDisplayEnabled, reconnectPoleDisplay, writePoleDisplay } from "./lib/poleDisplay";
import { getMoneyAppliedToSale, getReturnLineUnit, getReturnQuote } from "./lib/returnPricing";
import {
  getStoredStoreCashSessionIdForDevice,
  getStoreDeviceId,
  resolveOpenStoreCashSession,
} from "./lib/storeRegister";
import { useProductosHabituales } from "./hooks/useProductosHabituales";
import { useSyncGlobal } from "./hooks/SyncContext";
import { checkServerReachable, reportConnectionFailure } from "./utils/networkStatus";
import { sendInvoiceEmailForVenta } from "./lib/invoiceEmail";
import { resolveTenantBrand } from "./lib/tenantBrand";
import { fetchAllCustomersForOffline } from "./utils/offlinePreparation";
import {
  createTerminalPaymentSession,
  createManualCardCheckout,
  chargeSavedPaymentMethod,
  clearPendingSaleCardPayment,
  getTerminalFeatureStatus,
  getSavedPaymentMethods,
  getPendingSaleCardPayment,
  openManualCardCheckout,
  openTerminalCompanion,
  savePendingSaleCardPayment,
  shareManualCardCheckout,
  waitForManualCardCheckout,
  waitForTerminalPayment,
} from "./lib/terminalPayments";
import {
  barcodeVariants,
  compactSearchTerm,
  exactCodeMatches,
  filterProductRowsLocal,
  hasExactCodeMatch,
  isCodeLikeSearch,
} from "./utils/productSearch";
import {
  clientDigits,
  findClientIdsByPhone,
  filterClientsLocal,
  isPhoneLikeSearch,
  phoneIdFilter,
  phoneSearchVariants,
} from "./utils/clientSearch";
const BarcodeScanner = lazy(() => import("./BarcodeScanner").then((module) => ({ default: module.BarcodeScanner })));
const AgreementModal = lazy(() => import("./components/AgreementModal"));
const CreditRiskPanel = lazy(() => import("./components/CreditRiskPanel"));
const ClientPaymentView = lazy(() => import("./components/ClientPaymentView"));


// MODO OFFLINE
import { useOffline } from "./hooks/useOffline";
import {
  guardarVentaOffline,
  guardarClientesCache,
  ajustarClienteBalanceLocal,
  guardarInventarioVan,
  obtenerInventarioVan,
  descontarInventarioVanLocal,
  guardarTopProductos,
  obtenerTopProductos,
  obtenerClientesCache,
  obtenerMetaClientesCache,
  obtenerMetaInventarioVan,
  guardarReciboPendiente,
  obtenerRecibosPendientes,
  eliminarReciboPendiente,
} from "./utils/offlineDB";

/* ========================= Config & Constantes ========================= */
const PAYMENT_METHODS = [
  { key: "efectivo",      label: "💵 Cash" },
  { key: "tarjeta",       label: "💳 Card" },
  { key: "transferencia", label: "🏦 Transfer" },
  { key: "cheque",        label: "🧾 Check" },
  { key: "otro",          label: "💰 Other" },
];

// Sub-methods shown when Transfer is selected (for cierre breakdown)
const TRANSFER_SUBS = [
  { key: "zelle",    label: "Zelle",     color: "bg-purple-600" },
  { key: "cashapp",  label: "Cash App",  color: "bg-green-600"  },
  { key: "venmo",    label: "Venmo",     color: "bg-blue-600"   },
  { key: "applepay", label: "Apple Pay", color: "bg-gray-800"   },
];

const STORAGE_KEY = "pending_sales";
// Migration mode is toggled via the admin-only button — no secret code needed

const COMPANY_NAME    = import.meta?.env?.VITE_COMPANY_NAME    || "Tools4CareMovil";
const COMPANY_EMAIL   = import.meta?.env?.VITE_COMPANY_EMAIL   || "Tools4care@gmail.com";
const COMPANY_PHONE   = import.meta?.env?.VITE_COMPANY_PHONE   || "";
const COMPANY_ADDRESS = import.meta?.env?.VITE_COMPANY_ADDRESS || "";
const EMAIL_MODE = (import.meta?.env?.VITE_EMAIL_MODE || "mailto").toLowerCase();
const OFFLINE_REFRESH_MS = 6 * 60 * 60 * 1000;
const CLIENT_BALANCE_VIEW = "clientes_balance_v2";

/* ========================= Stripe QR Payment Helpers ========================= */
const CHECKOUT_FN_URL =
  "https://gvloygqbavibmpakzdma.functions.supabase.co/create_checkout_session";
const CHECK_FN_URL =
  "https://gvloygqbavibmpakzdma.functions.supabase.co/check_checkout_session";

const extraHeaders = {};

async function withTimeout(run, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort("timeout"), ms);
  try {
    return await run(ctrl.signal);
  } finally {
    clearTimeout(t);
  }
}

// supabase-js queries have no built-in timeout — on a dead connection (bars
// but no data, common at real stops) the browser can leave a fetch pending
// for a very long time instead of failing fast. Racing every network call
// on the offline-critical paths (client search, product load) against this
// guarantees they fail fast into their existing cache-fallback / error
// handling instead of leaving the screen stuck with a spinner forever.
function withNetworkTimeout(promise, ms = 5000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("network-timeout")), ms)),
  ]);
}

async function createStripeCheckoutSession(amount, description = "Pago de venta") {
  const num = Number(amount);
  if (!Number.isFinite(num)) throw new Error("Amount inválido");

  const cents = Math.round(num * 100);
  if (!Number.isInteger(cents) || cents <= 0) {
    throw new Error("Amount debe ser mayor a 0");
  }

  const success_url = `${window.location.origin}/payment-success`;
  const cancel_url = `${window.location.origin}/payment-cancelled`;

  const doFetch = (signal) =>
    fetch(CHECKOUT_FN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify({
        amount: cents,
        currency: "usd",
        description: String(description || "Pago de venta").slice(0, 120),
        success_url,
        cancel_url,
      }),
      signal,
    });

  let res, data;
  try {
    res = await withTimeout(doFetch);
  } catch (e) {
    throw new Error(`No se pudo conectar con la función (create_checkout_session): ${e?.message || e}`);
  }

  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const msg = data?.error || `HTTP ${res.status} creando Checkout Session`;
    throw new Error(msg);
  }
  const returnedSessionId = data?.sessionId || data?.session_id;
  if (!data?.url || !returnedSessionId) {
    throw new Error("Respuesta inválida de create_checkout_session (faltan url/sessionId)");
  }

  return { url: data.url, sessionId: returnedSessionId };
}

async function checkStripeCheckoutStatus(sessionId) {
  if (!sessionId) return { ok: false, error: "sessionId requerido" };

  const doFetch = (signal) =>
    fetch(CHECK_FN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify({ session_id: sessionId }),
      signal,
    });

  let res, data;
  try {
    res = await withTimeout(doFetch);
  } catch (e) {
    return { ok: false, error: `No se pudo conectar (check_checkout_session): ${e?.message || e}` };
  }

  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok || !data?.ok) {
    return { ok: false, error: data?.error || `HTTP ${res.status} al verificar Checkout Session` };
  }

  return {
    ok: true,
    status: data.status,
    paid: !!data.paid,
    amount: data.amount,
    currency: data.currency,
    payment_status: data.payment_status,
    session_status: data.session_status,
  };
}

async function generateQRCode(text) {
  try {
    const { default: QRCode } = await import("qrcode");
    const qrDataUrl = await QRCode.toDataURL(text, {
      width: 300,
      margin: 2,
      color: { dark: "#000000", light: "#FFFFFF" },
    });
    return qrDataUrl;
  } catch (err) {
    console.error("Error generating QR:", err);
    return null;
  }
}

/* ========================= Helpers de negocio ========================= */
function fmt(n) {
  return `$${Number(n || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function unitPriceFromProduct({ base, pct, bulkMin, bulkPrice }, qty) {
  const q = Number(qty || 0);
  const hasBulk = bulkMin != null && bulkPrice != null && q >= Number(bulkMin);
  if (hasBulk) return r2(bulkPrice);
  const pctNum = Number(pct || 0);
  if (pctNum > 0) return r2(base * (1 - pctNum / 100));
  return r2(base);
}

const firstNumber = (arr, def = 0, acceptZero = false) => {
  for (const v of arr) {
    const n = Number(v);
    if (Number.isFinite(n) && (acceptZero ? n >= 0 : n > 0)) return n;
  }
  return def;
};

function extractPricingFromRow(row) {
  const p = row?.productos ?? row ?? {};
  const base = firstNumber(
    [
      p.precio, row?.precio,
      p.precio_unit, row?.precio_unit,
      p.price, row?.price,
      p.bulk_unit_price, row?.bulk_unit_price,
    ],
    0,
    false
  );

  const pct = firstNumber([p.descuento_pct, row?.descuento_pct], 0, true);

  const bulkMin =
    p?.bulk_min_qty != null
      ? Number(p.bulk_min_qty)
      : row?.bulk_min_qty != null
      ? Number(row.bulk_min_qty)
      : null;

  const bulkPrice = firstNumber([p.bulk_unit_price, row?.bulk_unit_price], null, false) ?? null;

  return { base, pct, bulkMin, bulkPrice };
}

function computeUnitPriceFromRow(row, qty = 1) {
  const pr = extractPricingFromRow(row);
  let base = Number(pr.base || 0);

  if ((!base || base <= 0) && pr.bulkPrice && (!pr.bulkMin || qty >= Number(pr.bulkMin))) {
    base = Number(pr.bulkPrice);
  }
  if (!base || !Number.isFinite(base)) return 0;

  return unitPriceFromProduct(
    { base, pct: pr.pct, bulkMin: pr.bulkMin, bulkPrice: pr.bulkPrice },
    qty
  );
}

function getCreditNumber(c) {
  return c?.credito_id || c?.id || "—";
}

/* =================== localStorage / SMS / Email =================== */
function safeParseJSON(str, fallback) {
  try {
    const v = JSON.parse(str);
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function readPendingLS() {
  return safeParseJSON(localStorage.getItem(STORAGE_KEY) || "[]", []);
}

function writePendingLS(arr) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(arr.slice(0, 10)));
  } catch {}
}

function removePendingFromLSById(id) {
  const cur = readPendingLS();
  const filtered = id ? cur.filter((x) => x.id !== id) : cur;
  writePendingLS(filtered);
  return filtered;
}

function upsertPendingInLS(newPending) {
  const cur = readPendingLS();
  const filtered = cur.filter((x) => x.id !== newPending.id);
  const next = [newPending, ...filtered].slice(0, 10);
  writePendingLS(next);
  return next;
}

/* ===== CxC helpers ===== */
const makeUUID = () =>
  (crypto?.randomUUID?.()) ||
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

async function registrarPagoCxC({ cliente_id, monto, metodo, van_id }) {
  const idem = makeUUID();
  try {
    const { error } = await supabase.rpc("cxc_registrar_pago", {
      p_cliente_id: cliente_id,
      p_monto: Number(monto),
      p_metodo: metodo || "mix",
      p_van_id: van_id || null,
      p_idem: idem,
    });
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    if (err?.code === "42883") {
      const { error: e2 } = await supabase.from("pagos").insert([{
        cliente_id,
        monto: Number(monto),
        metodo_pago: metodo || "mix",
        fecha_pago: new Date().toISOString(),
        van_id: van_id || null,
      }]);
      if (e2) throw e2;
      return { ok: true, fallback: true };
    }
    throw err;
  }
}


/* ========================= SMS / Email helpers ========================= */
function isIOS() {
  const ua = navigator.userAgent || navigator.vendor || "";
  return /iPad|iPhone|iPod|Macintosh/.test(ua);
}

// Desktop browsers (Windows, Linux, and most Mac setups) have no handler
// for the sms: scheme — clicking the link is a silent no-op, not an error,
// so sendSmsIfPossible() would otherwise report "opened: true" as if the
// text had actually gone out. Only attempt the deep link on an actual
// phone/tablet; everywhere else, copy the message so the cashier can see
// clearly that they need to send it themselves.
function isMobileDevice() {
  const ua = navigator.userAgent || navigator.vendor || "";
  return /iPad|iPhone|iPod|Android/.test(ua);
}

function normalizePhoneE164ish(raw, defaultCountry = "1") {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  const withCc = digits.length === 10 ? defaultCountry + digits : digits;
  return withCc.startsWith("+") ? withCc : `+${withCc}`;
}

function buildSmsUrl(phone, message) {
  const target = normalizePhoneE164ish(phone, "1");
  if (!target) return null;
  const body = encodeURIComponent(String(message || ""));
  const sep = isIOS() ? "&" : "?";
  return `sms:${target}${sep}body=${body}`;
}

async function sendSmsIfPossible({ phone, text }) {
  if (!phone || !text) return { ok: false, reason: "missing_phone_or_text" };
  if (!isMobileDevice()) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, copied: true }; // caller shows toast
    } catch {
      return { ok: false, reason: "clipboard_failed" };
    }
  }
  const href = buildSmsUrl(phone, text);
  if (!href) return { ok: false, reason: "invalid_sms_url" };
  try {
    const a = document.createElement("a");
    a.href = href;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { ok: true, opened: true };
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, copied: true }; // caller shows toast
    } catch {
      return { ok: false, reason: "popup_blocked_and_clipboard_failed" };
    }
  }
}

function buildMailtoUrl(to, subject, body) {
  if (!to) return null;
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

async function sendEmailSmart({ to, subject, html, text, from, company }) {
  if (!to) return { ok: false, reason: "missing_email" };

  if (EMAIL_MODE === "edge") {
    try {
      const { data, error } = await supabase.functions.invoke("send-receipt", {
        body: { to, subject, html, text, from: from || COMPANY_EMAIL, company: company || COMPANY_NAME },
      });
      if (error) throw error;
      return { ok: true, via: "edge", data };
    } catch (e) {
      console.warn("Edge email failed, fallback a mailto:", e?.message || e);
    }
  }

  // Use same anchor-click trick as SMS — avoids popup-blocker on iOS/Android
  const mailto = buildMailtoUrl(to, subject, text);
  if (mailto) {
    try {
      const a = document.createElement("a");
      a.href = mailto;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      return { ok: true, via: "mailto" };
    } catch {
      // fall through to clipboard fallback
    }
  }
  if (text) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, via: "mailto-copy" }; // caller shows toast
    } catch {
      return { ok: false, reason: "mailto_failed_and_clipboard_failed" };
    }
  }
  return { ok: false, reason: "mailto_failed" };
}


/* ========================= Thermal Printer / Cash Drawer ========================= */
function printThermalReceipt(payload) {
  const {
    saleId,
    clientName, creditNumber, dateStr, pointOfSaleName,
    items = [], saleTotal, paid, change,
    prevBalance, saleRemaining, newDue,
    creditLimit, availableBefore, availableAfter,
    // payment breakdown (populated from saveSale)
    paymentMethod, pagoEfectivo, pagoTarjeta, pagoTransferencia,
    // Tenant branding — falls back to Tools4Care's own constants below when
    // absent, so any caller that doesn't pass these keeps today's output.
    companyName, companyEmail,
  } = payload || {};
  const brandName = companyName || COMPANY_NAME;
  const brandEmail = companyEmail || COMPANY_EMAIL;

  const fmtR = (n) => `$${Number(n || 0).toFixed(2)}`;

  // ── Items table rows ────────────────────────────────────────────────────────
  const itemsHTML = (items || []).map((it, i) => `
    <tr style="background:${i % 2 === 0 ? "#fff" : "#f9f9f9"}">
      <td style="padding:3px 2px;max-width:150px;word-break:break-word;font-size:11px;">${it.name || "—"}</td>
      <td style="padding:3px 2px;text-align:center;font-size:11px;">${it.qty}</td>
      <td style="padding:3px 2px;text-align:right;font-size:11px;">${fmtR(it.unit)}</td>
      <td style="padding:3px 2px;text-align:right;font-weight:bold;font-size:11px;">${fmtR(it.subtotal)}</td>
    </tr>`
  ).join("");

  // ── Payment breakdown rows (only show methods with amount > 0) ───────────────
  const payRows = [
    { label: "Cash",         val: pagoEfectivo    },
    { label: "Card",         val: pagoTarjeta     },
    { label: "Transfer",     val: pagoTransferencia },
  ]
    .filter(r => Number(r.val || 0) > 0)
    .map(r => `<div style="display:flex;justify-content:space-between;font-size:11px;padding:1px 0;">
      <span style="color:#000;">&nbsp;&nbsp;${r.label}:</span>
      <span>${fmtR(r.val)}</span>
    </div>`)
    .join("");

  // Fallback: if no breakdown available, show single "Paid" line
  const paymentSection = payRows
    ? payRows
    : `<div style="display:flex;justify-content:space-between;font-size:11px;">
        <span>Paid:</span><span class="bold">${fmtR(paid)}</span>
       </div>`;

  // ── Receipt number (short, uppercase) ──────────────────────────────────────
  const receiptNum = saleId ? saleId.slice(0, 8).toUpperCase() : "—";

  // ── Date formatted nicely ──────────────────────────────────────────────────
  const now = new Date();
  const displayDate = dateStr || now.toLocaleDateString("en-US", {
    weekday: "short", year: "numeric", month: "short", day: "numeric"
  });
  const displayTime = now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

  const html = `<!DOCTYPE html>
<html><head>
<meta charset="UTF-8">
<style>
  @page { size: 80mm auto; margin: 2mm 3mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Courier New', monospace;
    font-size: 12px;
    width: 74mm;
    margin: 0;
    color: #000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .center  { text-align: center; }
  .right   { text-align: right; }
  .bold    { font-weight: bold; }
  .row     { display: flex; justify-content: space-between; padding: 2px 0; }
  .divider-solid { border-top: 1.5px solid #000; margin: 5px 0; }
  .divider-dash  { border-top: 1px dashed #555; margin: 4px 0; }
  table    { width: 100%; border-collapse: collapse; }
  th       { font-size: 10px; text-transform: uppercase; letter-spacing: .5px;
             border-bottom: 1.5px solid #000; border-top: 1.5px solid #000;
             padding: 3px 2px; background: #000; color: #fff; }
  .total-row td {
    font-weight: 900; font-size: 14px;
    border-top: 1.5px solid #000; padding: 4px 2px;
  }
  /* CHANGE box — black background, high contrast */
  .change-box {
    background: #000; color: #fff;
    text-align: center; padding: 7px 4px; margin: 6px 0;
  }
  .change-box .lbl  { font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; }
  .change-box .amt  { font-size: 30px; font-weight: 900; letter-spacing: 3px; line-height: 1.1; }
  /* BALANCE DUE box */
  .balance-box {
    border: 2.5px solid #000; padding: 5px; margin: 5px 0; text-align: center;
  }
  .balance-box .lbl { font-size: 9px; letter-spacing: 1.5px; text-transform: uppercase; }
  .balance-box .amt { font-size: 22px; font-weight: 900; }
  /* Credit info */
  .credit-row { display:flex; justify-content:space-between; font-size:10px; padding:1px 0; }
  /* Footer */
  .footer { text-align:center; font-size:10px; margin-top:6px; }
  .footer .tagline { font-size:11px; font-weight:bold; margin-bottom:2px; }
  .footer .policy  { font-size:10px; color:#000; margin-top:3px; line-height:1.4; }
</style>
</head><body>

<!-- ═══ HEADER ═══════════════════════════════════════════ -->
<div class="center bold" style="font-size:19px;letter-spacing:3px;margin-bottom:1px;">${brandName}</div>
${COMPANY_ADDRESS ? `<div class="center" style="font-size:10px;">${COMPANY_ADDRESS}</div>` : ""}
${COMPANY_PHONE ? `<div class="center" style="font-size:10px;">Tel: ${COMPANY_PHONE}</div>` : ""}
<div class="center" style="font-size:10px;">${brandEmail}</div>

<div class="divider-solid"></div>

<!-- ═══ RECEIPT META ══════════════════════════════════════ -->
<div class="row" style="font-size:10px;">
  <span>Receipt #: <strong>${receiptNum}</strong></span>
  <span>${displayTime}</span>
</div>
<div style="font-size:10px;margin-bottom:2px;">${displayDate}</div>
${pointOfSaleName ? `<div style="font-size:10px;">Location: <strong>${pointOfSaleName}</strong></div>` : ""}

<div class="divider-dash"></div>

<!-- ═══ CUSTOMER ══════════════════════════════════════════ -->
${clientName
  ? `<div style="font-size:11px;"><strong>Customer:</strong> ${clientName}${creditNumber ? `  •  Acct #${creditNumber}` : ""}</div>`
  : `<div class="center" style="font-size:11px;color:#000;">— Walk-in / Quick Sale —</div>`
}

<div class="divider-solid"></div>

<!-- ═══ ITEMS ═════════════════════════════════════════════ -->
<table>
  <thead>
    <tr>
      <th style="text-align:left;width:52%">Description</th>
      <th style="text-align:center;width:10%">Qty</th>
      <th style="text-align:right;width:19%">Unit</th>
      <th style="text-align:right;width:19%">Amount</th>
    </tr>
  </thead>
  <tbody>${itemsHTML}</tbody>
  <tfoot>
    <tr class="total-row">
      <td colspan="2"></td>
      <td style="text-align:right;font-size:12px;">TOTAL</td>
      <td style="text-align:right;font-size:16px;">${fmtR(saleTotal)}</td>
    </tr>
  </tfoot>
</table>

<div class="divider-solid"></div>

<!-- ═══ PAYMENT ═══════════════════════════════════════════ -->
<div style="font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;margin-bottom:2px;">Payment Received</div>
${paymentSection}
<div class="row bold" style="font-size:12px;border-top:1px solid #aaa;margin-top:3px;padding-top:3px;">
  <span>Total Paid:</span>
  <span>${fmtR(paid)}</span>
</div>

${Number(prevBalance||0) > 0
  ? `<div class="row" style="font-size:10px;color:#000;margin-top:2px;">
       <span>Previous Balance:</span><span>${fmtR(prevBalance)}</span>
     </div>` : ""}

${Number(saleRemaining||0) > 0
  ? `<div class="row" style="font-size:10px;">
       <span>Unpaid (this sale):</span><span class="bold">${fmtR(saleRemaining)}</span>
     </div>` : ""}

<!-- CHANGE — big, obvious -->
${Number(change||0) > 0
  ? `<div class="change-box">
       <div class="lbl">Change Due</div>
       <div class="amt">${fmtR(change)}</div>
     </div>`
  : ""}

<!-- BALANCE DUE — prominent box -->
${Number(newDue||0) > 0
  ? `<div class="balance-box">
       <div class="lbl">⚠ Balance Due</div>
       <div class="amt">${fmtR(newDue)}</div>
     </div>`
  : `<div style="text-align:center;font-size:10px;font-weight:bold;color:#000;padding:4px 0;">✓ Paid in Full</div>`}

<!-- Credit info (only if client has a credit account) -->
${Number(creditLimit||0) > 0 ? `
<div class="divider-dash"></div>
<div style="font-size:9px;font-weight:bold;text-transform:uppercase;letter-spacing:.5px;margin-bottom:1px;">Credit Account</div>
<div class="credit-row"><span>Credit Limit:</span><span>${fmtR(creditLimit)}</span></div>
<div class="credit-row"><span>Available After:</span><span>${fmtR(availableAfter)}</span></div>
` : ""}

<div class="divider-solid"></div>

<!-- ═══ FOOTER ════════════════════════════════════════════ -->
<div class="footer">
  <div class="tagline">★ Thank you for your business! ★</div>
  <div>${brandName}</div>
  <div class="policy">
    Returns accepted within 7 days<br>
    with original receipt • Unused condition<br>
    No returns on opened products
  </div>
  <div style="margin-top:4px;font-size:10px;color:#000;">${brandEmail}</div>
</div>

<!-- Feed paper before cut -->
<div style="height:18mm"></div>

</body></html>`;

  // ── Use hidden iframe so no popup window appears ────────────────────────────
  // This avoids the "allow pop-ups" issue and feels more seamless.
  // Chrome will still show its print dialog — to skip it entirely, launch
  // Chrome with the --kiosk-printing flag (see POS setup guide).
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();

  // Small delay to let the iframe render before printing
  iframe.contentWindow.onload = function () {
    setTimeout(function () {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch (e) {
        // Fallback: open in new window if iframe print fails
        const w = window.open("", "_blank", "width=420,height=650");
        if (w) { w.document.write(html); w.document.close(); }
      }
      // Clean up after print dialog closes
      setTimeout(function () {
        try { document.body.removeChild(iframe); } catch (_) {}
      }, 2000);
    }, 250);
  };
}

function openCashDrawer() {
  // Standard approach: trigger a minimal print job.
  // If the cash drawer is connected to the receipt printer (RJ11 port),
  // it opens automatically when any print job is sent to that printer.
  const html = `<!DOCTYPE html><html><head>
    <style>@page{size:80mm 10mm;margin:0}body{width:0;height:0}</style>
  </head><body>
    <script>window.onload=function(){window.print();window.onafterprint=function(){window.close();};}<\/script>
  </body></html>`;
  const w = window.open("", "_blank", "width=1,height=1");
  if (w) { w.document.write(html); w.document.close(); }
}

async function getStockMapForVan(vanId, ids = []) {
  const map = new Map();
  if (!vanId || !Array.isArray(ids) || ids.length === 0) return map;
  let data, error;
  try {
    ({ data, error } = await withNetworkTimeout(supabase
      .from("stock_van")
      .select("producto_id,cantidad")
      .eq("van_id", vanId)
      .in("producto_id", ids), 5000));
  } catch {
    return map;
  }
  if (error || !data) return map;
  data.forEach(r => map.set(r.producto_id, Number(r.cantidad || 0)));
  return map;
}

function composeReceiptMessageEN(payload) {
  const {
    saleId,
    clientName,
    creditNumber,
    dateStr,
    pointOfSaleName,
    items,
    saleTotal,
    paid,
    change,
    prevBalance,
    saleRemaining,
    newDue,
    creditLimit,
    availableBefore,
    availableAfter,
    creditScore,
    storeUrl,
    companyName,
  } = payload;

  const remainingThisSale = Number.isFinite(Number(saleRemaining))
    ? Number(saleRemaining)
    : 0;

  const lines = [];
  lines.push(`${companyName || COMPANY_NAME} — Receipt`);
  lines.push(`Date: ${dateStr}`);
  if (saleId) lines.push(`Ref: #${saleId.slice(0,8).toUpperCase()}`);
  if (pointOfSaleName) lines.push(`Point of sale: ${pointOfSaleName}`);
  if (clientName) lines.push(`Customer: ${clientName} (Credit #${creditNumber || "—"})`);
  lines.push("");
  lines.push("Items:");
  for (const it of items) lines.push(`• ${it.name} — ${it.qty} x ${fmt(it.unit)} = ${fmt(it.subtotal)}`);
  lines.push("");
  lines.push(`Sale total: ${fmt(saleTotal)}`);
  lines.push(`Paid now:   ${fmt(paid)}`);
  if (change > 0) lines.push(`Change:      ${fmt(change)}`);
  lines.push(`Previous balance: ${fmt(prevBalance)}`);
  if (remainingThisSale > 0) lines.push(`Remaining (this sale): ${fmt(remainingThisSale)}`);
  lines.push(`*** Balance due (new): ${fmt(Number(newDue || 0))} ***`);
  if (creditLimit > 0) {
    lines.push("");
    lines.push(`Credit limit:       ${fmt(creditLimit)}`);
    lines.push(`Available before:   ${fmt(availableBefore)}`);
    lines.push(`*** Available now:  ${fmt(availableAfter)} ***`);
  }
  if (Number.isFinite(Number(creditScore))) {
    lines.push(`Credit score:       ${Number(creditScore)}`);
  }
  if (storeUrl) {
    lines.push("");
    lines.push(`We're online! Shop anytime at ${storeUrl}`);
  }
  lines.push("");
  lines.push(`Msg&data rates may apply. Reply STOP to opt out. HELP for help.`);
  return lines.join("\n");
}// src/Ventas.jsx - PARTE 2 DE 3 (Componente Principal, Estados y useEffects)

/* ── Pending Sale Alert Modal ── */
function PendingSaleAlertModal({ client, pendingSale, onResume, onStartNew, onCancel }) {
  const clientName = [client?.nombre, client?.apellido].filter(Boolean).join(" ") || "This customer";
  const cartCount  = Array.isArray(pendingSale?.cart) ? pendingSale.cart.length : 0;
  const total      = Number(pendingSale?.total_estimado || 0);
  const updatedAt  = pendingSale?.updated_at
    ? new Date(pendingSale.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-sm px-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
        {/* Header */}
        <div className="bg-amber-500 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center flex-shrink-0">
              <span className="text-xl">⏸️</span>
            </div>
            <div>
              <div className="text-white font-bold text-base">Pending Sale Found</div>
              <div className="text-amber-100 text-sm">{clientName} has an unfinished order</div>
            </div>
          </div>
        </div>

        {/* Sale summary */}
        <div className="px-6 py-4 border-b border-gray-100">
          <div className="flex items-center justify-between text-sm mb-2">
            <span className="text-gray-500">Items in cart</span>
            <span className="font-bold text-gray-800">{cartCount} {cartCount === 1 ? "item" : "items"}</span>
          </div>
          {total > 0 && (
            <div className="flex items-center justify-between text-sm mb-2">
              <span className="text-gray-500">Estimated total</span>
              <span className="font-bold text-emerald-700">${total.toFixed(2)}</span>
            </div>
          )}
          {updatedAt && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-500">Last updated</span>
              <span className="text-gray-600 font-medium">{updatedAt}</span>
            </div>
          )}
          {Array.isArray(pendingSale?.cart) && pendingSale.cart.length > 0 && (
            <div className="mt-3 bg-amber-50 rounded-xl p-3 border border-amber-100">
              <div className="text-[11px] font-semibold text-amber-700 mb-1.5">Products in pending order:</div>
              <ul className="space-y-1">
                {pendingSale.cart.slice(0, 4).map((item, idx) => (
                  <li key={idx} className="flex items-center justify-between text-xs">
                    <span className="text-gray-700 truncate flex-1 mr-2">
                      {item.nombre || item.productos?.nombre || "Product"}
                    </span>
                    <span className="text-gray-500 shrink-0">× {item.cantidad}</span>
                  </li>
                ))}
                {pendingSale.cart.length > 4 && (
                  <li className="text-[11px] text-gray-400 italic">+{pendingSale.cart.length - 4} more…</li>
                )}
              </ul>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="px-4 pb-4 pt-3 space-y-2.5">
          <button
            onClick={onResume}
            className="w-full flex items-center gap-4 bg-amber-500 hover:bg-amber-600 text-white px-5 py-3.5 rounded-2xl shadow active:scale-[0.98] transition-all"
          >
            <div className="w-9 h-9 bg-white/20 rounded-xl flex items-center justify-center flex-shrink-0">
              <span className="text-lg">▶️</span>
            </div>
            <div className="text-left flex-1">
              <div className="font-bold text-sm">Resume Pending Order</div>
              <div className="text-amber-100 text-xs">Continue where you left off</div>
            </div>
          </button>

          <button
            onClick={onStartNew}
            className="w-full flex items-center gap-4 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-3.5 rounded-2xl shadow active:scale-[0.98] transition-all"
          >
            <div className="w-9 h-9 bg-white/20 rounded-xl flex items-center justify-center flex-shrink-0">
              <span className="text-lg">➕</span>
            </div>
            <div className="text-left flex-1">
              <div className="font-bold text-sm">Start New Sale</div>
              <div className="text-emerald-100 text-xs">Ignore the pending order</div>
            </div>
          </button>

          <button
            onClick={onCancel}
            className="w-full py-3 text-gray-400 text-sm font-medium border border-gray-200 rounded-2xl hover:bg-gray-50 transition-colors"
          >
            Cancel — go back
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Sale Block / Override Modal ── */
const QUICK_OVERRIDE_REASONS = [
  "Client confirmed payment today",
  "Manager approved by phone",
  "Long-time reliable customer",
];

function SaleBlockModal({ type, message, clientRisk, onOverride, onCancel }) {
  const [note, setNote] = useState("");
  const isHard = type === "high_risk" || type === "credit_limit";
  const icon = type === "high_risk" ? "⛔" : type === "credit_limit" ? "🚫" : "⚠️";
  const headerBg = isHard ? "bg-red-700" : "bg-amber-600";
  const btnColor = isHard
    ? "bg-red-600 hover:bg-red-700 focus:ring-red-500"
    : "bg-amber-500 hover:bg-amber-600 focus:ring-amber-400";

  // Show the client's real risk data for high/medium risk blocks — previously
  // this modal only showed a generic canned sentence, with no visibility into
  // *why* the credit agent flagged the client (score, PPR, payment history).
  const showRiskDetail = (type === "high_risk" || type === "medium_risk") && clientRisk && !clientRisk.error;

  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm mx-4 overflow-hidden max-h-[90vh] flex flex-col">
        <div className={`${headerBg} text-white px-6 py-4 shrink-0`}>
          <div className="text-2xl mb-1">{icon} Sale Blocked</div>
          <div className="text-sm opacity-90 whitespace-pre-line">{message}</div>
        </div>
        <div className="p-6 overflow-y-auto">
          {showRiskDetail && (
            <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wide text-gray-500">Why this client is flagged</span>
                <span className="text-sm font-bold text-gray-800">Score {clientRisk.score}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs mb-2">
                <div className="bg-white rounded-lg px-2 py-1.5 border border-gray-100">
                  <div className="text-gray-400">Payment ratio (PPR)</div>
                  <div className="font-bold text-gray-800">{clientRisk.ppr?.ppr != null ? clientRisk.ppr.ppr.toFixed(2) : "—"}</div>
                </div>
                <div className="bg-white rounded-lg px-2 py-1.5 border border-gray-100">
                  <div className="text-gray-400">Days inactive</div>
                  <div className="font-bold text-gray-800">{clientRisk.diasInactivo ?? "—"}</div>
                </div>
                <div className="bg-white rounded-lg px-2 py-1.5 border border-gray-100">
                  <div className="text-gray-400">Days overdue</div>
                  <div className="font-bold text-gray-800">{clientRisk.diasRetraso ?? "—"}</div>
                </div>
                <div className="bg-white rounded-lg px-2 py-1.5 border border-gray-100">
                  <div className="text-gray-400">Available credit</div>
                  <div className="font-bold text-gray-800">{clientRisk.disponible != null ? `$${Number(clientRisk.disponible).toFixed(2)}` : "—"}</div>
                </div>
              </div>
              {Array.isArray(clientRisk.recomendaciones) && clientRisk.recomendaciones.length > 0 && (
                <ul className="text-xs text-gray-600 space-y-0.5">
                  {clientRisk.recomendaciones.slice(0, 3).map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              )}
            </div>
          )}
          <label className="block text-sm font-semibold text-gray-700 mb-2">
            Override reason <span className="text-red-500">*</span>
          </label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {QUICK_OVERRIDE_REASONS.map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => setNote(reason)}
                className="px-2.5 py-1 rounded-full border border-gray-200 text-xs font-semibold text-gray-600 hover:border-blue-300 hover:text-blue-700 hover:bg-blue-50 transition-colors"
              >
                {reason}
              </button>
            ))}
          </div>
          <textarea
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="Enter reason for approving this exception..."
            rows={3}
            autoFocus
            className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-red-400 focus:border-transparent outline-none resize-none"
          />
          <div className="flex gap-3 mt-4">
            <button
              onClick={() => note.trim() && onOverride(note.trim())}
              disabled={!note.trim()}
              className={`flex-1 ${btnColor} text-white font-bold py-3 rounded-xl transition-colors disabled:opacity-40 focus:outline-none focus:ring-2`}
            >
              Approve Exception
            </button>
            <button
              onClick={onCancel}
              className="px-5 py-3 border border-gray-200 hover:border-gray-300 text-gray-600 hover:text-gray-800 font-semibold rounded-xl transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Guest Contact Modal ── */
function GuestContactModal({ onConfirm, onSkip }) {
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const canSend = phone.trim().length >= 7 || email.trim().includes("@");

  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-xs mx-4">
        <h3 className="text-lg font-bold text-gray-800 mb-1">Send Receipt</h3>
        <p className="text-sm text-gray-500 mb-5">
          No client on file. Enter the customer's contact to send them the receipt.
        </p>
        <div className="space-y-3 mb-5">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Phone (SMS)</label>
            <input
              type="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="(978) 000-0000"
              className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-green-500 focus:border-transparent outline-none"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="customer@email.com"
              className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
              onKeyDown={e => e.key === "Enter" && canSend && onConfirm({ telefono: phone.trim() || null, email: email.trim() || null })}
            />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <button
            onClick={() => onConfirm({ telefono: phone.trim() || null, email: email.trim() || null })}
            disabled={!canSend}
            className="flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-40"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>
            Continue
          </button>
          <button
            onClick={onSkip}
            className="text-gray-500 hover:text-gray-700 font-semibold py-2 rounded-xl transition-colors border border-gray-200 hover:border-gray-300 text-sm"
          >
            Skip — don&apos;t send
          </button>
        </div>
      </div>
    </div>
  );
}

/* ========================= Componente Principal ========================= */
export default function Sales() {
  const { van } = useVan();
  const { usuario } = useUsuario();
  // Tenant pilot accounts don't have card payments enabled yet (one shared
  // platform Stripe key, no per-tenant Stripe Connect) — only the platform
  // owner's own business (tenant_id null) can take cards.
  const isTenantUser = Boolean(usuario?.tenant_id);
  const availablePaymentMethods = isTenantUser
    ? PAYMENT_METHODS.filter((m) => m.key !== "tarjeta")
    : PAYMENT_METHODS;
  const { maxDescuentoPct, puedeCancelarVentas, isAdmin } = usePermisos();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast, confirm: confirmDialog } = useToast();
  const {
    syncing: globalSyncing,
    ventasPendientes: offlinePendingCount,
    syncError: globalSyncError,
    sincronizarAhora,
  } = useSyncGlobal();

  // ====================== AGENTE DE CRÉDITO ======================
  const [clientRisk, setClientRisk] = useState(null);
  const [clientBehavior, setClientBehavior] = useState(null);
  const [creditProfile, setCreditProfile] = useState(null);
  const [agentLoading, setAgentLoading] = useState(false);


// ===========================================================
//  FUNCIÓN PRINCIPAL DEL AGENTE DE CRÉDITO (CORREGIDA COMPLETA)
// ===========================================================
async function runCreditAgent(clienteId, montoVenta = 0) {
  try {
    if (!clienteId || isOffline) return;
    setAgentLoading(true);

    // 1) Historial
    const history = await getClientHistory(clienteId);

    // 2) Perfil CxC
    const profile = await getCxcCliente(clienteId);

    setClientBehavior(history);
    setCreditProfile(profile);

    if (!profile) {
      setClientRisk(null);
      setAcuerdosResumen(null);
      setAcuerdosCuotasReales(null);
      setReglasCredito(null);
      setAgentLoading(false);
      return;
    }

    const limite = Number(String(profile.limite).replace(/[^0-9.-]+/g, ""));
    const saldo  = Number(String(profile.saldo).replace(/[^0-9.-]+/g, ""));
    // 3) 🆕 Acuerdos de pago
    let acuerdos = null;
    let reglas = null;

    if (agreementSystemReady) {
      await actualizarVencidas(clienteId);
      acuerdos = await getAcuerdosResumen(clienteId);

      // 🔄 Auto-reconcile: si deuda en acuerdos > saldo CxC real,
      // significa que pagos fueron aplicados a CxC pero no a las cuotas
      const deudaAcuerdos = acuerdos ? Math.round(Number(acuerdos.deuda_en_acuerdos || 0) * 100) / 100 : 0;
      if (deudaAcuerdos > saldo + 0.01 && saldo >= 0) {
        const discrepancia = Math.round((deudaAcuerdos - saldo) * 100) / 100;
        try {
          await aplicarPagoAAcuerdos(clienteId, discrepancia);
          acuerdos = await getAcuerdosResumen(clienteId); // recargar tras reconciliar
        } catch (recErr) {
          console.warn('⚠️ Error reconciliando cuotas:', recErr.message);
        }
      }

      setAcuerdosResumen(acuerdos);

      // Cuotas reales (no aproximadas) del/de los acuerdo(s) activo(s) —
      // tras la consolidación normalmente es uno solo con sus montos y
      // fechas exactas, en vez de reconstruir un calendario estimado.
      try {
        const activosDetalle = await getAcuerdosActivos(clienteId);
        const cuotasReales = activosDetalle
          .flatMap((a) => (a.cuotas_acuerdo || []).map((c) => ({
            ...c,
            acuerdo_id: c.acuerdo_id || a.id,
            acuerdo_estado: a.estado,
          })))
          .filter((c) => Number(c.monto || 0) - Number(c.monto_pagado || 0) > 0.001)
          .sort((a, b) => new Date(a.fecha_vencimiento) - new Date(b.fecha_vencimiento));
        setAcuerdosCuotasReales(cuotasReales);
      } catch (e) {
        console.warn('⚠️ Error cargando cuotas reales:', e.message);
        setAcuerdosCuotasReales(null);
      }

      const diasDeuda = await getDiasDeudaMasVieja(clienteId);
      const montoPagando = payments.reduce((s, p) => s + (p?.toAR ? 0 : Number(p.monto || 0)), 0);

      reglas = evaluarReglasCredito({
        montoVenta: montoVenta || saleTotal,
        saldoActual: saldo,
        limiteBase: limite,
        diasDeuda,
        acuerdos,
        montoPagadoAhora: montoPagando,
      });
      setReglasCredito(reglas);
    }

    // 4) Scoring
    const risk = evaluateCredit({
      saldo,
      limite,
      diasRetraso: profile.diasRetraso || 0,
      montoVenta: montoVenta || saleTotal,
      historialVentas: history.ventasDetalles || [],
      historialPagos: history.pagosDetalles || [],
      lastSaleDate: profile.lastSaleDate || history.lastSaleDate || null,
      acuerdosResumen: acuerdos,
      reglasCredito: reglas,
    });

    setClientRisk(risk);
  } catch (err) {
    console.error("Error en runCreditAgent:", err);
  } finally {
    setAgentLoading(false);
  }
}

  // HOOKS MODO OFFLINE
  const { isOffline } = useOffline();
  const [offlineReady, setOfflineReady] = useState({
    clients: 0,
    products: 0,
    lastPrepared: null,
    loading: false,
    error: "",
  });

  // Usar el sync global (ya activo en LayoutPrivado — no crear instancia duplicada)
// 🆕 PENDING SALES EN LA NUBE (reemplaza localStorage)  // <--- AGREGA //
  const {
    pendingSales: cloudPendingSales,
    loading: cloudPendingLoading,
    stats: pendingStats,
    deviceInfo,
    createPendingSale,
    updatePendingSale,
    upsertPendingSale,
    takePendingSale,
    releasePendingSale,
    completePendingSale,
    cancelPendingSale,
    deletePendingSale,
    refresh: refreshPendingSales,
    forceTakePendingSale,
  } = usePendingSalesCloud();
  /* ---- Estado base ---- */
  const [clientSearch, setClientSearch] = useState("");
  const [debouncedClientSearch, setDebouncedClientSearch] = useState("");
  const [clientLoading, setClientLoading] = useState(false);
  const [clients, setClients] = useState([]);
  const [selectedClient, setSelectedClient] = useState(null);
  const [clientSearchFocused, setClientSearchFocused] = useState(false);
  const [focusedClientIdx, setFocusedClientIdx] = useState(-1);  // keyboard nav – client list
  const clientSearchInputRef = useRef(null);
  const clientSearchSectionRef = useRef(null);
  const clientSearchBlurTimerRef = useRef(null);
  const clientListRef = useRef(null);                            // scroll target – client list
  const clientSearchSeqRef = useRef(0);
  const [focusedProductIdx, setFocusedProductIdx] = useState(-1); // keyboard nav – product list
  const productListRef = useRef(null);                             // scroll target – product list

  const [productSearch, setProductSearch] = useState("");
  const [showScanner, setShowScanner] = useState(false);
  // Same barcode shared by 2+ products (common with generic/import items) —
  // forces an explicit pick instead of silently adding/deducting stock from
  // the wrong one.
  const [codePickerMatches, setCodePickerMatches] = useState(null);
  const [codePickerImages, setCodePickerImages] = useState({});
  const [products, setProducts] = useState([]);
  const [topProducts, setTopProducts] = useState([]);
  const [allProducts, setAllProducts] = useState([]);
  const [allProductsLoading, setAllProductsLoading] = useState(false);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [productError, setProductError] = useState("");
  const [cart, setCart] = useState([]);
  const { productos: productosHabituales } = useProductosHabituales(isOffline ? null : selectedClient?.id);
  const productosHabitualesConStock = useMemo(() => {
    return (productosHabituales || [])
      .map((ph) => ({ ...ph, _row: allProducts.find((p) => p.producto_id === ph.producto_id) }))
      .filter((ph) => ph._row && !cart.some((c) => c.producto_id === ph.producto_id));
  }, [productosHabituales, allProducts, cart]);
  const [notes, setNotes] = useState("");
  const [notebookRequestSummary, setNotebookRequestSummary] = useState([]);
  const [noProductFound, setNoProductFound] = useState("");
  const [productExistsNotInVan, setProductExistsNotInVan] = useState("");
  const [pendingStockIssues, setPendingStockIssues] = useState([]); // items del pendiente con stock insuficiente
  const [discountTarget, setDiscountTarget] = useState(null); // producto_id with open discount input
  const [discountInputVal, setDiscountInputVal] = useState("");

  const [payments, setPayments] = useState([{ forma: "efectivo", monto: 0 }]);
  const [paymentError, setPaymentError] = useState("");
  const [saving, setSaving] = useState(false);
  // Synchronous double-click/double-tap guard for saveSale — the `saving` state above is
  // async (React batches the update), so two clicks fired before the first render commit
  // could both pass a `saving`-only check. This ref is set/read synchronously.
  const submitGuardRef = useRef(null);
  if (!submitGuardRef.current) submitGuardRef.current = createSubmitGuard();

  // Tax toggle per sale (Option A)
  const [taxEnabled, setTaxEnabled] = useState(false);


  // pendingSales ahora viene del hook cloudPendingSales
  const pendingSales = cloudPendingSales;
  const [modalPendingSales, setModalPendingSales] = useState(false);

  useEffect(() => {
    if (!modalPendingSales) return;
    refreshPendingSales({ silent: true });
  }, [modalPendingSales, refreshPendingSales]);
  
  // ID de la venta pendiente actual en la nube
  const [currentCloudPendingId, setCurrentCloudPendingId] = useState(null);


  // 🆕 DEVOLUCIONES: Estados nuevos
const [appMode, setAppMode] = useState('venta'); // 'venta' | 'devolucion'
const [clientSalesHistory, setClientSalesHistory] = useState([]); // Lista de facturas
const [selectedInvoice, setSelectedInvoice] = useState(null); // Factura seleccionada
const [returnQuantities, setReturnQuantities] = useState({}); // { detalle_id: cantidad }
const [returnType, setReturnType] = useState("cash"); // "cash" | "credit"
const [refundMethod, setRefundMethod] = useState("efectivo");
const [returnReason, setReturnReason] = useState("");
const [processingReturn, setProcessingReturn] = useState(false);

// Safest default: unpaid/partially-paid invoices reduce A/R instead of
// pretending money was returned. Paid invoices default to a real refund.
useEffect(() => {
  if (!selectedInvoice) return;
  const invoiceTotal = Number(selectedInvoice.total_venta ?? selectedInvoice.total ?? 0);
  const invoicePaid = Number(selectedInvoice.total_pagado || 0);
  const hasOutstandingBalance = invoiceTotal - invoicePaid > 0.005;
  setReturnType(hasOutstandingBalance && selectedClient?.id ? "credit" : "cash");
}, [selectedInvoice?.id, selectedClient?.id]);

  const [step, setStep] = useState(1);

 const [clientHistory, setClientHistory] = useState({
  has: false,
  ventas: 0,
  pagos: 0,
  loading: false,
  lastSaleDate: null, // 🆕 NUEVO
});


  // ---- CxC de cliente actual
  const [cxcLimit, setCxcLimit] = useState(null);
  const [cxcAvailable, setCxcAvailable] = useState(null);
  const [cxcBalance, setCxcBalance] = useState(null);
  const [clientStoreCredit, setClientStoreCredit] = useState(0);

  // ---- Modo Migración
  const [migrationMode, setMigrationMode] = useState(false);
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustNote, setAdjustNote] = useState("Saldo viejo importado");
  const [savingAdjust, setSavingAdjust] = useState(false);
  // ---- UI
  const [showPaymentDetails, setShowPaymentDetails] = useState(false);
  const [invTick, setInvTick] = useState(0);
  const reloadInventory = () => setInvTick(n => n + 1);

  const [searchingInDB, setSearchingInDB] = useState(false);

  const refreshOfflineReady = useCallback(async () => {
    const [clientsMeta, inventoryMeta] = await Promise.all([
      obtenerMetaClientesCache(),
      obtenerMetaInventarioVan(van?.id),
    ]);
    const timestamps = [clientsMeta.timestamp, inventoryMeta.timestamp].filter(Boolean);
    setOfflineReady((prev) => ({
      ...prev,
      clients: clientsMeta.count,
      products: inventoryMeta.count,
      lastPrepared: timestamps.length ? timestamps.sort().at(-1) : null,
      error: "",
    }));
  }, [van?.id]);

  const prepareOfflineData = useCallback(async ({ silent = false } = {}) => {
    if (!van?.id) return;

    if (!navigator.onLine) {
      await refreshOfflineReady();
      if (!silent) {
        toast.warning("No internet connection. Using saved offline data.");
      }
      return;
    }

    setOfflineReady((prev) => ({ ...prev, loading: true, error: "" }));
    try {
      const [clientes, { data: inventario, error: inventoryError }] = await Promise.all([
        fetchAllCustomersForOffline(supabase, { view: CLIENT_BALANCE_VIEW }),
        withNetworkTimeout(supabase
          .from("stock_van")
          .select("producto_id,cantidad, productos:productos!inner(id,nombre,precio,codigo,marca,descuento_pct,bulk_min_qty,bulk_unit_price)")
          .eq("van_id", van.id)
          .gt("cantidad", 0)
          .order("nombre", { ascending: true, foreignTable: "productos" })
          .limit(1200), 8000),
      ]);

      if (inventoryError) throw new Error(`Inventory: ${inventoryError.message}`);

      const cachedClients = (clientes || []).map((c) => ({
        ...c,
        _saldo_real: Number(c.balance || 0),
      }));
      cachedClientsRef.current = cachedClients;
      clientCacheRef.current = new Map();

      const cachedInventory = (inventario || []).map((row) => ({
        producto_id: row.producto_id,
        cantidad: Number(row.cantidad) || 0,
        productos: {
          id: row.productos?.id,
          nombre: row.productos?.nombre || "",
          precio: Number(row.productos?.precio) || 0,
          codigo: row.productos?.codigo || "",
          marca: row.productos?.marca || "",
          descuento_pct: row.productos?.descuento_pct ?? null,
          bulk_min_qty: row.productos?.bulk_min_qty ?? null,
          bulk_unit_price: row.productos?.bulk_unit_price ?? null,
        },
      }));

      await Promise.all([
        guardarClientesCache(cachedClients),
        guardarInventarioVan(van.id, cachedInventory),
        guardarTopProductos(van.id, cachedInventory.slice(0, 50)),
      ]);

      setAllProducts(cachedInventory);
      setTopProducts(cachedInventory.slice(0, 50));
      setProductsLoaded(cachedInventory.length > 0);
      await refreshOfflineReady();

      if (!silent) {
        toast.success(`Offline ready: ${cachedClients.length} customers and ${cachedInventory.length} products saved.`);
      }
    } catch (err) {
      const message = err?.message || "Could not prepare offline mode.";
      setOfflineReady((prev) => ({ ...prev, error: message }));
      if (!silent) toast.error(message);
    } finally {
      setOfflineReady((prev) => ({ ...prev, loading: false }));
    }
  }, [van?.id, refreshOfflineReady, toast]);

  useEffect(() => {
    refreshOfflineReady();
  }, [refreshOfflineReady]);

  useEffect(() => {
    if (!van?.id || isOffline) return;
    if (offlineReady.loading) return;
    const lastPreparedMs = offlineReady.lastPrepared ? new Date(offlineReady.lastPrepared).getTime() : 0;
    const cacheFresh = lastPreparedMs && Date.now() - lastPreparedMs < OFFLINE_REFRESH_MS;
    // A failed attempt (e.g. one flaky moment on a mobile connection) used to
    // permanently stop auto-retry for the rest of the session — the only way
    // out was the manual "Prepare Offline" button. Instead, back off and try
    // again on its own so a brief bad patch doesn't leave the offline cache
    // stale (or never populated) for the whole shift.
    if (offlineReady.clients > 0 && offlineReady.products > 0 && cacheFresh && !offlineReady.error) return;
    const delay = offlineReady.error ? 30000 : 1200;
    const timer = setTimeout(() => prepareOfflineData({ silent: true }), delay);
    return () => clearTimeout(timer);
  }, [van?.id, isOffline, offlineReady.clients, offlineReady.products, offlineReady.lastPrepared, offlineReady.loading, offlineReady.error, prepareOfflineData]);


  // ---- STRIPE QR Estados
  const [showQRModal, setShowQRModal] = useState(false);
  const [qrCodeData, setQRCodeData] = useState(null);
  const [qrPaymentIntent, setQRPaymentIntent] = useState(null);
  const [qrAmount, setQRAmount] = useState(0);
  const [qrPaymentIndex, setQRPaymentIndex] = useState(null);
  const [qrPollingActive, setQRPollingActive] = useState(false);
  const qrPollingIntervalRef = useRef(null);
 // 🆕 AGREGAR ESTO: Referencia para el timer del auto-save
  const autoSaveTimerRef = useRef(null);
  // Ref para el input de búsqueda de productos (focus management)
  const productSearchRef = useRef(null);
  const productSearchSeqRef = useRef(0);
  const productStepRefreshRef = useRef(null);
  // Ref para nota de excepción (override de bloqueo de venta)
  const saleOverrideRef = useRef(null);
  // 🆕 ESTADOS PARA FEE DE TARJETA
  const [applyCardFee, setApplyCardFee] = useState({});
  const [cardFeePercentage, setCardFeePercentage] = useState(3);
  const [terminalFeatures, setTerminalFeatures] = useState({
    android_tap_to_pay_enabled: false,
    saved_cards_enabled: false,
  });
  const [terminalPaymentIndex, setTerminalPaymentIndex] = useState(null);
  const [savedPaymentMethods, setSavedPaymentMethods] = useState([]);

  useEffect(() => {
    if (isOffline) return;
    let active = true;
    getTerminalFeatureStatus().then((status) => {
      if (active) setTerminalFeatures(status);
    });
    return () => { active = false; };
  }, [isOffline]);

  const refreshSavedPaymentMethods = useCallback(async () => {
    if (!selectedClient?.id || isOffline) {
      setSavedPaymentMethods([]);
      return;
    }
    try {
      setSavedPaymentMethods(await getSavedPaymentMethods(selectedClient.id));
    } catch (error) {
      console.warn("Could not load saved payment methods", error);
      setSavedPaymentMethods([]);
    }
  }, [selectedClient?.id, isOffline]);

  useEffect(() => {
    refreshSavedPaymentMethods();
  }, [refreshSavedPaymentMethods]);

  useEffect(() => {
    if (isOffline) return;
    const pending = getPendingSaleCardPayment();
    const returnSessionId = searchParams.get("terminal_return");
    // The Android companion returns to /ventas?terminal_return=… . In some
    // Android/browser combinations the original tab is recreated and its
    // local marker is lost, so seed a recovery marker from the signed return
    // URL. This only reads the idempotent session status; it never creates a
    // second payment.
    let recovery = pending;
    if (!recovery && returnSessionId) {
      recovery = {
        sessionId: returnSessionId,
        paymentIndex: 0,
        clienteId: selectedClient?.id || null,
        baseAmount: 0,
        chargedAmount: 0,
      };
      savePendingSaleCardPayment(recovery);
    }
    if (returnSessionId) setSearchParams({}, { replace: true });
    if (!recovery || (recovery.clienteId && selectedClient?.id && recovery.clienteId !== selectedClient.id)) return;
    let active = true;
    setTerminalPaymentIndex(recovery.paymentIndex ?? 0);
    waitForTerminalPayment(recovery.sessionId, { timeoutMs: 120_000 }).then((result) => {
      if (!active) return;
      const index = Number.isInteger(recovery.paymentIndex) ? recovery.paymentIndex : 0;
      const approvedAmount = Number(result.amount_cents || 0) / 100;
      const baseAmount = Number(recovery.baseAmount || 0) || approvedAmount;
      setPayments((current) => current.map((payment, i) => i === index ? {
        ...payment, forma: "tarjeta", monto: baseAmount,
        referencia: recovery.sessionId, terminalSessionId: recovery.sessionId, terminalStatus: result.status,
      } : payment));
      clearPendingSaleCardPayment();
      toast.success(`Tap to Pay confirmed — ${fmt(Number(recovery.chargedAmount || baseAmount || approvedAmount))}. Amount locked; save the sale to finish.`);
    }).catch((error) => {
      if (!active) return;
      const message = error?.message || "Could not restore the Tap to Pay result.";
      // A cancelled/failed session is terminal. Remove the recovery marker so
      // reopening Sales does not replay the same notification forever. Keep
      // the marker for timeouts/reconciliation errors so a later visit can
      // still recover a payment that may have succeeded at Stripe.
      if (/cancelled|canceled|failed/i.test(message)) clearPendingSaleCardPayment();
      toast.error(message);
    }).finally(() => { if (active) setTerminalPaymentIndex(null); });
    return () => { active = false; };
  // `toast` is an object recreated by the ToastProvider on every render. It
  // must not be a dependency here or each polling state update starts another
  // recovery loop and duplicates the same cancellation toast.
  }, [isOffline, selectedClient?.id, searchParams, setSearchParams]);

  // ---- ACUERDOS DE PAGO
const [acuerdosResumen, setAcuerdosResumen] = useState(null);
const [acuerdosCuotasReales, setAcuerdosCuotasReales] = useState(null);
const [agreementAllocationMode, setAgreementAllocationMode] = useState("automatic");
const [selectedAgreementInstallmentIds, setSelectedAgreementInstallmentIds] = useState([]);
const [reglasCredito, setReglasCredito] = useState(null);
const [showAgreementModal, setShowAgreementModal] = useState(false);
const [agreementPlan, setAgreementPlan] = useState(null);
const [showBalanceSummary, setShowBalanceSummary] = useState(false);
const [showCustomerSummaryItems, setShowCustomerSummaryItems] = useState(false);
const [agreementException, setAgreementException] = useState(false);
const [agreementExceptionNote, setAgreementExceptionNote] = useState("");
const [agreementSystemReady, setAgreementSystemReady] = useState(false);
const [pendingAgreementData, setPendingAgreementData] = useState(null);

useEffect(() => {
  setAgreementAllocationMode("automatic");
  setSelectedAgreementInstallmentIds([]);
}, [selectedClient?.id]);

  // ---- CHANNEL SELECTION MODAL (receipt send)
  const [channelModal, setChannelModal] = useState(null); // { hasPhone, hasEmail, resolve }

  // ---- GUEST CONTACT MODAL (venta sin cliente)
  const [guestContactModal, setGuestContactModal] = useState(null); // { resolve }

  // ---- POS ACTIONS (shown after sale saved: print, SMS, email, drawer)
  const [showPOSActions, setShowPOSActions] = useState(false);
  const lastReceiptRef = useRef(null); // stores last receipt payload for reprint

  // Sale receipts queued while offline (no network to send SMS/email at the
  // time of sale) — surfaced so the cashier can send them once reconnected.
  const [pendingReceipts, setPendingReceipts] = useState([]);
  const [showPendingReceipts, setShowPendingReceipts] = useState(false);
  const [sendingReceiptId, setSendingReceiptId] = useState(null);

  const refreshPendingReceipts = useCallback(async () => {
    try {
      setPendingReceipts(await obtenerRecibosPendientes());
    } catch {
      // non-fatal — the banner just won't show until next refresh
    }
  }, []);

  useEffect(() => {
    refreshPendingReceipts();
  }, [refreshPendingReceipts]);

  // Reconnected — remind the cashier there are receipts waiting to go out.
  const wasOfflineRef = useRef(isOffline);
  useEffect(() => {
    if (wasOfflineRef.current && !isOffline) {
      refreshPendingReceipts().then(() => {
        obtenerRecibosPendientes().then((list) => {
          if (list.length > 0) {
            toast.info(`Back online — ${list.length} sale receipt${list.length > 1 ? "s" : ""} waiting to send.`, 6000);
          }
        });
      });
    }
    wasOfflineRef.current = isOffline;
  }, [isOffline, refreshPendingReceipts, toast]);

  async function sendPendingReceipt(receipt, channel) {
    setSendingReceiptId(receipt._offline_id);
    try {
      const text = composeReceiptMessageEN(receipt.payload || {});
      if (channel === "sms") {
        const res = await sendSmsIfPossible({ phone: receipt.telefono, text });
        if (res.copied) toast.info("Text copied — open your Messages app and paste.");
        else if (!res.ok) throw new Error(res.reason || "Could not send SMS");
      } else {
        const subject = `${COMPANY_NAME} — Receipt`;
        const res = await sendEmailSmart({ to: receipt.email, subject, html: text, text });
        if (res?.via === "mailto-copy") toast.info("Email content copied — open your email app and paste.");
      }
      await eliminarReciboPendiente(receipt._offline_id);
      await refreshPendingReceipts();
      toast.success("Receipt sent.");
    } catch (e) {
      toast.error("Could not send: " + (e?.message || "unknown error"));
    } finally {
      setSendingReceiptId(null);
    }
  }

  async function dismissPendingReceipt(receipt) {
    await eliminarReciboPendiente(receipt._offline_id);
    await refreshPendingReceipts();
  }

  function renderPendingReceiptsModal() {
    if (!showPendingReceipts) return null;
    return (
      <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b flex items-center justify-between">
            <h3 className="font-bold text-gray-800">Receipts waiting to send</h3>
            <button type="button" onClick={() => setShowPendingReceipts(false)} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
          </div>
          <div className="overflow-y-auto p-4 space-y-3">
            {pendingReceipts.length === 0 && (
              <p className="text-sm text-gray-500 text-center py-6">Nothing pending — all sent.</p>
            )}
            {pendingReceipts.map((r) => {
              const sending = sendingReceiptId === r._offline_id;
              return (
                <div key={r._offline_id} className="border rounded-xl p-3">
                  <div className="font-semibold text-sm text-gray-800">{r.clientName || "Quick sale"}</div>
                  <div className="text-xs text-gray-500 mb-2">
                    ${fmt(r.payload?.saleTotal)} · {new Date(r._offline_timestamp).toLocaleString()}
                  </div>
                  <div className="flex gap-2">
                    {r.telefono && (
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => sendPendingReceipt(r, "sms")}
                        className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold py-2 rounded-lg"
                      >
                        {sending ? "Sending..." : "💬 Send SMS"}
                      </button>
                    )}
                    {r.email && (
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => sendPendingReceipt(r, "email")}
                        className="flex-1 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-bold py-2 rounded-lg"
                      >
                        {sending ? "Sending..." : "✉️ Send Email"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => dismissPendingReceipt(r)}
                      className="px-3 text-xs font-bold text-gray-500 hover:text-gray-700"
                    >
                      Skip
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ---- Invoice email — auto-sent when the client has an email on file;
  // otherwise the POS Actions screen asks for one (walk-in or missing email).
  const [invoiceEmailStatus, setInvoiceEmailStatus] = useState("idle"); // idle | sending | sent | error
  const [invoiceEmailAddress, setInvoiceEmailAddress] = useState("");
  const [manualInvoiceEmail, setManualInvoiceEmail] = useState("");
  const invoiceEmailAttemptedRef = useRef(false);

  // Fires once per completed sale: if the client already has an email on
  // file, send the invoice in the background with no extra tap needed. A
  // sale saved offline has no synced row in facturas_ext yet, so this only
  // runs once back online. The POS Actions screen below covers the other
  // case (walk-in or a client with no email saved) with a manual field.
  useEffect(() => {
    if (!showPOSActions || isOffline || invoiceEmailAttemptedRef.current) return;
    const receipt = lastReceiptRef.current;
    const email = (receipt?.clientEmail || "").trim();
    if (!receipt?.saleId || !email) return;
    invoiceEmailAttemptedRef.current = true;
    setInvoiceEmailStatus("sending");
    setInvoiceEmailAddress(email);
    sendInvoiceEmailForVenta(receipt.saleId, email).then((result) => {
      if (result.ok) {
        setInvoiceEmailStatus("sent");
        toast.success(`Invoice emailed to ${email}`, 4000);
      } else {
        setInvoiceEmailStatus("error");
        console.warn("Auto invoice email failed:", result.error);
      }
    });
  }, [showPOSActions, isOffline, toast]);

  // Caches the resolved store cash register session for this van+user so
  // saveSale() doesn't make a network round trip to re-look it up on every
  // single sale — the open register doesn't change between sales.
  const storeCashSessionCacheRef = useRef({ key: null, session: null });

  // ---- PHYSICAL STORE MODE
  const { storeMode } = useStoreMode();
  const { settings: locationSettings } = useLocationSettings();

  useEffect(() => {
    setTaxEnabled(Boolean(locationSettings.tax_enabled));
  }, [locationSettings.tax_enabled, van?.id]);

  // ---- WALK-IN RETURN (devolucion sin cliente)
  const [walkinDevolucion, setWalkinDevolucion] = useState(false);
  const [walkinSearch, setWalkinSearch] = useState("");
  const [walkinLoading, setWalkinLoading] = useState(false);
  const [invoiceSearch, setInvoiceSearch] = useState(""); // filter inside client history list

  // ---- SALE BLOCK / OVERRIDE MODAL
  const [saleBlockModal, setSaleBlockModal] = useState(null); // { type, message, resolve }

  // ---- PENDING SALE ALERT (when selecting a client that has a pending sale)
  const [pendingSaleAlert, setPendingSaleAlert] = useState(null); // { client, pendingSale }

  // ---- DASHBOARD Y CLIENTES RECIENTES
  const [recentClients, setRecentClients] = useState([]);
  const [todayStats, setTodayStats] = useState({
    sales: 0,
    clients: 0,
    total: 0
  });

  // ---- CACHE DE BÚSQUEDA DE CLIENTES
  const clientCacheRef = useRef(new Map());
  const cachedClientsRef = useRef([]);
  const notebookClientLoadedRef = useRef("");

  // ---- AUTO-FILL PAYMENT
  const [paymentAutoFilled, setPaymentAutoFilled] = useState(false);

  /* ---------- Handle ?new=1 — start a fresh sale ---------- */
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      clearSale();
      setSearchParams({}, { replace: true });
    } else if (searchParams.get("mode") === "return") {
      clearSale();
      setAppMode("devolucion");
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  /* ---------- Open a barber's notebook directly as a new sale ---------- */
  useEffect(() => {
    const clientId = searchParams.get("client");
    const notebookId = searchParams.get("notebook");
    if (!clientId || notebookClientLoadedRef.current === `${clientId}:${notebookId || ""}`) return;
    notebookClientLoadedRef.current = `${clientId}:${notebookId || ""}`;

    (async () => {
      const { data: client, error } = await supabase
        .from(CLIENT_BALANCE_VIEW)
        .select("*")
        .eq("id", clientId)
        .maybeSingle();
      if (error || !client) {
        toast.error("Could not open this barber in Sales.");
        return;
      }
      // handleClientSelect already loads any pending notebook requests for this
      // client on this van, so no need to re-fetch scoped to just this notebookId.
      await handleClientSelect(client);
      setSearchParams({}, { replace: true });
    })();
    // handleClientSelect is intentionally read at execution time; including it
    // would recreate this effect on every render in this legacy component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, setSearchParams, toast]);

  /* ---------- Debounce del buscador de cliente ---------- */
  useEffect(() => {
    const t = setTimeout(
      () => setDebouncedClientSearch(clientSearch.trim()),
      isPhoneLikeSearch(clientSearch) ? 35 : 120
    );
    return () => clearTimeout(t);
  }, [clientSearch]);

  /* ---------- Reset keyboard focus when search query changes ---------- */
  useEffect(() => { setFocusedClientIdx(-1); }, [debouncedClientSearch]);

  /* ---------- Scroll focused client item into view ---------- */
  useEffect(() => {
    if (focusedClientIdx >= 0 && clientListRef.current) {
      const el = clientListRef.current.querySelector(`[data-client-idx="${focusedClientIdx}"]`);
      el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [focusedClientIdx]);

  /* ---------- Reset product keyboard focus when product search changes ---------- */
  useEffect(() => { setFocusedProductIdx(-1); }, [productSearch]);

  /* ---------- Scroll + focus the product item so ↑↓ keep working ---------- */
  useEffect(() => {
    if (focusedProductIdx >= 0 && productListRef.current) {
      const el = productListRef.current.querySelector(`[data-product-idx="${focusedProductIdx}"]`);
      el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      el?.focus(); // give it real DOM focus so onKeyDown fires on subsequent arrows
    }
  }, [focusedProductIdx]);

  const searchClientsInOfflineCache = useCallback(async (term) => {
    const safeTerm = String(term || "").trim().toLowerCase();
    if (safeTerm.length < 2) return [];

    let cachedClientes = cachedClientsRef.current;
    if (!cachedClientes.length) {
      cachedClientes = await obtenerClientesCache();
      cachedClientsRef.current = cachedClientes;
    }
    if (!cachedClientes.length) return [];

    return filterClientsLocal(cachedClientes, safeTerm, 30)
      .map((c) => ({
        ...c,
        _saldo_real: Number(c._saldo_real ?? c.balance ?? 0),
      }));
  }, []);

  useEffect(() => {
    let alive = true;
    obtenerClientesCache().then((cached) => {
      if (!alive || !Array.isArray(cached)) return;
      cachedClientsRef.current = cached;
    });
    return () => {
      alive = false;
    };
  }, [offlineReady.clients]);


  /* ---------- CARGAR CLIENTES RECIENTES ---------- */
  useEffect(() => {
    async function loadRecentClients() {
      if (!van?.id) return;

      if (isOffline) {
        const cached = await obtenerClientesCache();
        setRecentClients(cached.slice(0, 5));
        return;
      }
      
      const { data } = await supabase
        .from('ventas')
        .select(`
          cliente_id,
          created_at,
          clientes:cliente_id (
            id, nombre, telefono, negocio, email, direccion
          )
        `)
        .eq('van_id', van.id)
        .not('cliente_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(20);

      if (!data) return;

      const uniqueClients = [];
      const seen = new Set();
      
      for (const sale of data) {
        if (!seen.has(sale.cliente_id) && sale.clientes) {
          seen.add(sale.cliente_id);
          uniqueClients.push(sale.clientes);
          if (uniqueClients.length >= 5) break;
        }
      }
      
      setRecentClients(uniqueClients);
    }
    
    loadRecentClients();
  }, [van?.id, isOffline]);

  /* ---------- CARGAR ESTADÍSTICAS DEL DÍA ---------- */
  useEffect(() => {
    async function loadTodayStats() {
      if (!van?.id) return;
      if (isOffline) return;
      
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      const { data } = await supabase
        .from('ventas')
        .select('total, cliente_id')
        .eq('van_id', van.id)
        .gte('created_at', today.toISOString());
      
      if (data) {
        const uniqueClients = new Set(data.map(v => v.cliente_id));
        setTodayStats({
          sales: data.length,
          clients: uniqueClients.size,
          total: data.reduce((sum, v) => sum + Number(v.total || 0), 0)
        });
      }
    }
    
    loadTodayStats();
  }, [van?.id, isOffline]);

// Verificar si el sistema de acuerdos está disponible
  useEffect(() => {
    if (isOffline) {
      setAgreementSystemReady(false);
      return;
    }
    isAgreementSystemAvailable().then(setAgreementSystemReady);
  }, [isOffline]);
  /* ---------- CLIENTES (búsqueda OPTIMIZADA con CACHE) ---------- */
  useEffect(() => {
    async function loadClients() {
      const searchId = ++clientSearchSeqRef.current;
      const term = String(debouncedClientSearch || "").trim();

      if (term.length < 2) {
        setClients([]);
        setClientLoading(false);
        return;
      }

      const promoteRecentMatches = (results) => {
        const byId = new Map();
        const recentMatches = filterClientsLocal(recentClients, term, 10);
        for (const row of [...recentMatches, ...(results || [])]) {
          const id = row?.id || row?.cliente_id || `${row?.telefono || ""}:${row?.nombre || ""}`;
          if (!id) continue;
          const existing = byId.get(id);
          byId.set(id, {
            ...(existing || {}),
            ...row,
            balance: row?.balance ?? existing?.balance,
            _saldo_real: row?._saldo_real ?? existing?._saldo_real ?? row?.balance ?? existing?.balance,
            limite_manual: row?.limite_manual ?? existing?.limite_manual,
            limite_politica: row?.limite_politica ?? existing?.limite_politica,
          });
        }
        return filterClientsLocal(Array.from(byId.values()), term, 30)
          .map((c) => ({
            ...c,
            _saldo_real: Number(c._saldo_real ?? c.balance ?? 0),
          }));
      };

      if (clientCacheRef.current.has(term)) {
        setClients(promoteRecentMatches(clientCacheRef.current.get(term)));
        setClientLoading(false);
        // Cached results make typing feel immediate, but their A/R balance can
        // become stale after a sale or payment. Revalidate whenever online.
        if (isOffline) return;
      }

      const memoryResults = promoteRecentMatches(cachedClientsRef.current)
        .map((c) => ({ ...c }));

      if (memoryResults.length > 0) {
        setClients(memoryResults);
        setClientLoading(false);
        if (isOffline) {
          clientCacheRef.current.set(term, memoryResults);
          if (clientCacheRef.current.size > 18) {
            clientCacheRef.current.delete(clientCacheRef.current.keys().next().value);
          }
          return;
        }
      }

      // ✅ OFFLINE: buscar en cache local si no hay conexión
      if (isOffline) {
        try {
          const resultados = await searchClientsInOfflineCache(term);
          if (searchId !== clientSearchSeqRef.current) return;
          if (resultados.length > 0) {
            setClients(resultados);
            clientCacheRef.current.set(term, resultados);
          } else {
            setClients([]);
          }
        } catch (e) {
          if (searchId !== clientSearchSeqRef.current) return;
          console.error('Error buscando en cache offline:', e);
          setClients([]);
        }
        return;
      }

      setClientLoading(true);
      try {
        await withNetworkTimeout((async () => {
        const safe = term.replace(/[(),%]/g, "").slice(0, 80);
        const phoneLike = isPhoneLikeSearch(safe);
        const phoneVariants = phoneSearchVariants(safe);
        const phoneDigits = clientDigits(safe);
        const normalizedPhoneIds = phoneLike
          ? await findClientIdsByPhone(supabase, safe, 100)
          : [];
        const normalizedPhoneFilter = phoneIdFilter("id", normalizedPhoneIds);

        const searchableFields = [
          "nombre", "negocio", "telefono", "email", "direccion",
          "dir_calle", "dir_ciudad", "dir_estado", "dir_zip",
        ];
        const primaryCols =
          "id,nombre,negocio,telefono,email,direccion,dir_calle,dir_ciudad,dir_estado,dir_zip,balance";
        
        const phoneFilters = phoneVariants.map((v) => `telefono.ilike.%${v}%`);
        const primaryOr = phoneLike
          ? [
              ...phoneFilters,
              `telefono.ilike.${phoneDigits}%`,
              normalizedPhoneFilter,
              ...searchableFields.map((field) => `${field}.ilike.%${safe}%`),
            ].filter(Boolean).join(",")
          : searchableFields.map(f => `${f}.ilike.%${safe}%`).join(",");

        let baseData = [];
        let needFallbackNoApellido = false;

        const tokens = safe.split(/\s+/).filter(Boolean);

        const { data: d1, error: e1 } = await supabase
          .from(CLIENT_BALANCE_VIEW)
          .select(primaryCols)
          .or(primaryOr)
          .limit(100);
        if (searchId !== clientSearchSeqRef.current) return;

        if (e1) {
          if (e1.code === "42703") {
            needFallbackNoApellido = true;
          } else {
            console.warn("OR principal falló:", e1);
          }
        } else {
          baseData = d1 || [];
        }

        if (needFallbackNoApellido || baseData.length === 0) {
          const fbFields = ["nombre", "negocio", "telefono", "email", "direccion"];
          const fbCols = "id,nombre,negocio,telefono,email,direccion,balance";
          const fbOr = phoneLike
            ? [
                ...phoneFilters,
                `telefono.ilike.${phoneDigits}%`,
                normalizedPhoneFilter,
                ...fbFields.map((field) => `${field}.ilike.%${safe}%`),
              ].filter(Boolean).join(",")
            : fbFields.map(f => `${f}.ilike.%${safe}%`).join(",");

          const { data: d2, error: e2 } = await supabase
            .from(CLIENT_BALANCE_VIEW)
            .select(fbCols)
            .or(fbOr)
            .limit(100);
          if (searchId !== clientSearchSeqRef.current) return;

          if (e2) {
            console.warn("Fallback OR de clientes también falló:", e2);
          } else {
            baseData = d2 || baseData;
          }
        }

        let andData = [];
        if (baseData.length === 0 && tokens.length >= 2) {
          const { data: dAnd, error: eAnd } = await supabase
            .from(CLIENT_BALANCE_VIEW)
            .select(primaryCols)
            .ilike("nombre", `%${tokens[0]}%`)
            .or(`negocio.ilike.%${tokens.slice(1).join(" ")}%,telefono.ilike.%${tokens.slice(1).join(" ")}%,email.ilike.%${tokens.slice(1).join(" ")}%`)
            .limit(50);
          if (searchId !== clientSearchSeqRef.current) return;
          if (eAnd) {
            if (eAnd.code !== "42703") console.warn("AND nombre + negocio/contacto falló:", eAnd);
          } else {
            andData = dAnd || [];
          }
        }

        let tokenData = [];
        if (tokens.length >= 2) {
          const tokenFilters = tokens
            .slice(0, 4)
            .flatMap((token) => {
              const cleaned = token.replace(/[(),%]/g, "").slice(0, 40);
              return searchableFields.map((field) => `${field}.ilike.%${cleaned}%`);
            })
            .join(",");

          if (tokenFilters) {
            const { data: dTokens, error: eTokens } = await supabase
              .from(CLIENT_BALANCE_VIEW)
              .select(primaryCols)
              .or(tokenFilters)
              .limit(120);
            if (searchId !== clientSearchSeqRef.current) return;
            if (eTokens) {
              if (eTokens.code !== "42703") console.warn("Token search for clients failed:", eTokens);
            } else {
              tokenData = dTokens || [];
            }
          }
        }

        const byId = new Map();
        for (const row of [...(baseData || []), ...andData, ...tokenData]) {
          if (row && row.id != null) byId.set(row.id, row);
        }
        const enriched = promoteRecentMatches(Array.from(byId.values()));

        clientCacheRef.current.set(term, enriched);
        if (clientCacheRef.current.size > 18) {
          clientCacheRef.current.delete(clientCacheRef.current.keys().next().value);
        }

        setClients(Array.isArray(enriched) ? enriched : []);
        })(), 6000);
      } catch (err) {
        if (searchId !== clientSearchSeqRef.current) return;
        console.error("Error searching clients:", err);
        reportConnectionFailure();
        const cachedResults = await searchClientsInOfflineCache(term);
        if (searchId !== clientSearchSeqRef.current) return;
        setClients(cachedResults);
        if (cachedResults.length > 0) {
          toast.info("Sin conexión estable. Mostrando clientes guardados offline.", 4000);
        } else {
          toast.warning("Sin conexión y sin clientes guardados offline para esta búsqueda.", 4000);
        }
      } finally {
        if (searchId === clientSearchSeqRef.current) setClientLoading(false);
      }
    }

    loadClients();
  }, [debouncedClientSearch, isOffline, recentClients, searchClientsInOfflineCache, toast]);

/* ---------- Historial al seleccionar cliente ---------- */
useEffect(() => {
  async function fetchHistory() {
    const id = selectedClient?.id;
    if (!id) {
      setClientHistory({ has: false, ventas: 0, pagos: 0, loading: false, lastSaleDate: null });
      return;
    }

    if (isOffline) {
      const cachedBalance = getClientBalance(selectedClient);
      setClientHistory({
        has: cachedBalance > 0,
        ventas: 0,
        pagos: 0,
        loading: false,
        lastSaleDate: null,
      });
      setCxcLimit(selectedClient?.limite_manual ?? selectedClient?.limite_politica ?? null);
      setCxcAvailable(null);
      setCxcBalance(cachedBalance);
      setClientStoreCredit(0);
      setAcuerdosResumen(null);
      setAcuerdosCuotasReales(null);
      setReglasCredito(null);
      return;
    }
    
// 🆕 DEVOLUCIONES: Si estamos en modo devolución, cargar facturas con tracking de devoluciones
if (appMode === 'devolucion') {
  try {
    // Paso 1: Obtener ventas del cliente (SOLO tipo 'venta', no devoluciones)
    const { data: ventasData, error: ventasError } = await supabase
      .from('ventas')
      .select('id, created_at, total, total_venta, total_pagado, estado_pago, pago, numero_factura')
      .eq('cliente_id', id)
      .eq('van_id', van.id)
      .eq('tipo', 'venta')  // 🔴 FIX: Solo ventas originales
      .order('created_at', { ascending: false })
      .limit(10);

    if (ventasError) throw ventasError;

    if (!ventasData || ventasData.length === 0) {
      setClientSalesHistory([]);
      return;
    }

    const ventaIds = ventasData.map(v => v.id);

    // Paso 2: Obtener detalles de las ventas
    const { data: detallesData, error: detallesError } = await supabase
      .from('detalle_ventas')
      .select('id, venta_id, cantidad, precio_unitario, descuento, subtotal, producto_id')
      .in('venta_id', ventaIds);

    if (detallesError) throw detallesError;

    // Paso 3: Obtener información de productos
    const productoIds = [...new Set(detallesData?.map(d => d.producto_id).filter(Boolean))];
    const { data: productosData } = await supabase
      .from('productos')
      .select('id, nombre')
      .in('id', productoIds);

    const productosMap = new Map(productosData?.map(p => [p.id, p]) || []);

    // 🆕 Paso 4: Obtener cantidades ya devueltas de cada item
    let devolucionesMap = new Map(); // detalle_venta_id -> cantidad_devuelta
    try {
      const { data: devData } = await supabase
        .from('devoluciones_detalle')
        .select('detalle_venta_id, cantidad_devuelta')
        .in('venta_origen_id', ventaIds);

      if (devData) {
        for (const row of devData) {
          const prev = devolucionesMap.get(row.detalle_venta_id) || 0;
          devolucionesMap.set(row.detalle_venta_id, prev + row.cantidad_devuelta);
        }
      }
    } catch {
      // Tabla devoluciones_detalle no existe aún — ignorar silenciosamente
      console.warn('Tabla devoluciones_detalle no disponible aún');
    }

    // 🆕 Paso 5: Obtener total ya devuelto por cada venta
    let devolucionesPorVenta = new Map();
    let reembolsosPorVenta = new Map();
    try {
      const { data: devVentasData } = await supabase
        .from('ventas')
        .select('venta_origen_id, total, estado_pago')
        .eq('tipo', 'devolucion')
        .in('venta_origen_id', ventaIds);

      if (devVentasData) {
        for (const row of devVentasData) {
          const prev = devolucionesPorVenta.get(row.venta_origen_id) || 0;
          devolucionesPorVenta.set(row.venta_origen_id, prev + Number(row.total));
          if (row.estado_pago === "reembolsado") {
            const previousRefund = reembolsosPorVenta.get(row.venta_origen_id) || 0;
            reembolsosPorVenta.set(row.venta_origen_id, previousRefund + Number(row.total));
          }
        }
      }
    } catch {
      console.warn('No se pudieron obtener devoluciones previas');
    }

    // Paso 6: Construir objeto final con tracking de devoluciones
    const ventasConDetalles = ventasData.map(venta => {
      const detalles = (detallesData || [])
        .filter(d => d.venta_id === venta.id)
        .map(d => {
          const cantidadDevuelta = devolucionesMap.get(d.id) || 0;
          return {
            id: d.id,
            cantidad: d.cantidad,
            cantidad_devuelta: cantidadDevuelta,
            cantidad_disponible: d.cantidad - cantidadDevuelta,
            precio_unitario: d.precio_unitario,
            descuento: d.descuento,
            subtotal: d.subtotal,
            producto_id: d.producto_id,
            productos: {
              id: d.producto_id,
              nombre: productosMap.get(d.producto_id)?.nombre || 'Producto eliminado',
            },
          };
        });

      const totalDevuelto = devolucionesPorVenta.get(venta.id) || 0;
      const totalReembolsado = reembolsosPorVenta.get(venta.id) || 0;

      return {
        ...venta,
        detalle_ventas: detalles,
        total_devuelto: totalDevuelto,
        total_reembolsado: totalReembolsado,
        tiene_devoluciones: totalDevuelto > 0,
      };
    });

    setClientSalesHistory(ventasConDetalles);
  } catch (err) {
    console.error("Error fetch history (returns):", err);
    setClientSalesHistory([]);
  }
  return; // Detener flujo normal
}

    // === FLUJO NORMAL DE VENTA (Tu código existente) ===
    setClientHistory((h) => ({ ...h, loading: true }));
    
    const [{ count: vCount }, { count: pCount }, { data: lastSale }] = await Promise.all([
      supabase.from("ventas").select("id", { count: "exact", head: true }).eq("cliente_id", id),
      supabase.from("pagos").select("id", { count: "exact", head: true }).eq("cliente_id", id),
      supabase.from("ventas").select("created_at").eq("cliente_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle()
    ]);
    
    const has = (vCount || 0) > 0 || (pCount || 0) > 0;
    const lastSaleDate = lastSale?.created_at || null;
    
    setClientHistory({ has, ventas: vCount || 0, pagos: pCount || 0, loading: false, lastSaleDate });
  }
  fetchHistory();
}, [selectedClient?.id, appMode, van?.id, isOffline]); // 🆕 AGREGAR 'appMode' Y 'van?.id' a las dependencias

  /* ---------- Traer límite/disponible/saldo ---------- */
  useEffect(() => {
    let disposed = false;
    let sub = null;
    let timer = null;

    async function refreshCxC() {
      const id = selectedClient?.id;
      if (!id) {
        setCxcLimit(null);
        setCxcAvailable(null);
        setCxcBalance(null);
        setClientStoreCredit(0);
        return;
      }
      if (isOffline) {
        const cachedBalance = getClientBalance(selectedClient);
        setCxcLimit(selectedClient?.limite_manual ?? selectedClient?.limite_politica ?? null);
        setCxcAvailable(null);
        setCxcBalance(cachedBalance);
        setClientStoreCredit(0);
        return;
      }
      const info = await getCxcCliente(id);
      if (disposed || !info) return;
      setCxcLimit(info.limite);
      setCxcAvailable(info.disponible);
      setCxcBalance(info.saldo);
      setClientStoreCredit(Math.max(0, Number(info.saldo_favor || 0)));
      setSelectedClient((current) => current?.id === id
        ? { ...current, score_credito: Number(info.score ?? current.score_credito ?? 600) }
        : current);
    }

    function onFocus() { refreshCxC(); }
    function onVisible() { if (!document.hidden) refreshCxC(); }

    refreshCxC();

    if (selectedClient?.id) {
sub = subscribeClienteLimiteManual(selectedClient.id, refreshCxC);
      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", onVisible);
      timer = setInterval(refreshCxC, 20000);
    }

    return () => {
      disposed = true;
      sub?.unsubscribe?.();
      if (timer) clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [selectedClient?.id, isOffline]);

  /* ========== TOP productos ========== */
  function normalizeFromRpc(arr = []) {
    return arr.slice(0, 10).map((p) => {
      const producto_id = p.producto_id ?? p.id ?? p.prod_id ?? null;
      const nombre =
        p.nombre ?? p.producto_nombre ?? p.nombre_producto ?? p.producto ?? "";
      const precio = Number(p.precio ?? p.precio_unit ?? p.price ?? p.unit_price) || 0;
      const codigo = p.codigo ?? p.sku ?? p.codigobarra ?? p.barcode ?? null;
      const marca = p.marca ?? p.brand ?? null;
      const cantidad = Number(p.cantidad_disponible ?? p.cantidad ?? p.stock) || 0;
      return {
        producto_id,
        cantidad,
        productos: {
          id: producto_id,
          nombre,
          precio,
          codigo,
          marca,
          descuento_pct: p.descuento_pct ?? p.discount_pct ?? null,
          bulk_min_qty: p.bulk_min_qty ?? p.bulk_min ?? null,
          bulk_unit_price: p.bulk_unit_price ?? p.bulk_price ?? null,
        },
        nombre,
        precio,
        codigo,
        marca,
      };
    });
  }

  async function enrichTopWithCatalog(rows) {
    const ids = rows.map((r) => r.producto_id).filter(Boolean);
    if (ids.length === 0) return rows;

    const { data: prods, error } = await supabase
      .from("productos")
      .select("id,nombre,precio,codigo,marca,descuento_pct,bulk_min_qty,bulk_unit_price")
      .in("id", ids);
    if (error || !prods) return rows;

    const map = new Map(prods.map((p) => [p.id, p]));

    return rows.map((row) => {
      const p = map.get(row.producto_id);
      if (!p) return row;

      const merged = {
        producto_id: row.producto_id,
        cantidad: row.cantidad,
        productos: {
          id: row.producto_id,
          nombre: row.productos?.nombre ?? p.nombre,
          precio:
            Number.isFinite(Number(row.productos?.precio)) && Number(row.productos?.precio) > 0
              ? Number(row.productos?.precio)
              : Number(p.precio) || 0,
          codigo: row.productos?.codigo ?? p.codigo ?? null,
          marca: row.productos?.marca ?? p.marca ?? null,
          descuento_pct: row.productos?.descuento_pct ?? p.descuento_pct ?? null,
          bulk_min_qty: row.productos?.bulk_min_qty ?? p.bulk_min_qty ?? null,
          bulk_unit_price: row.productos?.bulk_unit_price ?? p.bulk_unit_price ?? null,
        },
      };

      merged.nombre = merged.productos.nombre;
      merged.precio = merged.productos.precio;
      merged.codigo = merged.productos.codigo;
      merged.marca = merged.productos.marca;

      return merged;
    });
  }

 
	useEffect(() => {
	  async function loadTopProducts() {
	    setProductError("");
	    if (!van?.id) return;

	    const cachedInventory = await obtenerInventarioVan(van.id);
	    if (cachedInventory.length > 0) {
	      setAllProducts(cachedInventory);
	      setProductsLoaded(isOffline);
	      setTopProducts(cachedInventory.slice(0, 50));
	    } else {
	      const cachedProducts = await obtenerTopProductos(van.id);
	      if (cachedProducts.length > 0) {
	        setTopProducts(cachedProducts);
	        setAllProducts(cachedProducts);
	        setProductsLoaded(isOffline);
	      } else {
	        setTopProducts([]);
	      }
	    }

	    // 🆕 Si está offline, intentar cargar desde caché
	    if (isOffline) {
	      if (cachedInventory.length > 0) {
	        return;
	      }
	      // Fallback a top productos si no hay inventario completo
	      const cachedProducts = await obtenerTopProductos(van.id);
	      if (cachedProducts.length > 0) {
	        return;
	      }
	      setProductError("📵 No connection and no cached products. Connect to the internet to load products.");
      return;
    }

    try {
      const { data, error } = await withNetworkTimeout(supabase.rpc("productos_mas_vendidos_por_van", {
        van_id_param: van.id,
        dias: 30,
        limite: 10,
      }), 5000);
      if (error) throw error;

      if (Array.isArray(data) && data.length > 0) {
        let rows = normalizeFromRpc(data);
        rows = await enrichTopWithCatalog(rows);

        const ids = rows.map(r => r.producto_id).filter(Boolean);
        const stockMap = await getStockMapForVan(van.id, ids);
        rows = rows.map(r => ({ ...r, cantidad: stockMap.get(r.producto_id) ?? 0 }));
        rows = rows.filter(r => Number(r.cantidad) > 0);

        setTopProducts(Array.isArray(rows) ? rows : []);

        // 🆕 Guardar en caché para uso offline
        await guardarTopProductos(van.id, rows);
        return;
      }
      console.warn("RPC productos_mas_vendidos_por_van devolvió vacío.");
    } catch (err) {
      console.warn("RPC productos_mas_vendidos_por_van falló. Fallback a join.", err?.message || err);
    }

    try {
      const { data, error } = await withNetworkTimeout(supabase
        .from("stock_van")
        .select(
          "producto_id,cantidad, productos:productos!inner(id,nombre,precio,codigo,marca,descuento_pct,bulk_min_qty,bulk_unit_price)"
        )
        .eq("van_id", van.id)
        .gt("cantidad", 0)
        .order("cantidad", { ascending: false })
        .limit(10), 5000);

      if (error) throw error;

      if (Array.isArray(data) && data.length > 0) {
        const rows = data.map(row => {
          const p = row.productos || {};
          const producto_id = row.producto_id ?? p.id ?? null;
          return {
            producto_id,
            cantidad: Number(row.cantidad || 0),
            productos: {
              id: producto_id,
              nombre: p.nombre ?? "",
              precio: Number(p.precio || 0),
              codigo: p.codigo ?? null,
              marca: p.marca ?? null,
              descuento_pct: p.descuento_pct ?? null,
              bulk_min_qty: p.bulk_min_qty ?? null,
              bulk_unit_price: p.bulk_unit_price ?? null,
            },
            nombre: p.nombre ?? "",
            precio: Number(p.precio || 0),
            codigo: p.codigo ?? null,
            marca: p.marca ?? null,
          };
        });
        setTopProducts(rows);
        // 🆕 Guardar en caché para uso offline
        await guardarTopProductos(van.id, rows);
        return;
      }
      console.warn("Join stock_van→productos devolvió vacío. Fallback a 2 pasos.");
    } catch (err) {
      console.warn("Join stock_van→productos falló. Fallback a 2 pasos.", err?.message || err);
    }

    try {
      const { data: stock, error: e1 } = await withNetworkTimeout(supabase
        .from("stock_van")
        .select("producto_id,cantidad")
        .eq("van_id", van.id)
        .gt("cantidad", 0)
        .order("cantidad", { ascending: false })
        .limit(10), 5000);
      if (e1) throw e1;

      const ids = (stock || []).map((r) => r.producto_id);
      if (ids.length === 0) {
        setTopProducts([]);
        setProductError("No hay stock para esta van.");
        return;
      }

      const { data: prods, error: e2 } = await withNetworkTimeout(supabase
        .from("productos")
        .select("id,nombre,precio,codigo,marca,descuento_pct,bulk_min_qty,bulk_unit_price")
        .in("id", ids), 5000);
      if (e2) throw e2;

      const m = new Map((prods || []).map((p) => [p.id, p]));
      const rows = (stock || []).map((s) => {
        const p = m.get(s.producto_id) || {};
        const producto_id = s.producto_id ?? p.id ?? null;
        return {
          producto_id,
          cantidad: Number(s.cantidad || 0),
          productos: {
            id: producto_id,
            nombre: p.nombre ?? "",
            precio: Number(p.precio || 0),
            codigo: p.codigo ?? null,
            marca: p.marca ?? null,
            descuento_pct: p.descuento_pct ?? null,
            bulk_min_qty: p.bulk_min_qty ?? null,
            bulk_unit_price: p.bulk_unit_price ?? null,
          },
          nombre: p.nombre ?? "",
          precio: Number(p.precio || 0),
          codigo: p.codigo ?? null,
          marca: p.marca ?? null,
        };
      });

      setTopProducts(rows);
      // 🆕 Guardar en caché para uso offline
      await guardarTopProductos(van.id, rows);
    } catch (err) {
      console.error("Todos los fallbacks de TOP fallaron:", err?.message || err);
      reportConnectionFailure();
      const cachedInventory = await obtenerInventarioVan(van.id);
      if (cachedInventory.length > 0) {
        setAllProducts(cachedInventory);
        setProductsLoaded(true);
        setTopProducts(cachedInventory.slice(0, 50));
        setProductError("");
        return;
      }
      const cachedProducts = await obtenerTopProductos(van.id);
      if (cachedProducts.length > 0) {
        setTopProducts(cachedProducts);
        setAllProducts(cachedProducts);
        setProductsLoaded(true);
        setProductError("");
        return;
      }
      setTopProducts([]);
      setProductError("Products could not be loaded and this location has no offline cache.");
    }
  }

  loadTopProducts();
}, [van?.id, invTick, isOffline]);

/* ---------- INVENTARIO COMPLETO - PRELOAD PARA BÚSQUEDA RÁPIDA ---------- */
useEffect(() => {
  if (step !== 2 || !van?.id) {
    setAllProductsLoading(false);
    return;
  }

  if (productsLoaded && allProducts.length > 0) return;

  async function loadAllProducts() {
    setAllProductsLoading(true);

    if (isOffline) {
      const cachedInventory = await obtenerInventarioVan(van.id);
      if (cachedInventory.length > 0) {
        setAllProducts(cachedInventory);
        setProductsLoaded(true);
        setAllProductsLoading(false);
        return;
      } else {
        setAllProducts([]);
        setProductsLoaded(false);
        setAllProductsLoading(false);
        return;
      }
    }

    try {
      const { data, error } = await supabase
        .from("stock_van")
        .select("producto_id,cantidad, productos:productos!inner(id,nombre,precio,codigo,marca,descuento_pct,bulk_min_qty,bulk_unit_price)")
	        .eq("van_id", van.id)
	        .gt("cantidad", 0)
	        .order("nombre", { ascending: true, foreignTable: "productos" })
	        .limit(1200);

      if (error) throw error;

      const rows = (data || []).map((row) => ({
        producto_id: row.producto_id,
        cantidad: Number(row.cantidad) || 0,
        productos: {
          id: row.productos?.id,
          nombre: row.productos?.nombre,
          precio: Number(row.productos?.precio) || 0,
          codigo: row.productos?.codigo,
          marca: row.productos?.marca ?? "",
          descuento_pct: row.productos?.descuento_pct ?? null,
          bulk_min_qty: row.productos?.bulk_min_qty ?? null,
          bulk_unit_price: row.productos?.bulk_unit_price ?? null,
        },
      }));
      
      setAllProducts(Array.isArray(rows) ? rows : []);
      setProductsLoaded(true);
      setAllProductsLoading(false);
      
      await guardarInventarioVan(van.id, rows);
      
      return;
    } catch (err) {
      console.warn("Inventario completo falló:", err?.message || err);
      const cachedInventory = await obtenerInventarioVan(van.id);
      if (cachedInventory.length > 0) {
        setAllProducts(cachedInventory);
        setProductsLoaded(true);
      } else {
        setAllProducts([]);
        setProductsLoaded(false);
      }
    } finally {
      setAllProductsLoading(false);
    }
  }

  const timer = setTimeout(loadAllProducts, 80);

  return () => clearTimeout(timer);
}, [step, van?.id, invTick, productsLoaded, allProducts.length, isOffline]);

  useEffect(() => {
    if (step !== 2 || !van?.id) return;

    const refreshKey = `${van.id}:${topProducts.length}:${allProducts.length}:${productsLoaded ? "loaded" : "empty"}`;
    if (productStepRefreshRef.current === refreshKey) return;

    const needsVisibleInventory = topProducts.length === 0 && allProducts.length === 0;
    const needsSearchInventory = productSearch.trim().length > 0 && !productsLoaded && !allProductsLoading;
    if (needsVisibleInventory || needsSearchInventory) {
      productStepRefreshRef.current = refreshKey;
      reloadInventory();
    }
  }, [step, van?.id, topProducts.length, allProducts.length, productsLoaded, productSearch, allProductsLoading]);

  /* ---------- Return receipt finder: search every sale at this location ---------- */
  async function loadWalkinSales(searchTerm = "") {
    if (!van?.id) return;
    setWalkinLoading(true);
    try {
      const term = searchTerm.trim();

      let q = supabase
        .from("ventas")
        .select("id, created_at, total, total_venta, total_pagado, estado_pago, cliente_id, cliente_nombre, pago, numero_factura")
        .eq("van_id", van.id)
        .eq("tipo", "venta")
        .order("created_at", { ascending: false });

      // Date search: if term looks like a date (contains / or - with digits), filter server-side
      // Accepts: "05/25", "05-25", "2026-05-25", "25/5", "may 25", etc.
      const dateRe = /^(\d{1,4})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/;
      if (dateRe.test(term)) {
        // Try to extract a year-month-day to narrow the server query
        const parts = term.match(dateRe);
        const maybeYear = parts[1].length === 4 ? parts[1] : (parts[3] && parts[3].length >= 4 ? parts[3] : new Date().getFullYear().toString());
        const month     = parts[1].length === 4 ? parts[2].padStart(2, "0") : parts[1].padStart(2, "0");
        const day       = parts[1].length === 4 ? (parts[3]?.padStart(2,"0") || null) : parts[2].padStart(2, "0");
        const dateStr   = day ? `${maybeYear}-${month}-${day}` : `${maybeYear}-${month}`;
        q = q.gte("created_at", `${dateStr.length === 7 ? dateStr + "-01" : dateStr}T00:00:00`)
             .lte("created_at", `${dateStr.length === 7 ? dateStr + "-31" : dateStr}T23:59:59`);
        q = q.limit(100);
      } else if (term.length >= 2) {
        // Invoice numbers are searched server-side so old receipts are still found.
        const safeTerm = term.replace(/[%,()]/g, "").trim();
        q = q.ilike("numero_factura", `%${safeTerm}%`).limit(100);
      } else {
        q = q.limit(60);
      }

      let { data: ventasData, error } = await q;
      if (error) throw error;

      // A receipt-ID or product search may not match numero_factura. In that case,
      // inspect a wider recent window and apply the existing local matching below.
      if (term.length >= 3 && !dateRe.test(term) && (!ventasData || ventasData.length === 0)) {
        const fallback = await supabase
          .from("ventas")
          .select("id, created_at, total, total_venta, total_pagado, estado_pago, cliente_id, cliente_nombre, pago, numero_factura")
          .eq("van_id", van.id)
          .eq("tipo", "venta")
          .order("created_at", { ascending: false })
          .limit(500);
        if (fallback.error) throw fallback.error;
        ventasData = fallback.data || [];
      }

      if (!ventasData || ventasData.length === 0) {
        setClientSalesHistory([]);
        setWalkinLoading(false);
        return;
      }

      const ventaIds = ventasData.map(v => v.id);

      const customerIds = [...new Set(ventasData.map((venta) => venta.cliente_id).filter(Boolean))];
      const { data: customerRows } = customerIds.length > 0
        ? await supabase.from("clientes").select("*").in("id", customerIds)
        : { data: [] };
      const customersById = new Map((customerRows || []).map((customer) => [customer.id, customer]));

      // Load details + products
      const { data: detallesData } = await supabase
        .from("detalle_ventas")
        .select("id, venta_id, cantidad, precio_unitario, descuento, subtotal, producto_id")
        .in("venta_id", ventaIds);

      const productoIds = [...new Set((detallesData || []).map(d => d.producto_id).filter(Boolean))];
      const { data: productosData } = productoIds.length > 0
        ? await supabase.from("productos").select("id, nombre, codigo").in("id", productoIds)
        : { data: [] };
      const productosMap = new Map((productosData || []).map(p => [p.id, p]));

      // Track already-returned quantities
      let devolucionesMap = new Map();
      try {
        const { data: devData } = await supabase
          .from("devoluciones_detalle")
          .select("detalle_venta_id, cantidad_devuelta")
          .in("venta_origen_id", ventaIds);
        (devData || []).forEach(r => {
          devolucionesMap.set(r.detalle_venta_id, (devolucionesMap.get(r.detalle_venta_id) || 0) + r.cantidad_devuelta);
        });
      } catch { /* tabla no existe aún */ }

      let devolucionesPorVenta = new Map();
      let reembolsosPorVenta = new Map();
      try {
        const { data: devVentasData } = await supabase
          .from("ventas").select("venta_origen_id, total, estado_pago")
          .eq("tipo", "devolucion").in("venta_origen_id", ventaIds);
        (devVentasData || []).forEach(r => {
          devolucionesPorVenta.set(r.venta_origen_id, (devolucionesPorVenta.get(r.venta_origen_id) || 0) + Number(r.total));
          if (r.estado_pago === "reembolsado") {
            reembolsosPorVenta.set(r.venta_origen_id, (reembolsosPorVenta.get(r.venta_origen_id) || 0) + Number(r.total));
          }
        });
      } catch { /* ignorar */ }

      let result = ventasData.map(venta => {
        const detalles = (detallesData || [])
          .filter(d => d.venta_id === venta.id)
          .map(d => ({
            id: d.id,
            cantidad: d.cantidad,
            cantidad_devuelta: devolucionesMap.get(d.id) || 0,
            cantidad_disponible: d.cantidad - (devolucionesMap.get(d.id) || 0),
            precio_unitario: d.precio_unitario,
            descuento: d.descuento,
            subtotal: d.subtotal,
            producto_id: d.producto_id,
            productos: {
              id: d.producto_id,
              nombre: productosMap.get(d.producto_id)?.nombre || "Deleted product",
              codigo: productosMap.get(d.producto_id)?.codigo || "",
            },
          }));
        const totalReembolsado = reembolsosPorVenta.get(venta.id) || 0;
        return {
          ...venta,
          detalle_ventas: detalles,
          total_devuelto: devolucionesPorVenta.get(venta.id) || 0,
          total_reembolsado: totalReembolsado,
          tiene_devoluciones: (devolucionesPorVenta.get(venta.id) || 0) > 0,
          _client: customersById.get(venta.cliente_id) || null,
          _isWalkin: !venta.cliente_id,
        };
      });

      // Client-side filter: match invoice ID (partial) OR product name OR date string
      if (term.length >= 3) {
        const tl = term.toLowerCase();
        result = result.filter(v => {
          if (v.id.toLowerCase().includes(tl)) return true;
          if ((v.numero_factura || "").toLowerCase().includes(tl)) return true;
          if ((v.cliente_nombre || "").toLowerCase().includes(tl)) return true;
          if (`${v._client?.nombre || ""} ${v._client?.negocio || ""}`.toLowerCase().includes(tl)) return true;
          // Date strings like "05/25/2026" or "2026-05-25"
          const dateLocale = new Date(v.created_at).toLocaleDateString("en-US");
          const dateISO    = new Date(v.created_at).toISOString().slice(0, 10);
          if (dateLocale.includes(tl) || dateISO.includes(tl)) return true;
          // Product names
          const names = (v.detalle_ventas || []).map(d => (d.productos?.nombre || "").toLowerCase()).join(" ");
          if (names.includes(tl)) return true;
          const codes = (v.detalle_ventas || []).map(d => (d.productos?.codigo || "").toLowerCase()).join(" ");
          if (codes.includes(tl)) return true;
          return false;
        });
      }

      setClientSalesHistory(result);
    } catch (err) {
      console.error("Return receipt search error:", err);
      setClientSalesHistory([]);
    } finally {
      setWalkinLoading(false);
    }
  }

 /* ---------- Filtro del buscador ---------- */
 useEffect(() => {
  const rawFilter = productSearch.trim();
  const filter = rawFilter.toLowerCase();
  const searchActive = filter.length > 0;
  const codeLike = isCodeLikeSearch(rawFilter);
  const searchId = ++productSearchSeqRef.current;

  if (!searchActive) {
    setProducts(topProducts.filter(r => Number(r.cantidad ?? r.stock ?? 0) > 0));
    setNoProductFound("");
    setProductExistsNotInVan("");
    setSearchingInDB(false);
    return;
  }

  const source = allProducts.length > 0 ? allProducts : topProducts;
  const hasFullInventory = productsLoaded && allProducts.length > 0;
  const localResults = filterProductRowsLocal(source, rawFilter, { inStockOnly: true, limit: 50 });

  // ── MODO OFFLINE: buscar solo en caché (allProducts ya cargado) ──
  if (isOffline) {
    setProducts(localResults);
    setNoProductFound(localResults.length === 0 ? filter : "");
    setProductExistsNotInVan("");
    setSearchingInDB(false);
    return;
  }

  if (localResults.length > 0) {
    setProducts(localResults);
    setNoProductFound("");
    setProductExistsNotInVan("");
    setSearchingInDB(false);

    // If the full van inventory is already in memory, local search is the
    // authoritative fast path. Avoid a second remote query on every keystroke.
    if (hasFullInventory && (!codeLike || hasExactCodeMatch(localResults, rawFilter))) {
      return;
    }

    if (codeLike && hasExactCodeMatch(localResults, rawFilter)) {
      setSearchingInDB(false);
      return;
    }
  }

  const mapVanStockRows = (rows) => (rows || []).map(row => ({
    producto_id: row.producto_id,
    cantidad: Number(row.cantidad || 0),
    productos: row.productos,
    nombre: row.productos?.nombre || "",
    precio: Number(row.productos?.precio || 0),
    codigo: row.productos?.codigo || "",
    marca: row.productos?.marca || ""
  }));

  const findStockForProducts = async (productsData) => {
    if (!productsData?.length) return [];
    const productIds = productsData.map(p => p.id);
    const { data: stockData, error: stockErr } = await withNetworkTimeout(supabase
      .from("stock_van")
      .select("producto_id, cantidad")
      .eq("van_id", van.id)
      .in("producto_id", productIds)
      .gt("cantidad", 0), 5000);
    if (stockErr) throw stockErr;

    const stockMap = new Map((stockData || []).map(s => [s.producto_id, Number(s.cantidad || 0)]));
    return productsData
      .filter(p => stockMap.has(p.id))
      .map(p => ({
        producto_id: p.id,
        cantidad: stockMap.get(p.id) || 0,
        productos: p,
        nombre: p.nombre,
        precio: Number(p.precio || 0),
        codigo: p.codigo,
        marca: p.marca
      }));
  };

  async function searchInDatabase() {
    if (!van?.id) return;

    if (productSearchSeqRef.current !== searchId) return;
    setSearchingInDB(localResults.length === 0 || !codeLike);
    try {
      const filterVariants = barcodeVariants(rawFilter);
      const codePrefix = filterVariants.map(v => `codigo.ilike.${v}%`).join(',');
      const compactFilter = compactSearchTerm(rawFilter).toLowerCase();

      if (codeLike && filterVariants.length > 0) {
        const { data: exactProducts, error: exactErr } = await withNetworkTimeout(supabase
          .from("productos")
          .select("id, nombre, precio, codigo, marca, descuento_pct, bulk_min_qty, bulk_unit_price")
          .in("codigo", filterVariants)
          .limit(20), 5000);

        if (exactErr) throw exactErr;
        if (productSearchSeqRef.current !== searchId) return;

        if (exactProducts?.length) {
          const results = await findStockForProducts(exactProducts);
          if (productSearchSeqRef.current !== searchId) return;
          setProducts(results);
          setNoProductFound(results.length === 0 ? "" : "");
          setProductExistsNotInVan(results.length === 0 ? filter : "");
          return;
        }

        if (codePrefix) {
          const { data: prefixedProducts, error: prefixErr } = await withNetworkTimeout(supabase
            .from("productos")
            .select("id, nombre, precio, codigo, marca, descuento_pct, bulk_min_qty, bulk_unit_price")
            .or(codePrefix)
            .limit(50), 5000);

          if (prefixErr) throw prefixErr;
          if (productSearchSeqRef.current !== searchId) return;

          if (prefixedProducts?.length) {
            const results = await findStockForProducts(prefixedProducts);
            if (productSearchSeqRef.current !== searchId) return;
            setProducts(results);
            setNoProductFound(results.length === 0 ? "" : "");
            setProductExistsNotInVan(results.length === 0 ? filter : "");
            return;
          }
        }
      }

      const codigoConditions = codeLike
        ? codePrefix
        : filterVariants.map(v => `codigo.ilike.%${v}%`).join(',');
      const textFilter = codeLike ? (compactFilter || filter) : filter;

      const { data, error } = await withNetworkTimeout(supabase
        .from("stock_van")
        .select(`
          producto_id,
          cantidad,
          productos:productos!inner(
            id,
            nombre,
            precio,
            codigo,
            marca,
            descuento_pct,
            bulk_min_qty,
            bulk_unit_price
          )
        `)
        .eq("van_id", van.id)
        .gt("cantidad", 0)
        .or(
          `nombre.ilike.%${textFilter}%,${codigoConditions},marca.ilike.%${textFilter}%`,
          { foreignTable: 'productos' }
        )
        .limit(50), 5000);

      if (productSearchSeqRef.current !== searchId) return;

      if (error) {
        console.error("Error buscando productos:", error);

        const { data: stockData } = await withNetworkTimeout(supabase
          .from("stock_van")
          .select("producto_id, cantidad")
          .eq("van_id", van.id)
          .gt("cantidad", 0), 5000);

        if (stockData) {
          const productIds = stockData.map(s => s.producto_id);

          const { data: productsData } = await withNetworkTimeout(supabase
            .from("productos")
            .select("id, nombre, precio, codigo, marca, descuento_pct, bulk_min_qty, bulk_unit_price")
            .in("id", productIds)
            .or(`nombre.ilike.%${textFilter}%,${codigoConditions},marca.ilike.%${textFilter}%`), 5000);

          if (productsData) {
            const stockMap = new Map(stockData.map(s => [s.producto_id, s.cantidad]));
            
            const results = productsData.map(p => ({
              producto_id: p.id,
              cantidad: stockMap.get(p.id) || 0,
              productos: p,
              nombre: p.nombre,
              precio: p.precio,
              codigo: p.codigo,
              marca: p.marca
            }));

            setProducts(results);
            setNoProductFound(results.length === 0 ? filter : "");
            setProductExistsNotInVan("");
            return;
          }
        }

        setProducts([]);
        setNoProductFound(filter);
        setProductExistsNotInVan("");
        return;
      }

      if (data && data.length > 0) {
        const results = mapVanStockRows(data);

        setProducts(results);
        setNoProductFound("");
        setProductExistsNotInVan("");
      } else {
        // No está en el inventario de la van — verificar si el producto existe en BD
        setProducts([]);
        const codigoConditionsCheck = filterVariants.map(v => `codigo.ilike.%${v}%`).join(',');
        const { data: prodCheck } = await withNetworkTimeout(supabase
          .from("productos")
          .select("id")
          .or(`nombre.ilike.%${textFilter}%,${codigoConditionsCheck},marca.ilike.%${textFilter}%`)
          .limit(1), 5000);

        if (prodCheck && prodCheck.length > 0) {
          // Existe en BD pero no en esta van (o sin stock)
          setProductExistsNotInVan(filter);
          setNoProductFound("");
        } else {
          // Realmente no existe
          setNoProductFound(filter);
          setProductExistsNotInVan("");
        }
      }
    } catch (err) {
      console.error("Error en búsqueda:", err);
      reportConnectionFailure();
      const cachedInventory = allProducts.length > 0 ? allProducts : await obtenerInventarioVan(van.id);
      const cachedResults = filterProductRowsLocal(cachedInventory, rawFilter, { inStockOnly: true, limit: 50 });

      if (productSearchSeqRef.current !== searchId) return;
      setProducts(cachedResults);
      setNoProductFound(cachedResults.length === 0 ? filter : "");
      setProductExistsNotInVan("");
    } finally {
      if (productSearchSeqRef.current === searchId) setSearchingInDB(false);
    }
  }

 const timer = setTimeout(() => {
  searchInDatabase();
}, codeLike ? (localResults.length > 0 ? 0 : 40) : 180);

  return () => clearTimeout(timer);
}, [productSearch, van?.id, topProducts, isOffline, allProducts]);

  /* ---------- Totales & crédito ---------- */
  // useMemo: referencia estable — evita recalcular cuando cambia estado no relacionado
  const cartSafe = useMemo(() => Array.isArray(cart) ? cart : [], [cart]);

  // 🆕 AUTO-SAVE: PEGAR EL BLOQUE AQUÍ
  useEffect(() => {
    // Limpiar timer anterior
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    const hasMeaning =
      cartSafe.length > 0 ||
      payments.some((p) => Number(p.monto) > 0) ||
      (notes && notes.trim().length > 0);

    // No guardar si no hay cliente, no hay datos significativos, o ya terminamos
    if (!selectedClient || !hasMeaning || step >= 4 || isOffline) return;

    // Debounce de 2 segundos para no bombardear la DB
    autoSaveTimerRef.current = setTimeout(async () => {
      try {
        const saleData = {
          client: selectedClient,
          cart: cartSafe,
          payments,
          notes,
          step,
        };

        const saved = await upsertPendingSale(currentCloudPendingId, saleData);

        if (saved?.id && saved.id !== currentCloudPendingId) {
          setCurrentCloudPendingId(saved.id);
        }
      } catch (err) {
        console.warn('Auto-save to cloud failed:', err.message);
        // No mostrar error al usuario, es background save
      }
    }, 2000);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [selectedClient?.id, cartSafe.length, payments, notes, step, isOffline]);

  // useMemo: solo recalcula cuando el carrito o pagos cambian
  const saleTotal = useMemo(
    () => cartSafe.reduce((t, p) => t + p.cantidad * p.precio_unitario, 0),
    [cartSafe]
  );
  const paid = useMemo(
    () => payments.reduce((s, p) => s + (p?.toAR ? 0 : Number(p.monto || 0)), 0),
    [payments]
  );

  // Per-location tax settings. Store, VAN and Online can have different rules.
  const taxRate     = Number(locationSettings.tax_rate ?? 0);
  const taxName     = locationSettings.tax_name || "Sales Tax";
  const taxIncluded = Boolean(locationSettings.tax_included);
  const taxAmount   = useMemo(() => {
    if (!taxEnabled || taxRate === 0) return 0;
    if (taxIncluded) {
      // tax is already baked into the price — extract it
      return Number((saleTotal - saleTotal / (1 + taxRate / 100)).toFixed(2));
    }
    return Number((saleTotal * (taxRate / 100)).toFixed(2));
  }, [taxEnabled, saleTotal, taxRate, taxIncluded]);
  // Grand total visible to the customer (only changes when not tax-included)
  const saleTotalWithTax = useMemo(() => {
    if (!taxEnabled || taxIncluded) return saleTotal;
    return Number((saleTotal + taxAmount).toFixed(2));
  }, [taxEnabled, saleTotal, taxAmount, taxIncluded]);

  // useMemo: 20 valores financieros derivados en un solo bloque.
  // Solo recalcula cuando cambian: carrito, pagos, balance CxC, o cliente.
  // Antes recalculaban en CADA render (al abrir QR, escribir nota, etc.)
  const {
    balanceBefore, oldDebt, storeCreditApplied, totalAPagar,
    paidToOldDebt, paidForSale,
    pagoMinimo, cubrioMinimo, faltaParaMinimo,
    change, mostrarAdvertencia, balanceAfter, amountToCredit,
    clientScore, showCreditPanel,
    creditLimit, creditAvailable, creditAvailableAfter, excesoCredito,
  } = useMemo(() => computeSaleFinancials({
    saleTotalWithTax,
    paid,
    cxcBalance,
    selectedClient,
    cxcLimit,
    cxcAvailable,
    clientHistoryHas: clientHistory.has,
    clientStoreCredit,
    isOffline,
  }), [saleTotalWithTax, paid, cxcBalance, selectedClient, cxcLimit, cxcAvailable, clientHistory.has, clientStoreCredit, isOffline]);

  const hasClientAccount = !!selectedClient?.id;
  const remainingToCollect = Math.max(0, Number((totalAPagar - paid).toFixed(2)));
  const quickSaleNeedsFullPayment = !hasClientAccount && remainingToCollect > 0.005;
  const creditLimitBlocksSave = hasClientAccount && showCreditPanel && amountToCredit > 0 && amountToCredit > creditAvailable;
  const saleSaveBlocked = quickSaleNeedsFullPayment || creditLimitBlocksSave;
  const saleSaveDisabled = saving || saleSaveBlocked;
  const saleSaveLabel = saving
    ? "Saving..."
    : quickSaleNeedsFullPayment
      ? `Collect ${fmt(remainingToCollect)}`
      : "Save Sale";

  const customerDisplaySnapshot = useMemo(() => buildCustomerDisplaySnapshot({
    locationId: van?.id,
    locationName: van?.nombre || van?.nombre_van || "Physical Store",
    customerName: selectedClient?.id
      ? `${selectedClient?.nombre || ""} ${selectedClient?.apellido || ""}`.trim()
      : "Walk-in Customer",
    items: cartSafe,
    subtotal: saleTotal,
    taxName,
    taxRate,
    taxAmount: taxEnabled ? taxAmount : 0,
    taxIncluded,
    total: saleTotalWithTax,
    previousBalance: balanceBefore,
    amountDue: totalAPagar,
    paid,
    remaining: selectedClient?.id ? balanceAfter : remainingToCollect,
    change,
  }), [van?.id, van?.nombre, van?.nombre_van, selectedClient, cartSafe, saleTotal, taxName, taxRate, taxEnabled, taxAmount, taxIncluded, saleTotalWithTax, balanceBefore, totalAPagar, paid, balanceAfter, remainingToCollect, change]);

  useEffect(() => {
    if (!storeMode || !locationSettings.customer_display_enabled || !van?.id) return;
    publishCustomerDisplay(customerDisplaySnapshot);
  }, [storeMode, locationSettings.customer_display_enabled, van?.id, customerDisplaySnapshot]);

  // Physical numeric pole display — silently reattach to a previously
  // authorized serial port on load (never prompts; that requires a click).
  useEffect(() => {
    if (!storeMode || !isPoleDisplayEnabled()) return;
    reconnectPoleDisplay();
  }, [storeMode]);

  useEffect(() => {
    if (!storeMode || !isPoleDisplayEnabled()) return;
    const snap = customerDisplaySnapshot;
    if (snap.change > 0) {
      writePoleDisplay("CHANGE DUE", fmt(snap.change));
    } else if (snap.items.length > 0) {
      const last = snap.items[snap.items.length - 1];
      writePoleDisplay(last.name, `TOTAL ${fmt(snap.purchaseTotal)}`);
    } else {
      writePoleDisplay("WELCOME", "TOOLS4CARE");
    }
  }, [storeMode, customerDisplaySnapshot]);

  const openCustomerDisplay = useCallback(() => {
    if (!van?.id) return;
    publishCustomerDisplay(customerDisplaySnapshot);
    const displayWindow = window.open(
      `/customer-display?location=${encodeURIComponent(van.id)}`,
      "tools4care-customer-display",
      "popup=yes,width=1200,height=800,resizable=yes,scrollbars=yes",
    );
    if (!displayWindow) {
      toast.warning("Allow pop-ups to open the customer display.");
      return;
    }
    displayWindow.focus();
  }, [customerDisplaySnapshot, toast, van?.id]);

  const openBalanceSummary = useCallback(() => {
    setShowCustomerSummaryItems(false);
    setShowBalanceSummary(true);
  }, []);

  /* ---------- ⌨️ Keyboard shortcuts (cross-platform safe) ---------- */
  useEffect(() => {
    const handler = (e) => {
      const tag = document.activeElement?.tagName?.toLowerCase();
      const inInput = tag === "input" || tag === "select" || tag === "textarea";
      const isCtrl = e.ctrlKey || e.metaKey; // Ctrl on Win, Cmd on Mac

      if (isCtrl && e.shiftKey && e.key.toLowerCase() === "c" && !inInput) {
        e.preventDefault();
        const el = document.getElementById("client-search-input");
        if (el) {
          setStep(1);
          setTimeout(() => { el.focus(); el.select(); }, 50);
        }
        return;
      }

      if (isCtrl && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        const el = document.getElementById("product-search-input");
        if (el) {
          setStep(2);
          setTimeout(() => { el.focus(); el.select(); }, 50);
        }
        return;
      }

      if (isCtrl && e.key === "Enter" && step === 3 && !saleSaveDisabled) {
        e.preventDefault();
        saveSale();
        return;
      }

      if (e.key === "Enter" && step === 3 && !saleSaveDisabled && !inInput) {
        e.preventDefault();
        saveSale();
        return;
      }

      if (e.key === "Escape") {
        if (showPOSActions) { setShowPOSActions(false); return; }
        if (step === 3) { setStep(2); return; }
        if (step === 2) { setStep(1); return; }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [step, saleSaveDisabled, showPOSActions]); // eslint-disable-line

  useEffect(() => {
    if (step !== 1 || selectedClient || appMode !== "venta") return undefined;
    if (!window.matchMedia("(max-width: 767px)").matches) return undefined;

    let attempts = 0;
    const focusSearch = () => {
      attempts += 1;
      if (document.querySelector('[aria-modal="true"]')) {
        if (attempts >= 15) window.clearInterval(timer);
        return;
      }
      const input = clientSearchInputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      setClientSearchFocused(true);
      window.requestAnimationFrame(() => {
        clientSearchSectionRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      });
      window.clearInterval(timer);
    };

    const timer = window.setInterval(focusSearch, 200);
    focusSearch();
    return () => window.clearInterval(timer);
  }, [appMode, selectedClient, step]);

  useEffect(() => () => {
    if (clientSearchBlurTimerRef.current) {
      window.clearTimeout(clientSearchBlurTimerRef.current);
    }
  }, []);


  /* ---------- 🔧 AUTO-FILL del monto de pago (MEJORADO) ---------- */
useEffect(() => {
  // Resetear auto-fill cuando cambia el total de la venta
  if (step === 3 && totalAPagar > 0 && payments.length === 1 && !payments[0]?.toAR) {
    const currentPayment = Number(payments[0].monto);
    
    // Si el pago actual es diferente al total a pagar, resetear auto-fill
    if (paymentAutoFilled && Math.abs(currentPayment - totalAPagar) > 0.01) {
      setPaymentAutoFilled(false);
    }
  }

  // 🆕 MEJORADO: Auto-fill solo si NO se ha tocado el campo manualmente
  if (
    step === 3 && 
    totalAPagar > 0 && 
    !paymentAutoFilled && 
    payments.length === 1 && 
    !payments[0]?.toAR &&
    Number(payments[0].monto) === 0
  ) {
    // ⚠️ VERIFICAR: Solo auto-fill si acabamos de entrar al paso 3
    // y el campo nunca ha sido tocado manualmente
    const roundedTotal = Number(totalAPagar.toFixed(2));
    setPayments([{ ...payments[0], monto: roundedTotal }]);
    setPaymentAutoFilled(true);
  }

  // Resetear auto-fill al salir del paso 3
  if (step !== 3 && paymentAutoFilled) {
    setPaymentAutoFilled(false);
  }

  // Resetear auto-fill cuando se agrega un segundo método de pago
  if (step === 3 && paymentAutoFilled && payments.length > 1) {
    setPaymentAutoFilled(false);
  }
}, [step, totalAPagar, payments.length, paymentAutoFilled]);
  /* ========== STRIPE QR FUNCTIONS (🆕 CON FEE) ========== */

  // 📱 Genera QR para pago con Stripe
  async function handleGenerateQR(paymentIndex) {
    const payment = payments[paymentIndex];
    let amount = Number(payment.monto);

    if (!amount || amount <= 0) {
      toast.warning("Enter a valid amount before generating the QR code.");
      return;
    }

    // 🆕 APLICAR FEE DE TARJETA SI ESTÁ ACTIVADO
    const shouldApplyFee = applyCardFee[paymentIndex] || false;
    const feeAmount = shouldApplyFee ? amount * (cardFeePercentage / 100) : 0;
    const totalAmount = amount + feeAmount;

    setQRPaymentIndex(paymentIndex);
    setQRAmount(totalAmount);

    // Mostrar confirmación si hay fee
    if (shouldApplyFee) {
      const confirmed = await confirmDialog(
        `Card fee of ${cardFeePercentage}% will be applied.\n` +
        `Base: ${fmt(amount)} + Fee: ${fmt(feeAmount)} = Total: ${fmt(totalAmount)}`,
        { confirmLabel: "Continue", detail: "The card processing fee is added to the total." }
      );
      if (!confirmed) return;
    }

    // 1️⃣ Crear sesión de pago
    let checkoutUrl, sessionId;
    try {
      const created = await createStripeCheckoutSession(
        totalAmount,
        `Pago ${selectedClient?.nombre || "venta rápida"} - ${van?.nombre || "Van"}` +
        (shouldApplyFee ? ` (incluye ${cardFeePercentage}% fee)` : "")
      );

      checkoutUrl = created.url;
      sessionId = created.sessionId;
    } catch (e) {
      toast.error(`Error generating checkout: ${e.message || e}`);
      return;
    }

    // 2️⃣ Generar el código QR
    const qrData = await generateQRCode(checkoutUrl);
    if (!qrData) {
      toast.error("Error generating QR code. Try again.");
      return;
    }

    // 3️⃣ Mostrar el modal
    setQRCodeData(qrData);
    setShowQRModal(true);
    setQRPollingActive(true);

    // 4️⃣ Iniciar verificación
    if (!sessionId) {
      toast.error("Stripe creó el enlace, pero no devolvió el identificador de sesión. Intenta generar el QR nuevamente.");
      return;
    }
    startCheckoutPolling(sessionId, paymentIndex, shouldApplyFee, amount, feeAmount);
  }

  async function handleTapToPay(paymentIndex) {
    if (!selectedClient) {
      toast.warning("Select a customer or start a Walk-in Sale before using Tap to Pay.");
      return;
    }

    const baseAmount = Number(payments[paymentIndex]?.monto || 0);
    if (baseAmount <= 0) {
      toast.warning("Enter a valid amount before starting Tap to Pay.");
      return;
    }

    const shouldApplyFee = applyCardFee[paymentIndex] || false;
    const feeAmount = shouldApplyFee ? baseAmount * (cardFeePercentage / 100) : 0;
    const chargedAmount = Math.round((baseAmount + feeAmount) * 100) / 100;
    if (shouldApplyFee) {
      const confirmed = await confirmDialog(
        `Card fee of ${cardFeePercentage}% will be applied.\n` +
        `Base: ${fmt(baseAmount)} + Fee: ${fmt(feeAmount)} = Total: ${fmt(chargedAmount)}`,
        { confirmLabel: "Continue", detail: "The customer will confirm the card and saving preference on this phone." },
      );
      if (!confirmed) return;
    }

    setTerminalPaymentIndex(paymentIndex);
    try {
      const contextId = globalThis.crypto?.randomUUID?.() || `sale-${Date.now()}`;
      const created = await createTerminalPaymentSession({
        // Walk-in sales intentionally have no customer account. The terminal
        // session remains sale-scoped and cannot save a card or affect CxC.
        clienteId: selectedClient.id || null,
        vanId: van?.id,
        contextType: "sale",
        contextId,
        amountCents: Math.round(chargedAmount * 100),
        offerSaveCard: Boolean(selectedClient.id && terminalFeatures.saved_cards_enabled),
      });

      savePendingSaleCardPayment({
        sessionId: created.session_id, paymentIndex, clienteId: selectedClient.id,
        baseAmount, chargedAmount,
      });
      openTerminalCompanion(created.companion_url);
      toast.info("Complete the Tap to Pay steps. Tools4Care will verify the result automatically.");
      const result = await waitForTerminalPayment(created.session_id);
      setPayments((current) => current.map((payment, index) => index === paymentIndex ? {
        ...payment,
        monto: baseAmount,
        referencia: created.session_id,
        terminalSessionId: created.session_id,
        terminalStatus: result.status,
      } : payment));
      if (result.card_saved) await refreshSavedPaymentMethods();
      clearPendingSaleCardPayment();
      toast.success(
        `Tap to Pay confirmed — ${fmt(chargedAmount)} charged${result.card_saved ? " · card saved with customer authorization" : ""}. Click 'Save Sale' to complete.`,
      );
    } catch (error) {
      toast.error(error?.message || "Tap to Pay could not be completed.");
    } finally {
      setTerminalPaymentIndex(null);
    }
  }

  async function handleSavedCard(paymentIndex, method) {
    const baseAmount = Number(payments[paymentIndex]?.monto || 0);
    if (!selectedClient?.id || baseAmount <= 0) return toast.warning("Select a customer and enter a valid amount first.");
    const feeAmount = applyCardFee[paymentIndex] ? baseAmount * (cardFeePercentage / 100) : 0;
    const chargedAmount = Math.round((baseAmount + feeAmount) * 100) / 100;
    const approved = await confirmDialog(
      `Charge ${(method.brand || "card").toUpperCase()} •••• ${method.last4} for ${fmt(chargedAmount)}?`,
      { confirmLabel: "Charge saved card", detail: "Confirm that the customer authorized this payment now." },
    );
    if (!approved) return;
    setTerminalPaymentIndex(paymentIndex);
    try {
      const contextId = globalThis.crypto?.randomUUID?.() || `sale-${Date.now()}`;
      const result = await chargeSavedPaymentMethod({
        clienteId: selectedClient.id, paymentMethodId: method.id, vanId: van?.id,
        contextType: "sale", contextId, amountCents: Math.round(chargedAmount * 100),
      });
      setPayments((current) => current.map((payment, index) => index === paymentIndex ? {
        ...payment, monto: baseAmount, referencia: result.terminal_session_id,
        terminalSessionId: result.terminal_session_id, terminalStatus: result.status,
      } : payment));
      toast.success(`Saved card •••• ${method.last4} approved. Amount locked; save the sale to finish.`);
    } catch (error) { toast.error(error?.message || "Saved card could not be charged."); }
    finally { setTerminalPaymentIndex(null); }
  }

  async function handleManualCard(paymentIndex, shareLink = false) {
    if (!selectedClient?.id) return toast.warning("Select a customer before collecting a card payment.");
    const baseAmount = Number(payments[paymentIndex]?.monto || 0);
    if (baseAmount <= 0) return toast.warning("Enter a valid amount first.");
    const feeAmount = applyCardFee[paymentIndex] ? baseAmount * (cardFeePercentage / 100) : 0;
    const chargedAmount = Math.round((baseAmount + feeAmount) * 100) / 100;
    setTerminalPaymentIndex(paymentIndex);
    try {
      const contextId = globalThis.crypto?.randomUUID?.() || `sale-${Date.now()}`;
      const created = await createManualCardCheckout({
        clienteId: selectedClient.id, vanId: van?.id, contextType: "sale", contextId,
        amountCents: Math.round(chargedAmount * 100),
      });
      if (shareLink) {
        const mode = await shareManualCardCheckout(created.url, [selectedClient.nombre, selectedClient.negocio].filter(Boolean).join(" — ") || "customer", created.short_url, chargedAmount);
        toast.info(mode === "copied" ? "Secure Stripe link copied. Waiting for payment…" : "Secure Stripe link shared. Waiting for payment…");
      } else {
        openManualCardCheckout(created.url);
        toast.info("Stripe opened securely. Complete the card payment; Tools4Care will verify it automatically.");
      }
      const result = await waitForManualCardCheckout(created.checkout_session_id);
      setPayments((current) => current.map((payment, index) => index === paymentIndex ? {
        ...payment, monto: baseAmount, referencia: result.terminal_session_id,
        terminalSessionId: result.terminal_session_id, terminalStatus: result.status,
      } : payment));
      if (result.card_saved) await refreshSavedPaymentMethods();
      toast.success(`Card payment confirmed — ${fmt(chargedAmount)} charged. Click 'Save Sale' to complete.`);
    } catch (error) {
      toast.error(error?.message || "The manual card payment could not be completed.");
    } finally {
      setTerminalPaymentIndex(null);
    }
  }

  // ⏱️ Polling de la Checkout Session (🆕 CON FEE)
  function startCheckoutPolling(sessionId, paymentIndex, hasFee, baseAmount, feeAmount) {
    if (qrPollingIntervalRef.current) {
      clearInterval(qrPollingIntervalRef.current);
    }

    let errorCount = 0;
    const MAX_ERRORS = 3;

    const timeoutId = setTimeout(() => {
      if (qrPollingIntervalRef.current) {
        clearInterval(qrPollingIntervalRef.current);
        qrPollingIntervalRef.current = null;
        setQRPollingActive(false);
        setShowQRModal(false);
        toast.warning("Payment timeout. Please verify manually.");
      }
    }, 5 * 60 * 1000);

    qrPollingIntervalRef.current = setInterval(async () => {
      try {
        const res = await checkStripeCheckoutStatus(sessionId);
        
        if (!res.ok) {
          console.warn("⚠️ Error temporal en checkStripeCheckoutStatus:", res.error);
          errorCount++;
          if (errorCount >= MAX_ERRORS) {
            clearInterval(qrPollingIntervalRef.current);
            clearTimeout(timeoutId);
            qrPollingIntervalRef.current = null;
            setQRPollingActive(false);
            setShowQRModal(false);
            toast.error("Connection error with Stripe. Please verify your configuration.");
          }
          return;
        }

        errorCount = 0;

        if (res.paid === true || res.status === "complete") {
          clearInterval(qrPollingIntervalRef.current);
          clearTimeout(timeoutId);
          qrPollingIntervalRef.current = null;
          setQRPollingActive(false);

          const paidAmount = Number(res.amount || 0) / 100;
          
          // 🆕 SI HAY FEE, ACTUALIZAR EL MONTO BASE (SIN FEE)
          const amountToSet = hasFee ? baseAmount : paidAmount;
          
          if (Number.isFinite(amountToSet) && amountToSet > 0) {
            handleChangePayment(paymentIndex, "monto", amountToSet);
          }

          setShowQRModal(false);
          toast.success(`Payment confirmed with Stripe — ${fmt(paidAmount)} charged. Click 'Save Sale' to complete.`);

          setTimeout(() => {
            const saveButton = document.querySelector('button[type="button"]')?.closest('button:has-text("Save Sale")') 
              || Array.from(document.querySelectorAll('button')).find(btn => 
                btn.textContent.includes('Save Sale') || btn.textContent.includes('💾')
              );
            saveButton?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 500);

          return;
        }

        if (res.status === "expired") {
          clearInterval(qrPollingIntervalRef.current);
          clearTimeout(timeoutId);
          qrPollingIntervalRef.current = null;
          setQRPollingActive(false);
          toast.warning("Payment session expired. Create a new QR to try again.");
          setShowQRModal(false);
          return;
        }
      } catch (err) {
        console.error("❌ Error durante el polling Stripe:", err);
        errorCount++;
        
        if (errorCount >= MAX_ERRORS) {
          clearInterval(qrPollingIntervalRef.current);
          clearTimeout(timeoutId);
          qrPollingIntervalRef.current = null;
          setQRPollingActive(false);
          setShowQRModal(false);
          toast.error("Critical error. Please verify your connection and Stripe configuration.");
        }
      }
    }, 3000);
  }

  function handleCloseQRModal() {
    if (qrPollingIntervalRef.current) {
      clearInterval(qrPollingIntervalRef.current);
      qrPollingIntervalRef.current = null;
    }
    setQRPollingActive(false);
    setShowQRModal(false);
    setQRCodeData(null);
    setQRPaymentIntent(null);
  }

  /* ========== HANDLERS ========== */

function clearSale() {
  // Limpiar búsquedas y listas
  productStepRefreshRef.current = null;
  setClientSearch("");
  setClients([]);
  setSelectedClient(null);
  setClientStoreCredit(0);
  setProductSearch("");
  setProducts([]);
  setTopProducts([]);
  setAllProducts([]);
  setNotes("");
  setNotebookRequestSummary([]);
  setInvoiceEmailStatus("idle");
  setInvoiceEmailAddress("");
  setManualInvoiceEmail("");
  invoiceEmailAttemptedRef.current = false;

  // Limpiar pagos
  setPayments([{ forma: "efectivo", monto: 0 }]);
  setPaymentError("");
  
  // Limpiar estados de guardado
  setSaving(false);
  
  // Volver al paso 1
  setStep(1);
  
 setCurrentCloudPendingId(null);
  
  // Limpiar fees
  setApplyCardFee({});
  
  // Resetear auto-fill
  setPaymentAutoFilled(false);

  // Limpiar acuerdos
  setAcuerdosResumen(null);
  setAcuerdosCuotasReales(null);
  setAgreementAllocationMode("automatic");
  setSelectedAgreementInstallmentIds([]);
  setReglasCredito(null);
  setAgreementPlan(null);
  setAgreementException(false);
  setAgreementExceptionNote("");
  setPendingAgreementData(null);

  // Limpiar override de excepción
  saleOverrideRef.current = null;
  
  // Limpiar cart
  setCart([]);
  setPendingStockIssues([]);
    // 🆕 DEVOLUCIONES: Resetear modo
  setAppMode('venta');
  setClientSalesHistory([]);
  setSelectedInvoice(null);
  setReturnQuantities({});
  setReturnReason("");
  setReturnType("cash");
  setWalkinDevolucion(false);
  setWalkinSearch("");
  setInvoiceSearch("");
}

  function openChannelModal({ hasPhone, hasEmail }) {
    return new Promise((resolve) => {
      if (!hasPhone && !hasEmail) return resolve(null);
      setChannelModal({ hasPhone, hasEmail, resolve });
    });
  }

  function openGuestContactModal() {
    return new Promise((resolve) => {
      setGuestContactModal({ resolve });
    });
  }

  function openSaleBlockModal(type, message) {
    return new Promise((resolve) => {
      setSaleBlockModal({ type, message, resolve });
    });
  }

  async function requestAndSendNotifications({ client, payload }) {
    let effectiveClient = client;

    // Quick Sale sets client to { id: null, nombre: "Quick sale" } — treat as no-client
    if (!effectiveClient?.id) {
      const guestContact = await openGuestContactModal();
      if (!guestContact) return; // user skipped
      effectiveClient = { telefono: guestContact.telefono || null, email: guestContact.email || null };
    }

    const hasPhone = !!effectiveClient.telefono;
    const hasEmail = !!effectiveClient.email;

    const brandName = payload?.companyName || COMPANY_NAME;
    const brandEmail = payload?.companyEmail || COMPANY_EMAIL;
    const subject = `${brandName} — Receipt ${new Date().toLocaleDateString()}`;
    const text = composeReceiptMessageEN(payload);
    const html = text;

    const wants = await openChannelModal({ hasPhone, hasEmail });
    if (!wants) return;

    try {
      if (wants === "sms" && hasPhone) {
        const res = await sendSmsIfPossible({ phone: effectiveClient.telefono, text });
        if (res.copied) toast.info("Text copied — open your Messages app and paste.");
      } else if (wants === "email" && hasEmail) {
        const res = await sendEmailSmart({ to: effectiveClient.email, subject, html, text, from: brandEmail, company: brandName });
        if (res?.via === "mailto-copy") toast.info("Email content copied — open your email app and paste.");
        else if (res?.ok) toast.success("Receipt sent successfully.");
      }
    } catch (e) {
      console.warn("Receipt send error:", e?.message || e);
    }
  }

  // useCallback: referencia estable — evita que botones del carrito re-renderizen
  // sin necesidad cuando cambia estado no relacionado (QR modal, notas, etc.)
  const handleAddProduct = useCallback((p) => {
    const stockNow = Number(p.cantidad ?? p.stock ?? 0);
    if (!Number.isFinite(stockNow) || stockNow <= 0) {
      setProductError("No stock available for this product.");
      return;
    }
    const meta = extractPricingFromRow(p);
    const unit = computeUnitPriceFromRow(p, 1);
    const safeName = p.productos?.nombre ?? p.nombre ?? "—";
    const safeBrand = p.productos?.marca ?? p.marca ?? p.brand ?? "";
    // Functional updater: evita capturar cartSafe stale
    setCart((prevCart) => {
      const safe = Array.isArray(prevCart) ? prevCart : [];
      if (safe.find((x) => x.producto_id === p.producto_id)) return prevCart;
      return [...safe, {
        producto_id: p.producto_id,
        nombre: safeName,
        marca: safeBrand,
        _pricing: { ...meta, base: meta.base || unit || 0 },
        precio_unitario: unit,
        cantidad: 1,
        stock_available: stockNow,
      }];
    });
    setProductSearch("");
    setTimeout(() => productSearchRef.current?.focus(), 50);
  }, []); // setCart/setProductError/setProductSearch son estables (useState)

  const openCodePicker = useCallback((matches) => {
    setCodePickerMatches(matches);
    const ids = matches.map((m) => m.producto_id).filter(Boolean);
    if (!ids.length) return;
    supabase
      .from("product_main_image_v")
      .select("producto_id, main_image_url")
      .in("producto_id", ids)
      .then(({ data }) => {
        const map = {};
        (data || []).forEach((row) => { map[row.producto_id] = row.main_image_url; });
        setCodePickerImages(map);
      });
  }, []);

  const handlePickCodeMatch = useCallback((match) => {
    setCodePickerMatches(null);
    setCodePickerImages({});
    handleAddProduct(match);
  }, [handleAddProduct]);

  const handleEditQuantity = useCallback((producto_id, cantidad) => {
    setCart((cart) =>
      cart.map((item) => {
        if (item.producto_id !== producto_id) return item;
        const requestedQty = Number(cantidad);
        const maxStock = Number(item.stock_available ?? item.cantidad_disponible ?? item.stock);
        const hasStockLimit = Number.isFinite(maxStock) && maxStock > 0;
        const safeRequestedQty = Number.isFinite(requestedQty) ? requestedQty : 1;
        const qty = Math.max(1, hasStockLimit ? Math.min(safeRequestedQty, maxStock) : safeRequestedQty);

        if (hasStockLimit && safeRequestedQty > maxStock) {
          toast.warning(
            `Only ${maxStock} available for "${item.nombre}". Quantity adjusted to available stock.`,
            4500
          );
        }

        const meta = item._pricing ?? extractPricingFromRow(item);
        const unit =
          unitPriceFromProduct(
            {
              base: Number(meta.base || 0),
              pct: Number(meta.pct || 0),
              bulkMin: meta.bulkMin != null ? Number(meta.bulkMin) : null,
              bulkPrice: meta.bulkPrice != null ? Number(meta.bulkPrice) : null,
            },
            qty
          ) || computeUnitPriceFromRow(item, qty);
        return { ...item, cantidad: qty, precio_unitario: unit };
      })
    );
  }, [toast]); // functional updater — no captura estado externo

  const handleRemoveProduct = useCallback((producto_id) => {
    setCart((cart) => cart.filter((p) => p.producto_id !== producto_id));
  }, []); // functional updater — no captura estado externo

  const handleSetDescuento = useCallback((producto_id, pct) => {
    const rawPct = Number(pct) || 0;
    if (rawPct > maxDescuentoPct) {
      toast.warning(`Max discount allowed: ${maxDescuentoPct}%. Contact an admin for a higher discount.`);
      setDiscountInputVal(String(maxDescuentoPct));
      return;
    }
    const pctNum = Math.max(0, Math.min(100, rawPct));
    setCart((cart) =>
      cart.map((item) => {
        if (item.producto_id !== producto_id) return item;
        const base = Number(item._pricing?.base || item.precio_unitario) || 0;
        const newPrice = pctNum > 0 ? Number((base * (1 - pctNum / 100)).toFixed(2)) : base;
        return { ...item, precio_unitario: newPrice, _manualDescuento: pctNum };
      })
    );
    setDiscountTarget(null);
    setDiscountInputVal("");
  }, [maxDescuentoPct]); // recrea solo cuando cambia el permiso de descuento

  const handleChangePayment = useCallback((index, field, value) => {
    setPayments((arr) => arr.map((p, i) => {
      if (i !== index) return p;
      if (p.terminalSessionId && ["succeeded", "reconciliation_pending", "reconciled"].includes(p.terminalStatus)) {
        return p;
      }
      if (field === "monto") {
        if (value === '' || value === '.' || value === '0' || value === 0) {
          return { ...p, [field]: 0 };
        }
        const numValue = Number(value);
        if (Number.isFinite(numValue) && numValue >= 0) {
          return { ...p, [field]: numValue };
        }
        return p;
      }
      return { ...p, [field]: value };
    }));
  }, []); // functional updater — no captura estado externo

  const handleAddPayment = useCallback(() => {
    setPayments((prevPayments) => {
      const alreadyPaid = prevPayments.reduce((sum, p) => sum + Number(p.monto || 0), 0);
      const remaining = Math.max(0, totalAPagar - alreadyPaid);
      const initialAmount = prevPayments.length === 0 ? saleTotal : remaining;
      const roundedAmount = Number(initialAmount.toFixed(2));
      return [...prevPayments, { forma: "efectivo", monto: roundedAmount }];
    });
  }, [saleTotal, totalAPagar]); // saleTotal ya es memoized; totalAPagar depende de él

  const handleRemovePayment = useCallback((index) => {
    setPayments((ps) => {
      const payment = ps[index];
      if (payment?.terminalSessionId && ["succeeded", "reconciliation_pending", "reconciled"].includes(payment.terminalStatus)) {
        return ps;
      }
      return ps.length === 1 ? ps : ps.filter((_, i) => i !== index);
    });
  }, []); // functional updater — no captura estado externo

  const handleBarcodeScanned = useCallback((code) => {
    setProductSearch(code.trim());
    setShowScanner(false);
    setTimeout(() => productSearchRef.current?.focus(), 150);
  }, []); // productSearchRef es estable (useRef)

  // Return mode has its own scanner flow. A scanned receipt/product code must
  // never leak into the sales cart search; it opens the return receipt finder.
  async function handleReturnBarcodeScanned(code) {
    const value = String(code || "").trim();
    if (!value) return;
    setShowScanner(false);
    setWalkinDevolucion(true);
    setSelectedClient(null);
    setSelectedInvoice(null);
    setInvoiceSearch("");
    setWalkinSearch(value);
    await loadWalkinSales(value);
  }

 // Verifica si los productos del pendiente tienen stock suficiente en la van
  async function checkPendingCartStock(cartItems, vanId) {
    if (!cartItems?.length || !vanId) return;
    const ids = cartItems.map(i => i.producto_id).filter(Boolean);
    if (!ids.length) return;

    const { data, error } = await supabase
      .from("stock_van")
      .select("producto_id, cantidad")
      .eq("van_id", vanId)
      .in("producto_id", ids);

    if (error || !data) return;

    const stockMap = new Map(data.map(r => [r.producto_id, Number(r.cantidad || 0)]));

    const issues = cartItems
      .filter(item => Number(item.cantidad || 1) > (stockMap.get(item.producto_id) ?? 0))
      .map(item => ({
        producto_id: item.producto_id,
        nombre: item.nombre,
        requested: Number(item.cantidad || 1),
        available: stockMap.get(item.producto_id) ?? 0,
      }));

    if (issues.length > 0) setPendingStockIssues(issues);
  }

  // Ajusta automáticamente el carrito al stock disponible
  function autoAdjustCart() {
    setCart(prev =>
      (Array.isArray(prev) ? prev : [])
        .filter(item => {
          const issue = pendingStockIssues.find(i => i.producto_id === item.producto_id);
          return !issue || issue.available > 0; // eliminar items sin stock
        })
        .map(item => {
          const issue = pendingStockIssues.find(i => i.producto_id === item.producto_id);
          if (!issue) return item;
          return { ...item, cantidad: issue.available }; // reducir al disponible
        })
    );
    setPendingStockIssues([]);
  }

 /* ── Client selection with pending-sale check ──────────────────── */
  // Any un-sold visit-notebook request for this client on this van — shown as a
  // reference panel regardless of how the client was reached (route list, search,
  // or the notebook's own "Open normal sale" link), so requests are never invisible.
  async function loadNotebookRequests(clientId) {
    if (!clientId || !van?.id) return;
    const { data } = await supabase
      .from("visit_notebook_items")
      .select("id,quantity,product_text,item_notes,visit_notebooks!inner(van_id)")
      .eq("cliente_id", clientId)
      .eq("sold", false)
      .eq("visit_notebooks.van_id", van.id)
      .order("sort_order");
    if (data?.length) setNotebookRequestSummary(data);
  }

  // Once the sale is actually completed, the shown notebook requests are
  // considered fulfilled — mark them sold so the barber's card clears out
  // of the Visit Notebook's running list instead of lingering there.
  async function markNotebookRequestsSold(clientId = selectedClient?.id) {
    if (!clientId || !van?.id) return 0;
    try {
      // Re-read at completion time instead of trusting the reference panel's
      // React state. Restored pending sales and slow client-selection queries
      // can legitimately leave that panel empty even though open requests exist.
      const { data: openRequests, error: loadError } = await supabase
        .from("visit_notebook_items")
        .select("id,visit_notebooks!inner(van_id)")
        .eq("cliente_id", clientId)
        .eq("sold", false)
        .eq("visit_notebooks.van_id", van.id);
      if (loadError) throw loadError;
      const ids = (openRequests || []).map((item) => item.id).filter(Boolean);
      if (!ids.length) return 0;
      const { error: updateError } = await supabase
        .from("visit_notebook_items")
        .update({ sold: true, picked: true, updated_at: new Date().toISOString() })
        .in("id", ids);
      if (updateError) throw updateError;
      setNotebookRequestSummary((current) => current.filter((item) => !ids.includes(item.id)));
      return ids.length;
    } catch (err) {
      console.warn("Could not mark notebook requests as sold:", err?.message);
      toast.warning("Sale saved, but the visit product list could not be cleared. Please retry from the visit notebook.", 7000);
      return 0;
    }
  }

  async function handleClientSelect(c) {
    // Reset current sale state first
    window.pendingSaleId = null;
    setNotebookRequestSummary([]);
    setCart([]);
    setPayments([{ forma: "efectivo", monto: 0 }]);

    // Check if this client has any pending sale on this van
    let canUseCloud = !isOffline;
    if (c?.id && van?.id && canUseCloud) {
      try {
        const pendingLookup = supabase
          .from("ventas_pendientes")
          .select("id, cliente_id, cliente_data, cart, total_estimado, updated_at, step, notes, payments")
          .eq("van_id", van.id)
          .eq("cliente_id", c.id)
          .in("estado", ["preparada", "en_progreso"])
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const { data: pending, error: pendingError } = await Promise.race([
          pendingLookup,
          new Promise((_, reject) => setTimeout(() => reject(new Error("offline-timeout")), 3000)),
        ]);
        if (pendingError) throw pendingError;

        if (pending) {
          // Pause — show the alert modal instead of setting the client immediately
          setPendingSaleAlert({ client: c, pendingSale: pending });
          return;
        }
      } catch (err) {
        // If the check fails, just continue normally
        console.warn("Could not check pending sales for client:", err?.message);
        canUseCloud = false;
        reportConnectionFailure();
      }
    }

    // No pending sale — proceed normally
    setSelectedClient(c);
    if (c?.id) loadNotebookRequests(c.id);
    // Return mode only needs the customer's sale history; avoid credit-agent
    // calls and limit calculations that belong to the sales flow.
    if (canUseCloud && navigator.onLine && appMode !== "devolucion") runCreditAgent(c.id);
  }

  async function handleSelectPendingSale(sale, fallbackClient = null) {
    // Si es una pending sale de la nube
    if (isCloudPendingSale(sale, fallbackClient)) {
      try {
        // Intentar "tomar" la venta (lock)
        await takePendingSale(sale.id);
      } catch (err) {
        toast.warning(err.message || 'Could not take this sale. It may be in use by another device.');
        return;
      }
      
      // Restaurar datos del cliente
      const restoredClient = resolvePendingSaleClient(sale, fallbackClient);
      setSelectedClient(restoredClient || { id: null, nombre: "Quick sale", balance: 0 });
      
      const restoredCart = Array.isArray(sale.cart) ? sale.cart : [];
      setCart(restoredCart);
      setPendingStockIssues([]); // limpiar advertencias anteriores
      setPayments(
        Array.isArray(sale.payments) && sale.payments.length > 0
          ? sale.payments
          : [{ forma: 'efectivo', monto: 0 }]
      );
      setNotes(sale.notes || '');
      setStep(sale.step || 1);
      setCurrentCloudPendingId(sale.id);

      // Verificar stock en tiempo real (no bloquea la UI)
      if (van?.id) checkPendingCartStock(restoredCart, van.id);

      // Ejecutar agente de crédito si tiene cliente
      if (restoredClient?.id) {
        runCreditAgent(restoredClient.id);
      }
    } else {
      // Legacy: pending sale de localStorage
      setSelectedClient(sale.client);
      setCart(sale.cart);
      setPayments(sale.payments);
      setNotes(sale.notes);
      setStep(sale.step);
      window.pendingSaleId = sale.id;
    }
    
    setModalPendingSales(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

    async function handleForceUnlockAndTake(sale) {
    const confirmed = await confirmDialog(
      "This sale is locked on another device.",
      {
        detail: "Unlock it and continue on this device? The other device may lose control.",
        confirmLabel: "Unlock & Take",
        danger: true,
      }
    );
    if (!confirmed) return;

    try {
      // 1. Forzar el desbloqueo en la nube
      const updatedSale = await forceTakePendingSale(sale.id);

      // 2. Cargar los datos en el formulario (similar a handleSelectPendingSale pero saltando el check de bloqueo)
      const clientData = updatedSale.cliente_data || {};
      setSelectedClient({
        ...clientData,
        id: updatedSale.cliente_id || clientData.id,
      });
      
      const restoredCart2 = Array.isArray(updatedSale.cart) ? updatedSale.cart : [];
      setCart(restoredCart2);
      setPendingStockIssues([]);
      setPayments(
        Array.isArray(updatedSale.payments) && updatedSale.payments.length > 0
          ? updatedSale.payments
          : [{ forma: 'efectivo', monto: 0 }]
      );
      setNotes(updatedSale.notes || '');
      setStep(updatedSale.step || 1);
      setCurrentCloudPendingId(updatedSale.id);

      // Verificar stock en tiempo real
      if (van?.id) checkPendingCartStock(restoredCart2, van.id);

      // Ejecutar agente de crédito si tiene cliente
      if (updatedSale.cliente_id) {
        runCreditAgent(updatedSale.cliente_id);
      }

      setModalPendingSales(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });

    } catch (err) {
      toast.error('Error unlocking sale: ' + err.message);
    }
  }

// 🆕 DEVOLUCIONES: Handler CORREGIDO para procesar devoluciones
async function handleProcessReturn() {
  setProcessingReturn(true);
  try {
    // 1. Construir lista de items a devolver
    const itemsToReturn = [];
    for (const item of selectedInvoice.detalle_ventas) {
      const qty = Number(returnQuantities[item.id] || 0);
      if (qty <= 0) continue;

      // 🔴 FIX: Validar contra cantidad DISPONIBLE (original - ya devuelta)
      const maxAvailable = item.cantidad_disponible ?? item.cantidad;
      if (qty > maxAvailable) {
        throw new Error(
          `You cannot return ${qty} of "${item.productos.nombre}". ` +
          `Available to return: ${maxAvailable}`
        );
      }

      itemsToReturn.push({
        detalle_venta_id: item.id,
        producto_id: item.productos?.id || item.producto_id,
        cantidad: qty,
        precio_unitario: item.precio_unitario,
        precio_cobrado: getReturnLineUnit(item),
        nombre: item.productos?.nombre || 'Producto',
      });
    }

    if (itemsToReturn.length === 0) {
      toast.warning("Select at least one product to return.");
      setProcessingReturn(false);
      return;
    }

    const returnQuote = getReturnQuote(selectedInvoice, returnQuantities);
    const totalRefund = returnQuote.total;

    // Confirmación con desglose
    const itemsSummary = itemsToReturn
      .map(it => `• ${it.nombre} x${it.cantidad} = ${fmt(it.cantidad * it.precio_cobrado)}`)
      .join('\n');

    // A store-credit exchange must always be represented by a customer account
    // so the credit can be applied to the replacement sale and reconciled in
    // A/R. For a walk-in, the account is created below only after confirmation.
    const wantsStoreCredit = returnType === "credit";
    const isCredit = wantsStoreCredit;
    const paidOnOriginal = getMoneyAppliedToSale(selectedInvoice);
    const moneyAlreadyRefunded = Math.max(0, Number(selectedInvoice.total_reembolsado || 0));
    const moneyStillRefundable = Math.max(0, Number((paidOnOriginal - moneyAlreadyRefunded).toFixed(2)));
    let debtReduction = 0;
    let storeCreditCreated = 0;
    if (isCredit && selectedClient?.id) {
      const account = await getCxcCliente(selectedClient.id);
      const currentDebt = Math.max(0, Number(account?.saldo || 0));
      debtReduction = Math.min(currentDebt, totalRefund);
      storeCreditCreated = Math.max(0, Number((totalRefund - debtReduction).toFixed(2)));
    }
    if (!isCredit && totalRefund > moneyStillRefundable + 0.005) {
      throw new Error(
        `This invoice only has ${fmt(moneyStillRefundable)} still refundable as money. ` +
        `Use "Reduce A/R" because no money should leave the business for the unpaid portion.`
      );
    }
    const refundLabel = isCredit
      ? [
          debtReduction > 0 ? `📉 Reduce customer A/R by ${fmt(debtReduction)}` : null,
          storeCreditCreated > 0 ? `🎁 Create ${fmt(storeCreditCreated)} customer store credit` : null,
          `No money leaves the business`,
        ].filter(Boolean).join("\n")
      : `💸 Refund ${fmt(totalRefund)} via ${refundMethod}`;

    const confirmed = await confirmDialog(
      `🔄 Confirm Return\n\n` +
      `${itemsSummary}\n\n` +
      (returnQuote.tax > 0 ? `Tax refund: ${fmt(returnQuote.tax)}\n` : "") +
      `Total: ${fmt(totalRefund)}\n` +
      refundLabel
    );
    if (!confirmed) {
      setProcessingReturn(false);
      return;
    }

    // Walk-in exchanges have no customer row to hold the credit. Create a
    // clearly labelled temporary account only after the user confirms, so a
    // cancelled return never leaves an orphan customer or ledger entry.
    let returnClient = selectedClient;
    if (isCredit && !returnClient?.id) {
      const saleRef = String(selectedInvoice.id || "").slice(0, 8).toUpperCase();
      const dateRef = new Date().toISOString().slice(0, 10);
      const { data: createdClient, error: createClientError } = await supabase
        .from("clientes")
        .insert([{
          nombre: `WALK-IN EXCHANGE ${dateRef} #${saleRef}`,
          negocio: "",
          telefono: "",
          email: "",
          direccion: "",
          notas: `Temporary account created for store-credit exchange of receipt ${saleRef}. Keep for audit; do not use for unrelated sales.`,
        }])
        .select("*")
        .single();
      if (createClientError || !createdClient) {
        throw createClientError || new Error("Could not create the temporary exchange account.");
      }
      returnClient = createdClient;
      setSelectedClient(createdClient);
    }

    let returnCashSession = null;
    if (storeMode) {
      returnCashSession = await resolveOpenStoreCashSession(supabase, van.id, usuario.id);
      if (!returnCashSession?.id) {
        throw new Error("Open the Cash Register on this computer before processing a store return.");
      }
    }

    const returnTransactionId = makeUUID();
    const { data: returnResult, error: returnError } = await supabase.rpc(
      "procesar_devolucion_transaccional",
      {
        p_transaction_id: returnTransactionId,
        p_venta_origen_id: selectedInvoice.id,
        p_cliente_id: returnClient?.id || null,
        p_van_id: van.id,
        p_usuario_id: usuario.id,
        p_tipo_devolucion: isCredit ? "credit" : "refund",
        p_metodo_reembolso: isCredit ? null : refundMethod,
        p_motivo: returnReason || "Return",
        p_items: itemsToReturn.map((item) => ({
          detalle_venta_id: item.detalle_venta_id,
          cantidad: item.cantidad,
        })),
      }
    );
    if (returnError) throw returnError;

    const result = returnResult?.[0];
    if (!result?.venta_devolucion_id) {
      throw new Error("The transactional return did not return a return ID.");
    }

    if (returnCashSession?.id) {
      const registerLink = await supabase.rpc("attach_store_sale_to_session", {
        p_sale_id: result.venta_devolucion_id,
        p_session_id: returnCashSession.id,
      });
      if (registerLink.error) {
        console.error("Return saved but could not be linked to the store register:", registerLink.error);
        toast.warning("Return saved, but its cash-register link needs review.", 7000);
      }
    }

    const finalTotal = Number(result.total_devolucion || totalRefund);
    const finalDebtReduction = Number(result.deuda_reducida || 0);
    const finalStoreCredit = Number(result.credito_favor_creado || 0);
    setClientStoreCredit(Math.max(0, Number(result.saldo_favor_resultante || 0)));

    logAudit({
      usuario, van,
      accion: "sale_return",
      entidadTipo: "venta",
      entidadId: selectedInvoice.id,
      extra: {
        venta_devolucion_id: result.venta_devolucion_id,
        tipo: isCredit ? "credit" : "refund",
        metodo_reembolso: isCredit ? null : refundMethod,
        motivo: returnReason || "Return",
        items: itemsToReturn.map((item) => ({ detalle_venta_id: item.detalle_venta_id, cantidad: item.cantidad })),
        totalDevolucion: finalTotal,
        deudaReducida: finalDebtReduction,
        creditoFavorCreado: finalStoreCredit,
      },
      nota: returnClient?.nombre || null,
    });

    if (isCredit) {
      const resultParts = [
        finalDebtReduction > 0 ? `debt reduced by ${fmt(finalDebtReduction)}` : null,
        finalStoreCredit > 0 ? `${fmt(finalStoreCredit)} saved as customer credit` : null,
      ].filter(Boolean).join(" and ");
      toast.return(`✅ Return processed — ${resultParts}. No money leaves the business.`, 8000);
    } else if (returnClient?.id) {
      toast.return(`✅ Return processed — refund ${fmt(finalTotal)} via ${refundMethod}.`, 6000);
    } else {
      toast.return(`✅ Walk-in return processed — refund ${fmt(finalTotal)} via ${refundMethod}.`, 6000);
    }

    // Resetear UI
    setSelectedInvoice(null);
    setReturnQuantities({});
    setReturnReason("");
    reloadInventory();
    
    if (returnClient?.id) {
      runCreditAgent(returnClient.id);
    }

  } catch (err) {
    console.error("Error en devolución:", err);
    const msg = err?.message || err?.code || err?.error || String(err) || "Unknown error";
    toast.error("Error processing return: " + msg);
  } finally {
    setProcessingReturn(false);
  }
}
async function handleDeletePendingSale(id) {
    const confirmed = await confirmDialog("Delete this pending sale?", {
      detail: "This action cannot be undone.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    
    try {
      await cancelPendingSale(id);
    } catch (err) {
      removePendingFromLSById(id);
    }
    
    if (currentCloudPendingId === id) {
      setCurrentCloudPendingId(null);
    }
    if (window.pendingSaleId === id) {
      window.pendingSaleId = null;
    }
  }

  function renderAddress(address) {
    if (!address) return "No address";
    if (typeof address === "string") {
      try {
        address = JSON.parse(address);
      } catch {}
    }
    if (typeof address === "object") {
      return [address.calle, address.ciudad, address.estado, address.zip].filter(Boolean).join(", ");
    }
    return address;
  }

  /* ===================== Guardar venta ===================== */
  async function saveSale() {
    // Blocks a second concurrent call (rapid double-click/double-tap) synchronously —
    // see submitGuardRef declaration above. Released on every exit path below.
    if (!submitGuardRef.current.tryAcquire()) {
      console.warn("saveSale: duplicate submit blocked (double-click guard)");
      return;
    }
    const candidateAgreementData = pendingAgreementData;
    const resolvedAgreementData =
      candidateAgreementData &&
      !candidateAgreementData.waiting &&
      Math.abs(Number(candidateAgreementData.montoCredito || 0) - Number(amountToCredit || 0)) <= 0.01
        ? candidateAgreementData
        : null;
    setSaving(true);
    setPaymentError("");
    // Use the same FIFO/store-credit-aware value shown in the checkout UI.
    // This is only the NEW credit created by this sale, not the prior A/R balance.
    const amountToCreditCheck = amountToCredit;
    const saleIsOffline = isOffline || !(await checkServerReachable({ force: true, timeoutMs: 3000 }));

     // 🆕 Generar transaction_id único para esta transacción física
  const transactionId = makeUUID();
	/* ========== AGENTE DE CRÉDITO: VALIDACIÓN PREVIA A GUARDAR ========== */
// Si la venta actual se paga completa (no se extiende crédito nuevo), omitir alertas de riesgo
if (!saleIsOffline && selectedClient?.id && amountToCreditCheck > 0.0001) {
  // Ejecutar agente contra el total actual
  await runCreditAgent(selectedClient.id, saleTotal);

  // Esperar carga
  if (clientRisk) {
    // 🔴 Riesgo ALTO → override modal
    if (clientRisk.nivel === "alto") {
      setSaving(false);
      const note = await openSaleBlockModal(
        "high_risk",
        `Credit Agent detected HIGH RISK for this client.\n\nRecommendation: request partial payment, reduce amount, or clear old debt first.`
      );
      if (!note) { submitGuardRef.current.release(); return; }
      saleOverrideRef.current = `[EXCEPTION: HIGH RISK OVERRIDE] ${note}`;
      setSaving(true);
    }

    // 🟡 Riesgo MEDIO → override modal (soft)
    if (clientRisk.nivel === "medio") {
      setSaving(false);
      const note = await openSaleBlockModal(
        "medium_risk",
        `Credit Agent detected MEDIUM RISK for this client.\n\nYou can still approve the sale with a reason.`
      );
      if (!note) { submitGuardRef.current.release(); return; }
      saleOverrideRef.current = `[OVERRIDE: MEDIUM RISK] ${note}`;
      setSaving(true);
    }
  }
}

    const currentPendingId = window.pendingSaleId;
    let storeCashSession = null;

    try {
      if (!usuario?.id) throw new Error("User not synced, please re-login.");
      if (!van?.id) throw new Error("Select a VAN first.");
	      if (!selectedClient) throw new Error("Select a client or choose Quick sale.");
	      if (cartSafe.length === 0) throw new Error("Add at least one product.");

      if (storeMode) {
        if (saleIsOffline) {
          const storedSessionId = getStoredStoreCashSessionIdForDevice(van.id, getStoreDeviceId());
          if (!storedSessionId) {
            throw new Error("Open the Cash Register before completing a Physical Store sale.");
          }
          storeCashSession = { id: storedSessionId };
        } else {
          const cacheKey = `${van.id}|${usuario.id}`;
          const cached = storeCashSessionCacheRef.current;
          if (cached.key === cacheKey && cached.session?.id) {
            storeCashSession = cached.session;
          } else {
            storeCashSession = await resolveOpenStoreCashSession(supabase, van.id, usuario.id);
            if (storeCashSession?.id) {
              storeCashSessionCacheRef.current = { key: cacheKey, session: storeCashSession };
            }
          }
          if (!storeCashSession?.id) {
            throw new Error("Open the Cash Register on this computer before completing the sale.");
          }
        }
      }

      const stockIssuesInCart = cartSafe
        .map((item) => {
          const available = Number(item.stock_available ?? item.cantidad_disponible ?? item.stock);
          const requested = Number(item.cantidad || 0);
          if (!Number.isFinite(available) || available <= 0 || requested <= available) return null;
          return {
            producto_id: item.producto_id,
            nombre: item.nombre,
            requested,
            available,
          };
        })
        .filter(Boolean);

      if (stockIssuesInCart.length > 0) {
        setPendingStockIssues(stockIssuesInCart);
        setStep(2);
        setPaymentError("Some product quantities are higher than available stock. Adjust them before saving.");
        toast.warning("Quantity is higher than available stock. Review the stock warning in the cart.", 5000);
        setSaving(false);
        return;
      }

	      if (!selectedClient?.id && amountToCredit > 0.005) {
	        setPaymentError(
	          `Quick Sale has no customer account. Collect the remaining ${fmt(amountToCredit)} before saving.`
	        );
	        setSaving(false);
	        return;
	      }

	      if (selectedClient?.id && amountToCredit > 0 && amountToCredit > creditAvailable + 0.0001) {
        setSaving(false);
        const note = await openSaleBlockModal(
          "credit_limit",
          `Credit limit exceeded by ${fmt(amountToCredit - creditAvailable)}.\n\nNeeded: ${fmt(amountToCredit)}  ·  Available: ${fmt(creditAvailable)}`
        );
        if (!note) return;
        saleOverrideRef.current = `[EXCEPTION: CREDIT LIMIT +${fmt(amountToCredit - creditAvailable)}] ${note}`;
        setSaving(true);
      }

      // ============== MODO OFFLINE ==============
      if (saleIsOffline) {
        try {
          // Calcular pagos y estado igual que en modo online
          const paid_offline = payments.reduce((s, p) => s + (p?.toAR ? 0 : Number(p.monto || 0)), 0);
          const oldDebt_offline = Math.max(0, balanceBefore);
          const payOldDebt_offline = Math.min(paid_offline, oldDebt_offline);
          const paidForSale_offline = Math.min(saleTotalWithTax, Math.max(0, paid_offline - payOldDebt_offline));
          const pendingFromSale_offline = Math.max(0, saleTotalWithTax - paidForSale_offline);
          const estadoPago_offline = pendingFromSale_offline === 0 ? "pagado" : paidForSale_offline > 0 ? "parcial" : "pendiente";

          const nonZeroPays_offline = payments.filter((p) => !p?.toAR && Number(p.monto) > 0);
          const payMap_offline = { efectivo: 0, tarjeta: 0, transferencia: 0, cheque: 0, otro: 0 };
          for (const p of nonZeroPays_offline) {
            if (payMap_offline[p.forma] !== undefined) payMap_offline[p.forma] += Number(p.monto || 0);
          }
          const metodoPrincipal_offline = nonZeroPays_offline.length === 1 ? (nonZeroPays_offline[0].forma || "mix") : "mix";

          // Preparar venta para guardar localmente — mismos campos que el insert online
          const ventaOffline = {
            // Identificación
            transaction_id: transactionId,
            cliente_id: selectedClient?.id ?? null,
            van_id: van.id,
            usuario_id: usuario.id,
            store_cash_session_id: storeCashSession?.id || null,
            // Totales (todos los campos que usa Supabase)
            total_venta: Number(saleTotalWithTax.toFixed(2)),
            total: Number(saleTotalWithTax.toFixed(2)),
            total_pagado: Number(paidForSale_offline.toFixed(2)),
            // Estado y método
            estado_pago: estadoPago_offline,
            metodo_pago: metodoPrincipal_offline,
            // Desglose por forma de pago
            pago_efectivo: Number((payMap_offline.efectivo || 0).toFixed(2)),
            pago_tarjeta: Number((payMap_offline.tarjeta || 0).toFixed(2)),
            pago_transferencia: Number((payMap_offline.transferencia || 0).toFixed(2)),
            pago_otro: Number(((payMap_offline.otro || 0) + (payMap_offline.cheque || 0)).toFixed(2)),
            // JSON de pago completo
            pago: {
              metodos: nonZeroPays_offline,
              map: payMap_offline,
              total_ingresado: Number(paid_offline.toFixed(2)),
              aplicado_venta: Number(paidForSale_offline.toFixed(2)),
              aplicado_deuda: Number(payOldDebt_offline.toFixed(2)),
              tax_rate: taxEnabled ? taxRate : 0,
              tax_amount: taxEnabled ? taxAmount : 0,
              subtotal: Number(saleTotal.toFixed(2)),
              tax_included: Boolean(taxEnabled && taxIncluded),
            },
            notas: [notes, saleOverrideRef.current, "[OFFLINE]"].filter(Boolean).join(" ").trim(),
            // Items con campos de descuento compatibles con detalle_ventas
            items: cartSafe.map((p) => {
              const meta = p._pricing || { base: p.precio_unitario, pct: 0 };
              const base = Number(meta.base || p.precio_unitario || 0);
              const pct  = Number(meta.pct || p._manualDescuento || 0);
              // precio final real que pagó el cliente
              const finalUnit = Number((base * (1 - pct / 100)).toFixed(2));
              const qty = Number(p.cantidad);
              return {
                producto_id: p.producto_id,
                nombre: p.nombre,
                cantidad: qty,
                precio_unitario: base,             // base (para referencia)
                precio_unit: base,
                descuento_pct: pct,
                subtotal: Number((finalUnit * qty).toFixed(2)), // real
              };
            }),
            // Pagos originales para referencia
            payments: payments.filter((p) => !p?.toAR && Number(p.monto) > 0),
            // The sync worker clears every still-open visit request for this
            // customer only after the offline sale reaches Supabase.
            visit_notebook_client_id: selectedClient?.id || null,
            // Fecha real de la transacción (sin campo fecha_venta — no existe en BD)
            created_at: new Date().toISOString(),
          };

          await guardarVentaOffline(ventaOffline);
          const updatedInventory = await descontarInventarioVanLocal(van.id, cartSafe);
          if (updatedInventory.length > 0) {
            setAllProducts(updatedInventory);
            setTopProducts(updatedInventory.slice(0, 50));
            setProducts((prev) => prev
              .map((row) => {
                const sold = cartSafe.find((item) => item.producto_id === row.producto_id);
                if (!sold) return row;
                return { ...row, cantidad: Math.max(0, Number(row.cantidad || 0) - Number(sold.cantidad || 0)) };
              })
              .filter((row) => Number(row.cantidad || 0) > 0)
            );
            await refreshOfflineReady();
          }
          if (selectedClient?.id) {
            const balanceDelta = Number((pendingFromSale_offline - payOldDebt_offline).toFixed(2));
            const updatedClient = await ajustarClienteBalanceLocal(selectedClient.id, balanceDelta);
            if (updatedClient) {
              setSelectedClient((prev) => prev?.id === updatedClient.id ? { ...prev, ...updatedClient } : prev);
              setCxcBalance(Number(updatedClient._saldo_real ?? updatedClient.balance ?? 0));
            }
          }

          // The SMS/email receipt can't be sent right now (no network for the
          // SMS/email provider) — queue it so the UI can remind the cashier
          // once the connection is back, instead of just dropping it silently.
          if (selectedClient?.telefono || selectedClient?.email) {
            try {
              const totalOwed_offline = oldDebt_offline + saleTotalWithTax;
              const change_offline = Math.max(0, Number((paid_offline - totalOwed_offline).toFixed(2)));
              const oldDebtRemaining_offline = Math.max(0, Number((oldDebt_offline - payOldDebt_offline).toFixed(2)));
              const newDue_offline = Number((oldDebtRemaining_offline + pendingFromSale_offline).toFixed(2));
              await guardarReciboPendiente({
                clientName: selectedClient?.nombre || "",
                telefono: selectedClient?.telefono || "",
                email: selectedClient?.email || "",
                payload: {
                  saleId: transactionId,
                  clientName: selectedClient?.nombre || "",
                  creditNumber: getCreditNumber(selectedClient),
                  dateStr: new Date().toLocaleString(),
                  pointOfSaleName: van?.nombre || van?.alias || `Van ${van?.id || ""}`,
                  items: cartSafe.map((p) => ({
                    name: p.nombre,
                    qty: p.cantidad,
                    unit: p.precio_unitario,
                    subtotal: p.cantidad * p.precio_unitario,
                  })),
                  saleTotal: saleTotalWithTax,
                  paid: paidForSale_offline + payOldDebt_offline,
                  change: change_offline,
                  prevBalance: oldDebt_offline,
                  saleRemaining: pendingFromSale_offline,
                  newDue: newDue_offline,
                },
              });
              await refreshPendingReceipts();
            } catch (reciboErr) {
              console.warn('No se pudo encolar el recibo offline (no bloquea la venta):', reciboErr?.message);
            }
          }

          toast.info(`Sale saved offline — ${fmt(saleTotalWithTax)} for ${selectedClient?.nombre || 'Quick Sale'}. Will sync automatically when connection is restored.`, 6000);

          if (currentPendingId) {
            removePendingFromLSById(currentPendingId);
            window.pendingSaleId = null;
          }
          // Do not mark cloud requests fulfilled before an offline sale has
          // actually synchronized. syncManager performs this step afterward.
          clearSale();
          return;
        } catch (offlineError) {
          setPaymentError("❌ Error guardando offline: " + offlineError.message);
          console.error("Error offline:", offlineError);
          return;
        }
      }
      // ============== FIN MODO OFFLINE ==============

      if (amountToCredit > 0) {
        const ok = await confirmDialog(
          `This sale will leave ${fmt(amountToCredit)} on the customer's account (credit).`,
          {
            detail: selectedClient
              ? `Limit: ${fmt(creditLimit)} · Before: ${fmt(creditAvailable)} · After: ${fmt(creditAvailableAfter)}`
              : "No credit history yet.",
            confirmLabel: "Save Sale",
          }
        );
        if (!ok) return;
      }

      // ✅ FIFO dentro de saveSale
const oldDebtNow         = Math.max(0, balanceBefore);
const creditToOldDebtNow = Math.min(storeCreditApplied, oldDebtNow);
const creditForSaleNow   = Math.min(saleTotalWithTax, Math.max(0, storeCreditApplied - creditToOldDebtNow));
const remainingOldDebtNow = Math.max(0, oldDebtNow - creditToOldDebtNow);
const payOldDebtNow      = Math.min(paid, remainingOldDebtNow); // dinero real: deuda vieja primero
const paidForSaleNow     = Math.min(
  Math.max(0, saleTotalWithTax - creditForSaleNow),
  Math.max(0, paid - payOldDebtNow)
);
const totalSettledForSaleNow = Number((creditForSaleNow + paidForSaleNow).toFixed(2));
const totalAPagarNow     = Math.max(0, oldDebtNow + saleTotalWithTax - storeCreditApplied);
const changeNow          = Math.max(0, paid - totalAPagarNow);

if (agreementAllocationMode === "selected" && payOldDebtNow > 0.005) {
  const selectedCapacity = (acuerdosCuotasReales || [])
    .filter((cuota) => selectedAgreementInstallmentIds.includes(cuota.id))
    .reduce(
      (sum, cuota) => sum + Math.max(0, Number(cuota.monto || 0) - Number(cuota.monto_pagado || 0)),
      0
    );
  if (selectedAgreementInstallmentIds.length === 0 || selectedCapacity + 0.005 < payOldDebtNow) {
    setPaymentError(
      `Select enough installments to cover ${fmt(payOldDebtNow)} applied to the previous balance.`
    );
    setSaving(false);
    submitGuardRef.current.release();
    return;
  }
}

// ✅ Validar pago mínimo antes de guardar
const pagoMinimoReq = calcularPagoMinimo(oldDebtNow);
if (pagoMinimoReq > 0 && paid + creditToOldDebtNow < pagoMinimoReq) {
  const ok = await confirmDialog(
    `Minimum payment required: ${fmt(pagoMinimoReq)}`,
    {
      detail: `Balance: ${fmt(oldDebtNow)} · Payment/credit applied: ${fmt(paid + creditToOldDebtNow)} · Short by: ${fmt(pagoMinimoReq - paid - creditToOldDebtNow)}. Authorize exception?`,
      confirmLabel: "Authorize & Save",
      danger: true,
    }
  );
  if (!ok) { setSaving(false); return; }
}

      const pendingFromThisSale = Math.max(0, saleTotalWithTax - totalSettledForSaleNow);

      if (!selectedClient?.id && pendingFromThisSale > 0.005) {
        setPaymentError(
          `Select a customer to send ${fmt(pendingFromThisSale)} to A/R, or collect the remaining balance before saving.`
        );
        setSaving(false);
        return;
      }

      const estadoPago =
        pendingFromThisSale === 0 ? "pagado" : totalSettledForSaleNow > 0 ? "parcial" : "pendiente";

      const nonZeroPayments = payments.filter((p) => !p?.toAR && Number(p.monto) > 0);

      // 🔴 Require transfer sub-type (Zelle, Cash App, Venmo, Apple Pay)
      const missingSubType = nonZeroPayments.find(
        (p) => p.forma === "transferencia" && !p.subMetodo
      );
      if (missingSubType) {
        setPaymentError("⚠️ Please select the transfer type: Zelle, Cash App, Venmo, or Apple Pay.");
        setSaving(false);
        return;
      }
      const missingCheckReference = nonZeroPayments.find(
        (p) => p.forma === "cheque" && !String(p.referencia || "").trim()
      );
      if (missingCheckReference) {
        setPaymentError("⚠️ Please enter the check number or reference.");
        setSaving(false);
        return;
      }

      const paidApplied = Number((paidForSaleNow + payOldDebtNow).toFixed(2));

      let remainingToApply = paidApplied;
      const metodosAplicados = [];
      for (const p of nonZeroPayments) {
        if (remainingToApply <= 0) break;
        const original = Number(p.monto || 0);
        const usar = Math.min(original, remainingToApply);
        if (usar > 0) {
          metodosAplicados.push({ ...p, monto: Number(usar.toFixed(2)) });
          remainingToApply = Number((remainingToApply - usar).toFixed(2));
        }
      }

      const metodoPrincipal =
        metodosAplicados.length === 1 ? (metodosAplicados[0].forma || "mix") : "mix";

      const paymentMap = { efectivo: 0, tarjeta: 0, transferencia: 0, cheque: 0, otro: 0 };
      for (const p of metodosAplicados) {
        if (paymentMap[p.forma] !== undefined) {
          paymentMap[p.forma] += Number(p.monto || 0);
        }
      }

      const pagoEfectivo      = Number((paymentMap.efectivo     || 0).toFixed(2));
      const pagoTarjeta       = Number((paymentMap.tarjeta      || 0).toFixed(2));
      const pagoTransf        = Number((paymentMap.transferencia || 0).toFixed(2));
      const pagoTransferencia = pagoTransf; // alias used in receipt payload
      const pagoOtro          = Number(((paymentMap.otro || 0) + (paymentMap.cheque || 0)).toFixed(2));

      const itemsForDb = cartSafe.map((p) => {
        const meta = p._pricing || { base: p.precio_unitario, pct: 0, bulkMin: null, bulkPrice: null };
        const qty = Number(p.cantidad);
        let base = Number(meta.base || p.precio_unitario) || 0;
        let descuento_pct = 0;

        const hasBulk = meta.bulkMin != null && meta.bulkPrice != null && qty >= Number(meta.bulkMin);
        if (p._manualDescuento > 0) {
          descuento_pct = Number(p._manualDescuento);
        } else if (hasBulk && base > 0 && Number(meta.bulkPrice) > 0) {
          descuento_pct = Math.max(0, (1 - Number(meta.bulkPrice) / base) * 100);
        } else if (Number(meta.pct) > 0) {
          descuento_pct = Number(meta.pct);
        }

        if (!base || !Number.isFinite(base)) {
          base = Number(p.precio_unitario) || 0;
          descuento_pct = 0;
        }

        return {
          producto_id: p.producto_id,
          cantidad: qty,
          precio_unit: Number(base.toFixed(2)),
          descuento_pct: Number(descuento_pct.toFixed(4)),
        };
      });

      // Build transfer sub-method breakdown (Zelle, CashApp, Venmo, Apple Pay)
      const transferSubMap = { zelle: 0, cashapp: 0, venmo: 0, applepay: 0, other: 0 };
      for (const pm of metodosAplicados) {
        if (pm.forma === "transferencia") {
          const sub = pm.subMetodo && transferSubMap[pm.subMetodo] !== undefined ? pm.subMetodo : "other";
          transferSubMap[sub] = Number((transferSubMap[sub] + Number(pm.monto || 0)).toFixed(2));
        }
      }

      const pagoJson = {
  metodos: metodosAplicados,
  map: paymentMap,
  transferencia_detalle: transferSubMap,
  total_ingresado: Number(paid.toFixed(2)),
  aplicado_venta: Number(paidForSaleNow.toFixed(2)),
  aplicado_deuda: Number(payOldDebtNow.toFixed(2)),
  credito_favor_aplicado: Number(storeCreditApplied.toFixed(2)),
  credito_favor_aplicado_venta: Number(creditForSaleNow.toFixed(2)),
  credito_favor_aplicado_deuda: Number(creditToOldDebtNow.toFixed(2)),
  acuerdo_aplicacion: agreementAllocationMode,
  acuerdo_cuotas_seleccionadas:
    agreementAllocationMode === "selected" ? selectedAgreementInstallmentIds : [],
  cambio: Number(changeNow.toFixed(2)),
  ajuste_por_venta: Number(pendingFromThisSale.toFixed(2)),
  transaction_id: transactionId, // 🆕 UUID para deduplicación
};

      const transactionItems = itemsForDb.map((it) => {
        const pct = Number(it.descuento_pct || 0);
        const finalUnit = Number((it.precio_unit * (1 - pct / 100)).toFixed(2));
        return {
          producto_id: it.producto_id,
          cantidad: it.cantidad,
          precio_unitario: it.precio_unit,
          descuento: pct,
          subtotal: Number((finalUnit * it.cantidad).toFixed(2)),
        };
      });

      const montoParaCxC = Number(payOldDebtNow.toFixed(2));
      const { data: transactionResult, error: transactionError } = await supabase.rpc(
        "guardar_venta_con_cuotas_transaccional",
        {
          p_transaction_id: transactionId,
          p_cliente_id: selectedClient?.id ?? null,
          p_van_id: van.id,
          p_usuario_id: usuario.id,
          p_total: Number(saleTotalWithTax.toFixed(2)),
          p_total_pagado: totalSettledForSaleNow,
          p_estado_pago: estadoPago,
          p_metodo_pago: metodoPrincipal,
          p_pago: {
            ...pagoJson,
            tax_rate: taxEnabled ? taxRate : 0,
            tax_amount: taxEnabled ? taxAmount : 0,
            subtotal: Number(saleTotal.toFixed(2)),
            tax_included: Boolean(taxEnabled && taxIncluded),
          },
          p_pago_efectivo: pagoEfectivo,
          p_pago_tarjeta: pagoTarjeta,
          p_pago_transferencia: pagoTransf,
          p_pago_otro: pagoOtro,
          p_notas: [notes, saleOverrideRef.current].filter(Boolean).join("\n") || null,
          p_items: transactionItems,
          p_deuda_nueva: Number(pendingFromThisSale.toFixed(2)),
          p_pago_deuda_anterior: montoParaCxC,
          p_credito_favor_aplicado: Number(storeCreditApplied.toFixed(2)),
          p_credito_favor_a_deuda: Number(creditToOldDebtNow.toFixed(2)),
          p_acuerdo_aplicacion: agreementAllocationMode === "selected" ? "selected" : "auto",
          p_acuerdo_cuota_ids:
            agreementAllocationMode === "selected" ? selectedAgreementInstallmentIds : [],
        }
      );
      if (transactionError) throw transactionError;
      const ventaId = transactionResult?.[0]?.venta_id;
      if (!ventaId) throw new Error("The transactional sale did not return a sale ID.");
      setClientStoreCredit(Math.max(0, Number(transactionResult?.[0]?.credito_favor_restante || 0)));

      if (storeMode && storeCashSession?.id) {
        const registerLink = await supabase.rpc("attach_store_sale_to_session", {
          p_sale_id: ventaId,
          p_session_id: storeCashSession.id,
        });
        if (registerLink.error) {
          console.error("Sale saved but could not be linked to the store register:", registerLink.error);
          toast.warning("Sale saved, but its cash-register link needs review.", 7000);
          // The cached session may have been closed elsewhere — force a fresh lookup next sale.
          storeCashSessionCacheRef.current = { key: null, session: null };
        }
      }

      // Audit: discretionary (manual) line-item discounts
      const manualDiscountLines = cartSafe
        .filter((p) => Number(p._manualDescuento) > 0)
        .map((p) => ({
          producto_id: p.producto_id,
          nombre: p.nombre,
          manualDescuentoPct: Number(p._manualDescuento),
          cantidad: Number(p.cantidad),
        }));
      if (manualDiscountLines.length > 0) {
        logAudit({
          usuario, van,
          accion: "discount_applied",
          entidadTipo: "venta",
          entidadId: ventaId,
          extra: { lines: manualDiscountLines },
          nota: selectedClient?.nombre || null,
        });
      }

      const prevDue = Math.max(0, balanceBefore);
      const balancePost = balanceBefore + saleTotalWithTax - (totalSettledForSaleNow + payOldDebtNow + creditToOldDebtNow);
      const newDue = Math.max(0, balancePost);
      const refreshedCredit = selectedClient?.id && !isOffline
        ? await getCxcCliente(selectedClient.id)
        : null;

      // Tenant-owned sales get their own business name/email on the
      // receipt instead of Tools4Care's; resolveTenantBrand() falls back to
      // Tools4Care's own fields for anything the tenant hasn't set yet.
      const receiptBrand = isTenantUser ? await resolveTenantBrand(usuario.tenant_id) : null;

      const payload = {
        saleId: ventaId,
        clientName: selectedClient?.nombre || "",
        clientEmail: selectedClient?.email || "",
        clientPhone: selectedClient?.telefono || "",
        creditNumber: getCreditNumber(selectedClient),
        dateStr: new Date().toLocaleString(),
        pointOfSaleName: van?.nombre || van?.alias || `Van ${van?.id || ""}`,
        items: cartSafe.map((p) => ({
          name: p.nombre,
          qty: p.cantidad,
          unit: p.precio_unitario,
          subtotal: p.cantidad * p.precio_unitario,
        })),
        saleTotal: saleTotalWithTax,
        paid: paidForSaleNow + payOldDebtNow,
        storeCreditApplied,
        change: changeNow,
        prevBalance: prevDue,
        saleRemaining: pendingFromThisSale,
        newDue,
        creditScore: refreshedCredit?.score ?? selectedClient?.score_credito,
        creditLimit: refreshedCredit?.limite ?? creditLimit,
        availableBefore: creditAvailable,
        availableAfter: refreshedCredit?.disponible ?? Math.max(0, creditLimit - Math.max(0, balancePost)),
        // Payment method breakdown for receipt
        paymentMethod: metodoPrincipal,
        pagoEfectivo,
        pagoTarjeta,
        pagoTransferencia,
        // The online store (tools4care.com/store) is Tools4Care's own —
        // other tenants on this platform don't have one, so only promote it
        // on Tools4Care's own receipts.
        storeUrl: !isTenantUser ? "https://tools4care.com/store" : null,
        // Falls back to COMPANY_NAME/COMPANY_EMAIL (the existing Tools4Care
        // constants) inside printThermalReceipt/composeReceiptMessageEN when
        // null, so a non-tenant sale's receipt is unchanged.
        companyName: receiptBrand?.nombre || null,
        companyEmail: receiptBrand?.email || null,
      };
// 🆕 CREAR ACUERDO DE PAGO si hay crédito
      let createdAgreementPlan = null;
     if (saleTotalWithTax > 100 && pendingFromThisSale > 0 && selectedClient?.id && agreementSystemReady && !resolvedAgreementData?.skipped) {
        try {
          // Usar el plan que el vendedor seleccionó en el modal
          const cuotasSeleccionadas = resolvedAgreementData?.plan?.num_cuotas || null;
          
          const resultAcuerdo = await crearAcuerdo({
        clienteId: selectedClient.id || null,
            ventaId: ventaId,
            vanId: van.id,
            montoCredito: Number(pendingFromThisSale.toFixed(2)),
            saldoAnterior: Number(Math.max(0, balancePost - pendingFromThisSale).toFixed(2)),
            numCuotas: cuotasSeleccionadas,
            excepcionVendedor: resolvedAgreementData?.isException || false,
            excepcionNota: resolvedAgreementData?.exceptionNote || null,
          });

          if (resultAcuerdo.ok) {
            createdAgreementPlan = resultAcuerdo.acuerdo.plan;
            setAgreementPlan(resultAcuerdo.acuerdo.plan);
          } else {
            toast.warning(
              "Sale saved, but the payment agreement needs review: " +
                (resultAcuerdo.error || "the agreement could not be created"),
              8000
            );
          }
        } catch (e) {
          console.warn('⚠️ Error creando acuerdo (no bloquea la venta):', e.message);
        }
      }

// ========== 🆕 PEGAR AQUÍ — SMS CON CALENDARIO ==========
      const agreementPlanForSMS = saleTotalWithTax > 100
        ? createdAgreementPlan || agreementPlan || (
        pendingFromThisSale > 0 && !resolvedAgreementData?.skipped
          ? generarPlanPago(pendingFromThisSale, { numCuotas: resolvedAgreementData?.numCuotas })
          : null
      )
        : null;

      // Sending the receipt (SMS/email) involves a channel-picker modal and a
      // network call to a third-party provider that can be slow — run it in
      // the background so completing the sale (print, next customer) never
      // waits on it.
      (async () => {
        if (agreementPlanForSMS && agreementPlanForSMS.cuotas?.length > 0) {
          const scheduleLines = agreementPlanForSMS.cuotas
            .map(c => `#${c.numero_cuota}: $${c.monto.toFixed(2)} due ${c.fecha_display}`)
            .join('\n');

          const payloadWithSchedule = {
            ...payload,
            notas: (payload.notas || '') + '\n---\nPAYMENT SCHEDULE:\n' + scheduleLines,
          };

          try {
            await requestAndSendNotifications({
              client: selectedClient,
              payload: payloadWithSchedule,
            });
          } catch (smsErr) {
            console.warn('SMS error (non-blocking):', smsErr.message);
            try {
              await requestAndSendNotifications({ client: selectedClient, payload });
            } catch { /* silenciar */ }
          }
        } else {
          await requestAndSendNotifications({ client: selectedClient, payload });
        }
      })().catch((err) => console.warn('Notification flow error (non-blocking):', err?.message));

           // ✅ Limpiar venta pendiente de la NUBE si existía
      if (currentCloudPendingId) {
        try {
          await completePendingSale(currentCloudPendingId, ventaId);
        } catch (e) {
          console.warn('⚠️ Error completando pending sale en cloud:', e.message);
        }
      }

      // ✅ Limpiar venta pendiente de localStorage (legacy)
      if (currentPendingId) {
        removePendingFromLSById(currentPendingId);
        window.pendingSaleId = null;
      }

      // ✅ Store receipt for reprint / POS actions
      lastReceiptRef.current = payload;
      setShowPOSActions(true);

      await markNotebookRequestsSold();
      clearSale();

    } catch (err) {
      console.error("❌ Error en saveSale:", err);
      setPaymentError("❌ " + (err.message || "Error saving sale"));
    } finally {
      setSaving(false);
      submitGuardRef.current.release();
    }
  }

  /* ======================== MODALES ======================== */

  // 🆕 MODAL QR CON FEE MEJORADO
  function renderQRModal() {
    if (!showQRModal) return null;

    const paymentIdx = qrPaymentIndex;
    const hasFee = paymentIdx !== null && applyCardFee[paymentIdx];
    const baseAmount = paymentIdx !== null ? Number(payments[paymentIdx]?.monto || 0) : 0;
    const feeAmount = hasFee ? baseAmount * (cardFeePercentage / 100) : 0;

    return (
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
          <div className="bg-gradient-to-r from-purple-600 to-indigo-600 text-white p-4 flex items-center justify-between">
            <h3 className="font-bold text-lg flex items-center gap-2">
              💳 Pago con Tarjeta - Stripe
            </h3>
            <button
              className="text-white hover:bg-white/20 w-8 h-8 rounded-full transition-colors flex items-center justify-center"
              onClick={handleCloseQRModal}
            >
              ✖️
            </button>
          </div>

          <div className="p-6 text-center space-y-4">
            {hasFee ? (
              <div className="space-y-2">
                <div className="text-sm text-gray-600">Base Amount</div>
                <div className="text-xl font-semibold text-gray-900">{fmt(baseAmount)}</div>
                
                <div className="text-sm text-purple-600">+ Card Fee ({cardFeePercentage}%)</div>
                <div className="text-lg font-semibold text-purple-600">{fmt(feeAmount)}</div>
                
                <div className="border-t-2 border-gray-300 pt-2 mt-2">
                  <div className="text-sm text-gray-600">Total to Charge</div>
                  <div className="text-3xl font-bold text-gray-900">{fmt(qrAmount)}</div>
                </div>
              </div>
            ) : (
              <div className="text-2xl font-bold text-gray-900">
                Amount to pay: {fmt(qrAmount)}
              </div>
            )}

            {qrCodeData && (
              <div className="bg-white p-4 rounded-xl border-4 border-purple-200 inline-block">
                <img 
                  src={qrCodeData} 
                  alt="Payment QR code" 
                  className="w-64 h-64"
                />
              </div>
            )}

            <div className="space-y-2">
              <p className="text-gray-700 font-semibold">
                📱 Scan the QR code with your phone
              </p>
              <p className="text-sm text-gray-600">
                The customer can pay securely with their card
              </p>
              {hasFee && (
                <p className="text-xs text-purple-600 font-semibold">
                  ⚠️ Amount includes the {cardFeePercentage}% processing fee
                </p>
              )}
            </div>

            {qrPollingActive && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                <div className="flex items-center justify-center gap-2 text-blue-700">
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-700"></div>
                  <span className="font-semibold">Waiting for payment confirmation...</span>
                </div>
              </div>
            )}

            <div className="pt-4">
              <button
                onClick={handleCloseQRModal}
                className="w-full bg-gray-500 hover:bg-gray-600 text-white px-6 py-3 rounded-lg font-semibold transition-colors"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 🆕 DEVOLUCIONES: Renderizar lista de facturas del cliente
function renderClientInvoiceList() {
  if (appMode !== 'devolucion' || !selectedClient || clientSalesHistory.length === 0) {
    return null;
  }

  // Client-side filter by invoice # or date
  const tl = invoiceSearch.trim().toLowerCase();
  const filtered = tl.length >= 2
      ? clientSalesHistory.filter(s => {
        if (s.id.toLowerCase().includes(tl)) return true;
        if ((s.numero_factura || "").toLowerCase().includes(tl)) return true;
        const dateLocale = new Date(s.created_at).toLocaleDateString("en-US");
        const dateISO    = new Date(s.created_at).toISOString().slice(0, 10);
        if (dateLocale.includes(tl) || dateISO.includes(tl)) return true;
        const names = (s.detalle_ventas || []).map(d => (d.productos?.nombre || "").toLowerCase()).join(" ");
        if (names.includes(tl)) return true;
        return false;
      })
    : clientSalesHistory;

  return (
    <div className="bg-orange-50 border-2 border-orange-200 rounded-xl p-4 mb-4 shadow-sm">
      <div className="flex justify-between items-center mb-3">
        <h3 className="font-bold text-orange-900 flex items-center gap-2">
          📜 {selectedClient.nombre} — Invoices
        </h3>
        <button
          onClick={() => setAppMode('venta')}
          className="text-xs text-orange-700 underline hover:text-orange-900"
        >
          ❌ Exit Return
        </button>
      </div>

      {/* Search inside client history */}
      <div className="mb-3">
        <input
          type="text"
          value={invoiceSearch}
          onChange={e => { setInvoiceSearch(e.target.value); setSelectedInvoice(null); }}
          placeholder="🔍 Search by invoice #, date (05/25), or product…"
          className="w-full border-2 border-orange-200 rounded-lg px-3 py-2 text-sm focus:border-orange-500 outline-none bg-white"
        />
        {tl.length >= 2 && (
          <div className="text-[10px] text-gray-500 mt-1 ml-1">
            {filtered.length} of {clientSalesHistory.length} invoices — tap one to return
          </div>
        )}
      </div>

      <div className="space-y-2 max-h-64 overflow-y-auto">
        {filtered.length === 0 && (
          <div className="text-center text-sm text-gray-500 py-4">No invoices match your search</div>
        )}
        {filtered.map((sale) => {
          const totalDevuelto = sale.total_devuelto || 0;
          const originalTotal = Number(sale.total ?? sale.total_venta ?? 0);
          const fullReturned = totalDevuelto >= originalTotal;
          const allItemsReturned = sale.detalle_ventas?.every(
            d => (d.cantidad_disponible ?? d.cantidad) <= 0
          );

          return (
            <button
              key={sale.id}
              onClick={() => {
                if (fullReturned || allItemsReturned) {
                  toast.warning('This sale has already been fully returned.');
                  return;
                }
                setSelectedInvoice(sale);
              }}
              disabled={fullReturned || allItemsReturned}
              className={`w-full text-left bg-white border rounded-lg p-3 transition-all flex justify-between items-center group ${
                fullReturned || allItemsReturned
                  ? 'border-gray-300 opacity-50 cursor-not-allowed'
                  : selectedInvoice?.id === sale.id
                    ? 'border-orange-500 ring-2 ring-orange-200'
                    : 'border-orange-100 hover:border-orange-400 hover:bg-orange-100'
              }`}
            >
              <div className="min-w-0">
                <div className="font-mono text-xs font-bold text-gray-700 flex items-center gap-1 flex-wrap">
                  {sale.numero_factura || `#${sale.id.slice(0, 8)}…`}
                  {sale.tiene_devoluciones && (
                    <span className="text-[10px] bg-yellow-100 text-yellow-700 px-1.5 py-0.5 rounded-full">partial return</span>
                  )}
                  {(fullReturned || allItemsReturned) && (
                    <span className="text-[10px] bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded-full">fully returned</span>
                  )}
                </div>
                <div className="text-[11px] text-gray-500 mt-0.5">
                  {new Date(sale.created_at).toLocaleString()}
                </div>
                <div className="text-[11px] text-gray-600 truncate mt-0.5">
                  {(sale.detalle_ventas || []).map(d => d.productos?.nombre).filter(Boolean).join(", ") || "—"}
                </div>
              </div>
              <div className="text-right flex-shrink-0 ml-2">
                <div className="font-bold text-gray-900">{fmt(originalTotal)}</div>
                {totalDevuelto > 0 && (
                  <div className="text-xs text-orange-600">returned: {fmt(totalDevuelto)}</div>
                )}
                <div className={`text-xs font-semibold ${
                  sale.estado_pago === 'pendiente' ? 'text-red-600' : 'text-green-600'
                }`}>
                  {sale.estado_pago}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// 🆕 DEVOLUCIONES: Renderizar detalles y formulario de devolución
function renderReturnDetails() {
  if (appMode !== 'devolucion' || !selectedInvoice) return null;

  const returnQuote = getReturnQuote(selectedInvoice, returnQuantities);
  const totalReturn = returnQuote.total;

  const totalPreviouslyReturned = Number(selectedInvoice.total_devuelto || 0);
  const originalPaid = getMoneyAppliedToSale(selectedInvoice);
  const refundableMoney = Math.max(0, originalPaid - Number(selectedInvoice.total_reembolsado || 0));
  const returnReasonOptions = ["Damaged", "Wrong item", "Customer changed mind", "Duplicate purchase"];

  return (
    <div className={`bg-white border-2 border-orange-200 rounded-xl shadow-sm mb-4 ${storeMode ? "p-5 sm:p-6" : "p-4"}`}>
      <div className="flex justify-between items-center mb-4 border-b pb-2">
        <div>
          <h3 className="font-bold text-orange-900">
            🔄 Return · Receipt #{selectedInvoice.id.slice(0, 8)}
          </h3>
          <div className="text-xs text-gray-500 mt-1">
            Sold {new Date(selectedInvoice.created_at).toLocaleString()} · Original total {fmt(selectedInvoice.total ?? selectedInvoice.total_venta)}
          </div>
        </div>
        <button 
          onClick={() => { setSelectedInvoice(null); setReturnQuantities({}); }}
          className={`text-gray-600 border border-gray-200 hover:bg-gray-50 rounded-lg font-semibold ${storeMode ? "px-4 py-3 text-sm" : "px-2 py-1 text-xs"}`}
        >
          Change receipt
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[10px] uppercase font-bold text-slate-500">Money refundable</div>
            <div className="text-base font-black text-slate-900 mt-1">{fmt(refundableMoney)}</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <div className="text-[10px] uppercase font-bold text-amber-700">Returned before</div>
            <div className="text-base font-black text-amber-800 mt-1">{fmt(totalPreviouslyReturned)}</div>
          </div>
          <div className="rounded-xl border border-orange-200 bg-orange-50 p-3">
            <div className="text-[10px] uppercase font-bold text-orange-700">This return</div>
            <div className="text-base font-black text-orange-800 mt-1">{fmt(totalReturn)}</div>
          </div>
      </div>

      <div className="space-y-2 mb-4">
        <p className="text-sm text-gray-600 font-semibold">Select products to return:</p>
        
        {selectedInvoice.detalle_ventas.map((item) => {
          // 🆕 Usar cantidad disponible (descontando devoluciones previas)
          const maxQty = item.cantidad_disponible ?? item.cantidad;
          const alreadyReturned = item.cantidad_devuelta || 0;
          const currentReturn = Number(returnQuantities[item.id] || 0);
          
          if (maxQty <= 0) {
            // Item completamente devuelto
            return (
              <div key={item.id} className="flex items-center justify-between border p-2 rounded bg-gray-100 opacity-50">
                <div className="flex-1">
                  <span className="font-semibold text-sm line-through">{item.productos.nombre}</span>
                  <span className="text-xs text-gray-500 ml-2">✅ Fully returned</span>
                </div>
              </div>
            );
          }

          return (
            <div key={item.id} className={`flex items-center justify-between border rounded-xl bg-gray-50 gap-3 ${storeMode ? "p-4" : "p-2"}`}>
              <div className="flex-1">
                <span className="font-semibold text-sm">{item.productos.nombre}</span>
                <div className="text-xs text-gray-500">
                  {fmt(getReturnLineUnit(item))} ea. ·
                  Bought: {item.cantidad}
                  {alreadyReturned > 0 && (
                    <span className="text-orange-600 ml-1">
                      · Already returned: {alreadyReturned}
                    </span>
                  )}
                  · <span className="font-semibold text-green-700">Available: {maxQty}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button 
                  className={`${storeMode ? "w-12 h-12 text-2xl" : "w-7 h-7"} rounded-xl bg-red-100 border border-red-200 text-red-700 font-bold hover:bg-red-200 flex items-center justify-center active:scale-95`}
                  onClick={() => {
                    if (currentReturn > 0) {
                      setReturnQuantities(prev => ({...prev, [item.id]: currentReturn - 1}));
                    }
                  }}
                >−</button>
                <span className={`${storeMode ? "w-10 text-xl" : "w-8"} text-center font-bold`}>{currentReturn}</span>
                <button 
                  className={`${storeMode ? "w-12 h-12 text-2xl" : "w-7 h-7"} rounded-xl bg-green-100 border border-green-200 text-green-700 font-bold hover:bg-green-200 flex items-center justify-center active:scale-95`}
                  onClick={() => {
                    if (currentReturn < maxQty) {
                      setReturnQuantities(prev => ({...prev, [item.id]: currentReturn + 1}));
                    }
                  }}
                >+</button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Return reason */}
      <div className="mb-4">
        <label className="block text-xs font-bold text-gray-700 mb-1">
          Return reason (optional)
        </label>
        <input
          type="text"
          className={`w-full border-2 border-gray-200 rounded-xl text-sm focus:border-orange-400 outline-none ${storeMode ? "p-4 text-base" : "p-2"}`}
          placeholder="Example: damaged product or incorrect item"
          value={returnReason}
          onChange={(e) => setReturnReason(e.target.value)}
        />
        {storeMode && (
          <div className="flex flex-wrap gap-2 mt-2">
            {returnReasonOptions.map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => setReturnReason(reason)}
                className={`min-h-11 px-4 py-2 rounded-xl border text-sm font-semibold transition-colors ${
                  returnReason === reason
                    ? "border-orange-500 bg-orange-100 text-orange-900"
                    : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                }`}
              >
                {reason}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Return type selector */}
      {totalReturn > 0 && (
        <div className="mb-4">
          <div className="text-xs font-bold text-gray-700 mb-2 uppercase tracking-wide">Return Type</div>
          <div className="grid grid-cols-2 gap-2">
            {/* Money Refund */}
            <button
              onClick={() => setReturnType("cash")}
              className={`flex flex-col items-center gap-1.5 px-3 rounded-xl border-2 transition-all ${storeMode ? "py-5 min-h-32" : "py-3"} ${
                returnType === "cash"
                  ? "border-green-500 bg-green-50 shadow-md"
                  : "border-gray-200 bg-white hover:border-gray-300"
              }`}
            >
              <span className="text-2xl">💸</span>
              <span className="font-bold text-sm text-gray-900">Refund Money</span>
              <span className="text-[10px] text-gray-500 text-center">Money actually leaves the business</span>
              {returnType === "cash" && <span className="text-[10px] font-bold text-green-600">✓ Selected</span>}
            </button>

            {/* Store credit / exchange — walk-ins receive a temporary account */}
            <button
              onClick={() => setReturnType("credit")}
              className={`flex flex-col items-center gap-1.5 px-3 rounded-xl border-2 transition-all ${storeMode ? "py-5 min-h-32" : "py-3"} ${
                returnType === "credit"
                  ? "border-blue-500 bg-blue-50 shadow-md"
                  : "border-gray-200 bg-white hover:border-gray-300"
              }`}
            >
              <span className="text-2xl">🎁</span>
              <span className="font-bold text-sm text-gray-900">Exchange / Store Credit</span>
              <span className="text-[10px] text-gray-500 text-center">
                {selectedClient?.id ? "Reduce A/R or save credit — no cash returned" : "Creates a temporary walk-in account and saves credit"}
              </span>
              {returnType === "credit" && <span className="text-[10px] font-bold text-blue-600">✓ Selected</span>}
            </button>
          </div>
          {returnType === "cash" && (
            <div className="mt-3">
              <label className="block text-xs font-bold text-gray-700 mb-1">Refund method</label>
              <select
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value)}
                className={`w-full border-2 border-orange-200 rounded-xl bg-white font-semibold ${storeMode ? "p-4 text-base" : "p-2.5 text-sm"}`}
              >
                <option value="efectivo">Cash</option>
                {!isTenantUser && <option value="tarjeta">Card</option>}
                <option value="transferencia">Transfer / Zelle / Venmo / Cash App</option>
                <option value="otro">Other</option>
              </select>
            </div>
          )}
        </div>
      )}

      {/* Total summary */}
      {totalReturn > 0 && (
        <div className={`border rounded-xl p-3 mb-4 text-center ${
          returnType === "credit" ? "bg-blue-50 border-blue-200" : "bg-orange-50 border-orange-200"
        }`}>
          <div className="text-xs uppercase font-semibold text-gray-500 mb-1">Total to Return</div>
          <div className={`text-3xl font-black ${returnType === "credit" ? "text-blue-700" : "text-orange-700"}`}>
            {fmt(totalReturn)}
          </div>
          {returnQuote.tax > 0 && (
            <div className="mt-1 text-xs font-semibold text-gray-600">
              Includes {fmt(returnQuote.tax)} tax refund{returnQuote.taxIncluded ? " already included in item prices" : ""}
            </div>
          )}
          <div className="text-xs text-gray-600 mt-1">
            {returnType === "credit"
              ? `📉 ${fmt(totalReturn)} reduces ${selectedClient?.nombre || "customer"}'s debt. No cash leaves the business.`
              : `💸 Refund ${fmt(totalReturn)} via ${refundMethod}`
            }
          </div>
        </div>
      )}

      <button
        onClick={handleProcessReturn}
        disabled={processingReturn || Object.values(returnQuantities).every(q => !q || q === 0)}
        className={`w-full disabled:bg-gray-300 text-white py-4 rounded-xl font-bold transition-all text-lg shadow-lg ${
          returnType === "credit"
            ? "bg-blue-600 hover:bg-blue-700 shadow-blue-200"
            : "bg-orange-600 hover:bg-orange-700 shadow-orange-200"
        }`}
      >
        {processingReturn
          ? "⏳ Processing…"
          : returnType === "credit"
          ? `📉 Reduce A/R (${fmt(totalReturn)})`
          : `💸 Process Money Refund (${fmt(totalReturn)})`
        }
      </button>
    </div>
  );
}
function renderPendingSalesModal() {
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[80vh] overflow-hidden">
        <div className="bg-gradient-to-r from-blue-600 to-blue-700 text-white p-4 flex items-center justify-between">
          <h3 className="font-bold text-lg flex items-center gap-2">
            📂 Pending Sales
          </h3>

          <div className="flex items-center gap-2">
            {/* Indicador de dispositivo actual */}
            <span className="text-xs bg-white/20 px-2 py-1 rounded-full">
              {deviceInfo.isPC ? '💻 PC' : deviceInfo.isPhone ? '📱 Phone' : '📱 Tablet'}
            </span>

            <button
              className="text-white hover:bg-white/20 w-8 h-8 rounded-full transition-colors flex items-center justify-center disabled:opacity-50"
              onClick={() => refreshPendingSales({ silent: false })}
              disabled={cloudPendingLoading}
              title="Refresh"
            >
              {cloudPendingLoading
                ? <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                : <span>🔄</span>
              }
            </button>
            
            <button
              className="text-white hover:bg-white/20 w-8 h-8 rounded-full transition-colors flex items-center justify-center"
              onClick={() => setModalPendingSales(false)}
            >
              ✖️
            </button>
          </div>
        </div>

        {/* Stats rápidos */}
        {pendingStats.total > 0 && (
          <div className="px-4 pt-3 flex gap-2">
            <span className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded-full font-semibold">
              📋 {pendingStats.preparadas} ready
            </span>
            <span className="text-xs bg-amber-100 text-amber-700 px-2 py-1 rounded-full font-semibold">
              ⏳ {pendingStats.enProgreso} in progress
            </span>
            <span className="text-xs bg-purple-100 text-purple-700 px-2 py-1 rounded-full font-semibold">
              🔗 Synced across devices
            </span>
          </div>
        )}

        <div className="p-4 overflow-y-auto max-h-[60vh]">
          {pendingSales.length === 0 ? (
            <div className="text-gray-400 text-center py-8">
              <div className="text-4xl mb-2">📭</div>
              <div>No pending sales</div>
              <div className="text-xs mt-1">
                Sales prepared on any device will appear here
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {pendingSales.map((v) => {
                const clientName = v.cliente_data?.nombre || 'Quick sale';
                const clientBusiness = v.cliente_data?.negocio;
                const cartCount = Array.isArray(v.cart) ? v.cart.length : 0;
                const total = Number(v.total_estimado || 0);
                const isLocked = v.locked_by && v.locked_by !== deviceInfo.id;
                const isMine = v.dispositivo_id === deviceInfo.id;
                const createdOnPC = v.dispositivo === 'pc';
                const createdOnPhone = v.dispositivo === 'phone';
                
                return (
                  <div 
                    key={v.id} 
                    className={`rounded-lg p-4 border-2 transition-all ${
                      isLocked 
                        ? 'bg-gray-100 border-gray-300 opacity-60' 
                        : v.estado === 'en_progreso'
                        ? 'bg-amber-50 border-amber-300'
                        : 'bg-gray-50 border-gray-200 hover:border-blue-300'
                    }`}
                  >
                    <div className="flex flex-col gap-3">
                      {/* Header con info del cliente */}
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="font-bold text-gray-900 flex items-center gap-2 flex-wrap">
                            👤 {clientName}
                            {clientBusiness && (
                              <span className="bg-blue-100 text-blue-700 text-xs px-2 py-0.5 rounded-full">
                                {clientBusiness}
                              </span>
                            )}
                          </div>
                          
                          <div className="text-sm text-gray-600 mt-1 flex items-center gap-2 flex-wrap">
                            <span>📦 {cartCount} products</span>
                            {total > 0 && (
                              <span className="font-semibold text-blue-700">
                                💰 ${total.toFixed(2)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      
                      {/* Badges de estado y dispositivo */}
                      <div className="flex items-center gap-2 flex-wrap">
                        {/* Dispositivo origen */}
                        <span className={`text-xs px-2 py-1 rounded-full font-semibold ${
                          createdOnPC 
                            ? 'bg-indigo-100 text-indigo-700' 
                            : 'bg-green-100 text-green-700'
                        }`}>
                          {createdOnPC ? '💻 From PC' : createdOnPhone ? '📱 From Phone' : '📱 Mobile'}
                        </span>
                        
                        {/* Estado */}
                        <span className={`text-xs px-2 py-1 rounded-full font-semibold ${
                          v.estado === 'preparada'
                            ? 'bg-blue-100 text-blue-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}>
                          {v.estado === 'preparada' ? '✅ Ready' : '⏳ In progress'}
                        </span>
                        
                        {/* Step */}
                        <span className="text-xs bg-gray-200 text-gray-600 px-2 py-1 rounded-full">
                          Step {v.step}/3
                        </span>
                        
                        {/* Lock indicator */}
                        {isLocked && (
                          <span className="text-xs bg-red-100 text-red-700 px-2 py-1 rounded-full font-semibold">
                            🔒 In use
                          </span>
                        )}
                        
                        {/* Time */}
                        <span className="text-xs text-gray-500">
                          {new Date(v.updated_at || v.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                      
                                    {/* Botones de acción */}
                      <div className="flex gap-2">
                        {isLocked ? (
                          // Si está bloqueado, mostramos botón para Desbloquear
                          <button
                            className="flex-1 bg-amber-500 hover:bg-amber-600 text-white px-4 py-2 rounded-lg font-semibold shadow-md transition-all duration-200"
                            onClick={() => handleForceUnlockAndTake(v)}
                            title="Force unlock and resume this sale"
                          >
                            🔓 Unlock
                          </button>
                        ) : (
                          // Si no está bloqueada, botón normal de Retomar
                          <button
                            className="flex-1 bg-gradient-to-r from-blue-500 to-blue-600 hover:shadow-lg text-white px-4 py-2 rounded-lg font-semibold shadow-md transition-all duration-200"
                            onClick={() => handleSelectPendingSale(v)}
                          >
                            ▶️ Retomar
                          </button>
                        )}
                        
                        {puedeCancelarVentas && (
                          <button
                            className="bg-gradient-to-r from-red-500 to-red-600 text-white px-3 py-2 rounded-lg font-semibold shadow-md hover:shadow-lg transition-all duration-200"
                            onClick={() => handleDeletePendingSale(v.id)}
                          >
                            🗑️
                          </button>
                        )}
      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
/* ======================== Paso 1: Cliente ======================== */
function renderStepClient() {
  const clientsSafe = Array.isArray(clients) ? clients : [];
  const creditNum = getCreditNumber(selectedClient);
  const offlineCacheReady = offlineReady.clients > 0 && offlineReady.products > 0;
  const offlineLastPrepared = offlineReady.lastPrepared
    ? new Date(offlineReady.lastPrepared).toLocaleString()
    : "Not prepared";
  const renderOfflinePrepCard = () => (
    <details className={`group rounded-xl border px-3 py-2 ${
      isOffline
        ? offlineCacheReady ? "bg-amber-50 border-amber-200" : "bg-red-50 border-red-200"
        : offlineCacheReady ? "bg-emerald-50 border-emerald-200" : "bg-slate-50 border-slate-200"
    }`}>
      <summary className="list-none cursor-pointer flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${
            isOffline ? offlineCacheReady ? "bg-amber-500" : "bg-red-500" : offlineCacheReady ? "bg-emerald-500" : "bg-slate-400"
          }`} />
          <div className="min-w-0">
            <div className={`text-xs sm:text-sm font-bold truncate ${
              isOffline ? offlineCacheReady ? "text-amber-800" : "text-red-800" : offlineCacheReady ? "text-emerald-800" : "text-slate-700"
            }`}>
              {isOffline ? "Offline" : "Ready offline"} · {offlineReady.clients} clients · {offlineReady.products} products
              {offlinePendingCount > 0 && ` · ${offlinePendingCount} pending`}
              {pendingReceipts.length > 0 && ` · ${pendingReceipts.length} receipt${pendingReceipts.length > 1 ? "s" : ""} to send`}
            </div>
            {(globalSyncError || offlineReady.error) && (
              <div className="text-[11px] text-red-700 truncate">
                {globalSyncError || offlineReady.error}
              </div>
            )}
          </div>
        </div>
        <span className="text-[11px] font-bold text-slate-500 group-open:hidden">Manage</span>
        <span className="hidden text-[11px] font-bold text-slate-500 group-open:inline">Close</span>
      </summary>
      <div className="mt-3 pt-3 border-t border-black/5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="text-xs text-gray-600">
          Last prepared: {offlineLastPrepared}
          {globalSyncing && " · syncing now"}
        </div>
        <div className="grid grid-cols-2 sm:flex gap-2">
          <button
            type="button"
            onClick={() => prepareOfflineData({ silent: false })}
            disabled={offlineReady.loading || globalSyncing}
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold disabled:opacity-50"
          >
            {offlineReady.loading ? "Preparing..." : "Prepare Offline"}
          </button>
          <button
            type="button"
            onClick={sincronizarAhora}
            disabled={globalSyncing || isOffline}
            className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
          >
            {globalSyncing ? "Syncing..." : "Sync Now"}
          </button>
          {pendingReceipts.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPendingReceipts(true)}
              className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
            >
              Send receipts ({pendingReceipts.length})
            </button>
          )}
        </div>
      </div>
    </details>
  );
  const startQuickSale = () => {
    window.pendingSaleId = null;
    setCart([]);
    setPayments([{ forma: "efectivo", monto: 0 }]);
    setSelectedClient({ id: null, nombre: "Quick sale", balance: 0 });
    setClientRisk(null);
    setClientBehavior(null);
    setCreditProfile(null);
    setStep(2);
  };

  if (selectedClient) {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-gray-800 flex items-center">
              👤 Select Client
            </h2>
            {migrationMode && (
              <span className="inline-flex items-center gap-1 text-xs bg-purple-50 text-purple-700 border border-purple-200 px-2 py-1 rounded">
                🔒 Migration mode
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <button
              className="bg-gradient-to-r from-blue-500 to-blue-600 text-white px-4 py-2 rounded-lg font-semibold shadow-md hover:shadow-lg transition-all duration-200"
              onClick={() => setModalPendingSales(true)}
              type="button"
            >
              📂 Pending ({pendingStats.total})
            </button>
            <button
              onClick={startQuickSale}
              type="button"
              className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-lg px-4 py-2 font-semibold shadow-md hover:shadow-lg transition-all duration-200"
            >
              ⚡ No Client
            </button>
          </div>
        </div>

        {renderOfflinePrepCard()}

        {/* ── Client card ── */}
        <div className="bg-white rounded-2xl border-2 border-blue-200 shadow-md overflow-hidden">

          {/* Name header strip */}
          <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-white text-xl font-bold leading-tight truncate">
                {selectedClient.nombre} {selectedClient.apellido || ""}
              </div>
              {selectedClient.negocio && (
                <div className="text-blue-200 text-sm mt-0.5 flex items-center gap-1">
                  🏢 {selectedClient.negocio}
                </div>
              )}
              {clientHistory?.lastSaleDate && (
                <div className="text-blue-200 text-xs mt-1 flex items-center gap-1">
                  🕒 Last sale: {new Date(clientHistory.lastSaleDate).toLocaleDateString('en-US')}
                </div>
              )}
            </div>
            <button
              className="shrink-0 bg-white/20 hover:bg-white/30 active:scale-95 text-white text-sm px-3 py-1.5 rounded-xl transition-all font-semibold"
              onClick={() => {
                window.pendingSaleId = null;
                setCart([]);
                setPayments([{ forma: "efectivo", monto: 0 }]);
                setSelectedClient(null);
              }}
            >
              🔄 Change
            </button>
          </div>

          {/* Contact chips */}
          <div className="px-4 py-3 flex flex-wrap gap-2 bg-gray-50 border-b border-gray-100">
            <span className="flex items-center gap-1.5 bg-white border border-green-200 text-green-800 rounded-full px-3 py-1 text-sm font-mono font-semibold shadow-sm">
              📞 {selectedClient.telefono || "—"}
            </span>
            {selectedClient.email && (
              <span className="flex items-center gap-1.5 bg-white border border-blue-200 text-blue-700 rounded-full px-3 py-1 text-sm font-mono shadow-sm truncate max-w-[220px]">
                📧 {selectedClient.email}
              </span>
            )}
            {selectedClient.direccion && (
              <span className="flex items-center gap-1.5 bg-white border border-amber-200 text-amber-700 rounded-full px-3 py-1 text-sm shadow-sm">
                📍 {renderAddress(selectedClient.direccion)}
              </span>
            )}
            <span className="flex items-center gap-1.5 bg-white border border-gray-200 text-gray-500 rounded-full px-3 py-1 text-xs shadow-sm font-mono">
              💳 #{creditNum}
            </span>
          </div>

          {/* Credit metrics grid — only for real clients */}
          {selectedClient.id && (
            <div className="grid grid-cols-2 gap-3 px-4 py-4 sm:grid-cols-3">
              <div className="text-center bg-blue-50 border border-blue-200 rounded-xl p-3">
                <div className="text-[10px] text-blue-600 font-bold uppercase tracking-wide">Limit</div>
                <div className="text-lg font-bold text-blue-800 mt-1">{fmt(Number(cxcLimit ?? policyLimit(clientScore)))}</div>
              </div>
              <div className="text-center bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                <div className="text-[10px] text-emerald-600 font-bold uppercase tracking-wide">Available Now</div>
                <div className="text-lg font-bold text-emerald-800 mt-1">{fmt(creditAvailable)}</div>
              </div>
              {balanceBefore > 0 ? (
                <div className="text-center bg-red-50 border-2 border-red-300 rounded-xl p-3">
                  <div className="text-[10px] text-red-600 font-bold uppercase tracking-wide">⚠ Balance Due</div>
                  <div className="text-lg font-bold text-red-700 mt-1">{fmt(balanceBefore)}</div>
                </div>
              ) : (
                <div className="text-center bg-gray-50 border border-gray-200 rounded-xl p-3">
                  <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wide">Balance</div>
                  <div className="text-lg font-bold text-gray-600 mt-1">$0.00</div>
                </div>
              )}
              {clientStoreCredit > 0 && (
                <div className="text-center bg-green-50 border-2 border-green-300 rounded-xl p-3">
                  <div className="text-[10px] text-green-700 font-bold uppercase tracking-wide">Store Credit</div>
                  <div className="text-lg font-bold text-green-800 mt-1">{fmt(clientStoreCredit)}</div>
                </div>
              )}
            </div>
          )}

          {/* Migration mode controls */}
          {migrationMode && selectedClient?.id && (
            <div className="px-4 pb-3 flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={async () => {
                  const info = await getCxcCliente(selectedClient.id);
                  if (info) { setCxcLimit(info.limite); setCxcAvailable(info.disponible); setCxcBalance(info.saldo); setClientStoreCredit(Number(info.saldo_favor || 0)); }
                }}
                className="text-xs bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg"
              >🔄 Refresh credit</button>
              <button
                type="button"
                onClick={() => { setAdjustAmount(""); setShowAdjustModal(true); }}
                className="text-xs bg-purple-600 hover:bg-purple-700 text-white px-3 py-1.5 rounded-lg"
              >🛠️ Set Opening Balance</button>
            </div>
          )}

          {/* Credit risk panel */}
          {clientRisk && (
            <div className="px-4 pb-4">
              <Suspense fallback={null}>
                <CreditRiskPanel
                  clientRisk={clientRisk}
                  creditProfile={creditProfile}
                  reglasCredito={reglasCredito}
                  cxcBalance={cxcBalance}
                  cxcLimit={cxcLimit}
                  cxcAvailable={cxcAvailable}
                  saleTotal={saleTotal}
                  onRefresh={() => runCreditAgent(selectedClient.id, saleTotal)}
                  productosHabituales={productosHabitualesConStock}
                  onAddHabitual={(productoId) => {
                    const match = productosHabitualesConStock.find((p) => p.producto_id === productoId);
                    if (match?._row) handleAddProduct(match._row);
                  }}
                />
              </Suspense>
            </div>
          )}
        </div>

        {/* Devolucion: invoice list + return details */}
        {renderClientInvoiceList()}
        {renderReturnDetails()}

        {/* Footer: refresh + continue */}
        <div className="flex items-center justify-between gap-3 pt-2 flex-wrap">
          <button
            type="button"
            className="text-sm text-blue-700 hover:text-blue-900 underline underline-offset-2 flex items-center gap-1"
            onClick={async () => {
              const info = await getCxcCliente(selectedClient?.id);
              if (info) { setCxcLimit(info.limite); setCxcAvailable(info.disponible); setCxcBalance(info.saldo); setClientStoreCredit(Number(info.saldo_favor || 0)); }
            }}
          >🔄 Refresh credit</button>
          <button
            className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white px-8 py-3 rounded-xl font-bold shadow-md hover:shadow-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={!selectedClient}
            onClick={() => setStep(2)}
          >
            Continue → Add Products
          </button>
        </div>
      </div>
    );
  }

  function renderReturnWorkspace() {
    const returnClients = (Array.isArray(clients) ? clients : []).slice(0, 8);
    const selectedName = selectedClient
      ? [selectedClient.nombre, selectedClient.apellido].filter(Boolean).join(" ") || selectedClient.negocio || "Customer"
      : "";
    return (
      <div className="min-h-[70vh] rounded-3xl bg-gradient-to-br from-orange-50 via-white to-slate-50 p-3 sm:p-5 lg:p-7">
        <div className="mx-auto max-w-6xl space-y-5">
          <header className="rounded-2xl bg-slate-950 p-4 text-white shadow-xl sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-orange-400/20 px-3 py-1 text-[11px] font-black uppercase tracking-[0.18em] text-orange-200"><span className="h-2 w-2 rounded-full bg-orange-400" /> Return workspace</div>
                <h1 className="text-2xl font-black tracking-tight sm:text-3xl">Returns & adjustments</h1>
                <p className="mt-1 max-w-2xl text-sm text-slate-300">Find the original sale, select only the items being returned, and choose where the value goes. Credit limits and sales controls are hidden here.</p>
              </div>
              <button type="button" onClick={() => { setAppMode("venta"); setWalkinDevolucion(false); setSelectedInvoice(null); setSelectedClient(null); setClientSalesHistory([]); setReturnQuantities({}); }} className="min-h-11 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold hover:bg-white/20">Exit returns</button>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button type="button" onClick={() => setShowScanner(true)} className="min-h-14 rounded-xl bg-orange-500 px-4 py-3 text-left font-bold shadow-lg hover:bg-orange-400"><span className="block text-lg">▦ Scan receipt / product</span><span className="block text-xs font-medium text-orange-950/70">Use a receipt or product code</span></button>
              <button type="button" onClick={() => { setWalkinDevolucion(true); setSelectedClient(null); setSelectedInvoice(null); setWalkinSearch(""); loadWalkinSales(""); }} className="min-h-14 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-left font-bold hover:bg-white/20"><span className="block text-lg">🧾 Search all receipts</span><span className="block text-xs font-medium text-slate-300">Includes walk-in sales</span></button>
              <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"><div className="text-xs font-bold uppercase tracking-wide text-slate-400">Current step</div><div className="mt-1 text-sm font-black">{selectedInvoice ? "Select return outcome" : selectedClient ? "Choose an original sale" : "Find customer or receipt"}</div></div>
            </div>
          </header>

          {!selectedInvoice && !walkinDevolucion && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex items-center justify-between"><div><h2 className="text-lg font-black text-slate-900">Find a customer</h2><p className="text-xs text-slate-500">Search by name, business, phone, email, or address.</p></div>{clientLoading && <span className="text-xs font-semibold text-orange-600">Searching…</span>}</div>
            <input type="search" value={clientSearch} onChange={(e) => { setClientSearch(e.target.value); setSelectedClient(null); setSelectedInvoice(null); }} placeholder="Search customer, business, phone or email…" className="min-h-12 w-full rounded-xl border-2 border-slate-200 bg-slate-50 px-4 text-base outline-none focus:border-orange-400 focus:bg-white focus:ring-4 focus:ring-orange-100" autoFocus />
            <div className="mt-3 grid gap-2 sm:grid-cols-2">{returnClients.map((client) => { const display = [client.nombre, client.apellido].filter(Boolean).join(" ") || client.negocio || "Unnamed customer"; return <button key={client.id} type="button" onClick={() => handleClientSelect(client)} className="rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-orange-300 hover:bg-orange-50"><div className="font-bold text-slate-900">{display}</div><div className="mt-1 truncate text-xs text-slate-500">{client.negocio || client.telefono || client.email || "Customer account"}</div></button>; })}</div>
            {!clientLoading && clientSearch.trim().length >= 2 && returnClients.length === 0 && <div className="py-5 text-center text-sm text-slate-500">No customer found. Try the receipt search for a walk-in.</div>}
          </section>}

          {selectedClient && !selectedInvoice && !walkinDevolucion && <div className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><span className="font-black text-orange-950">{selectedName}</span><span className="ml-2 text-orange-700">· Select an original sale below</span></div><button type="button" onClick={() => { setSelectedClient(null); setClientSearch(""); setClientSalesHistory([]); }} className="rounded-lg border border-orange-200 bg-white px-3 py-2 text-xs font-bold text-orange-800 hover:bg-orange-100">Change customer</button></div></div>}

          {walkinDevolucion && !selectedInvoice && <section className="rounded-2xl border border-orange-200 bg-white p-4 shadow-sm sm:p-5"><div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-lg font-black text-slate-900">Receipt finder</h2><p className="text-xs text-slate-500">Search invoice number, receipt ID, date, product, or customer.</p></div><button type="button" onClick={() => { setWalkinDevolucion(false); setWalkinSearch(""); setClientSalesHistory([]); }} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Back to customer search</button></div><input type="search" value={walkinSearch} onChange={(e) => { setWalkinSearch(e.target.value); loadWalkinSales(e.target.value); }} placeholder="Invoice #, receipt ID, date, product or customer…" className="min-h-12 w-full rounded-xl border-2 border-orange-200 bg-orange-50/40 px-4 text-base outline-none focus:border-orange-400 focus:bg-white focus:ring-4 focus:ring-orange-100" autoFocus />{walkinLoading && <div className="py-5 text-center text-sm font-semibold text-orange-600">Searching receipts…</div>}{!walkinLoading && clientSalesHistory.length === 0 && <div className="py-6 text-center text-sm text-slate-500">No eligible sales found.</div>}{!walkinLoading && clientSalesHistory.length > 0 && <div className="mt-3 grid max-h-[28rem] gap-2 overflow-y-auto">{clientSalesHistory.map((sale) => { const original = Number(sale.total ?? sale.total_venta ?? 0); const returned = Number(sale.total_devuelto || 0); const fullyReturned = returned >= original || sale.detalle_ventas?.every((d) => (d.cantidad_disponible ?? d.cantidad) <= 0); const customer = sale._client ? ([sale._client.nombre, sale._client.apellido].filter(Boolean).join(" ") || sale._client.negocio || "Customer") : "Walk-in customer"; return <button key={sale.id} type="button" disabled={fullyReturned} onClick={() => { if (fullyReturned) return; setSelectedClient(sale._client || null); setSelectedInvoice(sale); }} className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left ${fullyReturned ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-50" : "border-slate-200 bg-white hover:border-orange-300 hover:bg-orange-50"}`}><div className="min-w-0"><div className="font-mono text-xs font-black text-slate-800">{sale.numero_factura || `#${sale.id.slice(0, 8)}…`}</div><div className="mt-1 text-xs font-semibold text-blue-700">{customer}</div><div className="truncate text-xs text-slate-500">{new Date(sale.created_at).toLocaleString()} · {(sale.detalle_ventas || []).map((d) => d.productos?.nombre).filter(Boolean).join(", ") || "No product detail"}</div></div><div className="shrink-0 text-right"><div className="font-black text-slate-900">{fmt(original)}</div>{returned > 0 && <div className="text-[11px] font-semibold text-orange-600">Returned {fmt(returned)}</div>}<div className={`text-[10px] font-bold uppercase ${fullyReturned ? "text-slate-500" : "text-emerald-600"}`}>{fullyReturned ? "Fully returned" : "Available"}</div></div></button>; })}</div>}</section>}

          {selectedClient && !walkinDevolucion && renderClientInvoiceList()}
          {selectedInvoice && renderReturnDetails()}
          {!selectedInvoice && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="text-sm font-black uppercase tracking-wide text-slate-700">Return outcomes</h2><div className="mt-3 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-blue-200 bg-blue-50 p-3"><div className="font-bold text-blue-900">Refund money</div><div className="mt-1 text-xs text-blue-700">Return funds using the selected payment method.</div></div><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><div className="font-bold text-emerald-900">Store credit</div><div className="mt-1 text-xs text-emerald-700">Keep value with the customer for a future purchase.</div></div><div className="rounded-xl border border-purple-200 bg-purple-50 p-3"><div className="font-bold text-purple-900">Reduce A/R</div><div className="mt-1 text-xs text-purple-700">Apply the return against an unpaid balance.</div></div></div></section>}
          {showScanner && <Suspense fallback={null}><BarcodeScanner onScan={handleReturnBarcodeScanned} onClose={() => setShowScanner(false)} isActive={showScanner} /></Suspense>}
        </div>
      </div>
    );
  }

  if (appMode === "devolucion") return renderReturnWorkspace();

  return (
    <div className="space-y-4">

      {/* ── Return receipt finder ────────────────── */}
      {appMode === 'devolucion' && (
        <div className="bg-orange-50 border-2 border-orange-300 rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <span className="text-2xl">🔄</span>
              <div>
                <div className="font-bold text-orange-900 text-sm">Return Mode Active</div>
                <div className="text-orange-700 text-xs">Find any sale by invoice number, receipt ID, date, product or customer</div>
              </div>
            </div>
            <button
              onClick={() => { setAppMode('venta'); setWalkinDevolucion(false); setClientSalesHistory([]); }}
              className="text-xs bg-orange-100 hover:bg-orange-200 text-orange-800 font-semibold px-3 py-1.5 rounded-lg transition-colors"
            >✕ Exit Return Mode</button>
          </div>

          {/* Receipt search option */}
          {!walkinDevolucion ? (
            <button
              onClick={() => { setWalkinDevolucion(true); loadWalkinSales(""); }}
              className="w-full flex items-center gap-3 bg-white border-2 border-orange-200 hover:border-orange-400 rounded-xl px-4 py-3 transition-all active:scale-[0.99]"
            >
              <div className="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center flex-shrink-0">
                <span className="text-xl">🧾</span>
              </div>
              <div className="text-left">
                <div className="font-bold text-gray-900 text-sm">Find Receipt for Return</div>
                <div className="text-gray-500 text-xs">Search both customer and walk-in sales</div>
              </div>
            </button>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={walkinSearch}
                  onChange={(e) => { setWalkinSearch(e.target.value); loadWalkinSales(e.target.value); }}
                  placeholder="🔍 Invoice #, receipt ID, date, product or customer…"
                  className="flex-1 border-2 border-orange-300 rounded-lg px-3 py-2 text-sm focus:border-orange-500 outline-none"
                  autoFocus
                />
                <button
                  onClick={() => { setWalkinDevolucion(false); setWalkinSearch(""); setClientSalesHistory([]); }}
                  className="text-xs text-orange-600 underline px-2"
                >Cancel</button>
              </div>
              {walkinLoading && <div className="text-xs text-orange-600 text-center py-2">Searching receipts…</div>}
              {!walkinLoading && clientSalesHistory.length === 0 && (
                <div className="text-xs text-gray-500 text-center py-2">No matching receipts found</div>
              )}
              {!walkinLoading && clientSalesHistory.length > 0 && (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {clientSalesHistory.map(sale => {
                    const alreadyReturned = (sale.total_devuelto || 0) >= (sale.total || sale.total_venta || 0);
                    return (
                      <button
                        key={sale.id}
                        onClick={() => {
                          if (alreadyReturned) return;
                          setSelectedClient(sale._client || null);
                          setSelectedInvoice(sale);
                        }}
                        disabled={alreadyReturned}
                        className={`w-full text-left bg-white border rounded-xl px-3 py-2 text-sm transition-all flex justify-between items-center ${
                          alreadyReturned ? "opacity-40 cursor-not-allowed border-gray-200"
                            : selectedInvoice?.id === sale.id ? "border-orange-500 ring-2 ring-orange-200"
                            : "border-orange-100 hover:border-orange-400"
                        }`}
                      >
                        <div>
                          <div className="font-mono font-bold text-gray-700 text-xs">{sale.numero_factura || `#${sale.id.slice(0,8)}…`}</div>
                          <div className="text-[10px] font-semibold text-blue-700">{sale._client ? `${sale._client.nombre || ""} ${sale._client.apellido || ""}`.trim() || sale._client.negocio || "Customer" : "Walk-in Customer"}</div>
                          <div className="text-[10px] text-gray-500">{new Date(sale.created_at).toLocaleString()}</div>
                          <div className="text-[10px] text-gray-600 mt-0.5">
                            {(sale.detalle_ventas || []).map(d => d.productos?.nombre).filter(Boolean).join(", ") || "—"}
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0 ml-2">
                          <div className="font-bold text-gray-800">${Number(sale.total || sale.total_venta || 0).toFixed(2)}</div>
                          {sale.tiene_devoluciones && <div className="text-[9px] text-yellow-700 bg-yellow-100 px-1 rounded">partial return</div>}
                          {alreadyReturned && <div className="text-[9px] text-gray-500">fully returned</div>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Walk-in return details: show product selector after invoice is picked ── */}
      {walkinDevolucion && renderReturnDetails()}

      <div className="hidden space-y-3">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-bold text-gray-800 leading-tight">
                {appMode === 'devolucion' ? 'Search Customer for Return' : 'Sales'}
              </h2>
              <p className="text-xs text-gray-500">
                {appMode === 'devolucion' ? 'Find the customer or process a walk-in return.' : 'Start fast, or find a saved customer.'}
              </p>
            </div>
            {migrationMode && (
              <span className="shrink-0 inline-flex items-center gap-1 text-xs bg-purple-50 text-purple-700 border border-purple-200 px-2 py-1 rounded">
                Migration
              </span>
            )}
          </div>

          {storeMode && appMode === "venta" && (
            <section className="rounded-2xl border-2 border-blue-200 bg-gradient-to-r from-blue-50 to-indigo-50 p-3 sm:p-4 shadow-sm" aria-label="Store counter actions">
              <div className="flex items-center justify-between gap-3 mb-3">
                <div>
                  <div className="font-black text-blue-950">🏪 Store counter</div>
                  <div className="text-xs text-blue-700">Fast access for scanner, returns, receipt printer and cash drawer</div>
                </div>
                <span className="hidden sm:inline-flex rounded-full bg-blue-600 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-white">Store mode</span>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    startQuickSale();
                    setTimeout(() => productSearchRef.current?.focus(), 120);
                  }}
                  className="min-h-20 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-3 text-left shadow-sm active:scale-[0.98] transition-all"
                >
                  <span className="block text-2xl">▥</span>
                  <span className="block font-black mt-1">Scan products</span>
                  <span className="block text-[10px] text-blue-100">USB scanner ready</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAppMode("devolucion");
                    setWalkinDevolucion(false);
                    setSelectedInvoice(null);
                    setReturnQuantities({});
                    setClientSearch("");
                  }}
                  className="min-h-20 rounded-xl bg-orange-500 hover:bg-orange-600 text-white px-4 py-3 text-left shadow-sm active:scale-[0.98] transition-all"
                >
                  <span className="block text-2xl">↩</span>
                  <span className="block font-black mt-1">Return / Refund</span>
                  <span className="block text-[10px] text-orange-100">Find receipt or customer</span>
                </button>
                <button
                  type="button"
                  disabled={!lastReceiptRef.current}
                  onClick={() => lastReceiptRef.current && printThermalReceipt(lastReceiptRef.current)}
                  className="min-h-20 rounded-xl bg-slate-900 hover:bg-black disabled:bg-slate-300 disabled:cursor-not-allowed text-white px-4 py-3 text-left shadow-sm active:scale-[0.98] transition-all"
                >
                  <span className="block text-2xl">🖨️</span>
                  <span className="block font-black mt-1">Reprint receipt</span>
                  <span className="block text-[10px] text-slate-300">{lastReceiptRef.current ? "Last completed sale" : "No recent receipt"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCashDrawer()}
                  className="min-h-20 rounded-xl bg-amber-500 hover:bg-amber-600 text-white px-4 py-3 text-left shadow-sm active:scale-[0.98] transition-all"
                >
                  <span className="block text-2xl">💵</span>
                  <span className="block font-black mt-1">Open drawer</span>
                  <span className="block text-[10px] text-amber-100">Connected receipt printer</span>
                </button>
              </div>
            </section>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-[1.2fr_auto_auto_auto] gap-2">
            <button
              onClick={startQuickSale}
              type="button"
              className="col-span-2 sm:col-span-1 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl px-4 py-3 font-bold shadow-md hover:shadow-lg active:scale-[0.99] transition-all duration-200"
            >
              ⚡ No Client Sale
            </button>
            <button
              onClick={() => navigate("/clientes/nuevo", { replace: false })}
              type="button"
              className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl px-4 py-3 font-bold shadow-md active:scale-[0.99] transition-all duration-200"
            >
              + Client
            </button>
            <button
              className="bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 px-4 py-3 rounded-xl font-bold shadow-sm transition-all duration-200"
              onClick={() => {
                refreshPendingSales({ silent: true });
                setModalPendingSales(true);
              }}
              type="button"
            >
              Pending ({pendingStats.total})
            </button>
            <details className="relative col-span-2 sm:col-span-1">
              <summary className="block w-full list-none cursor-pointer bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 px-4 py-3 rounded-xl font-bold shadow-sm text-center">
                More
              </summary>
              <div className="absolute right-0 z-20 mt-2 w-48 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => { setMigrationMode(v => !v); toast.info(`Migration mode ${!migrationMode ? "ON" : "OFF"}`); }}
                    className={`w-full text-left text-xs px-3 py-2 rounded-lg font-semibold transition-all ${migrationMode ? "bg-purple-600 text-white" : "text-purple-700 hover:bg-purple-50"}`}
                  >
                    Migration mode
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => prepareOfflineData({ silent: false })}
                  disabled={offlineReady.loading || globalSyncing}
                  className="w-full text-left text-xs px-3 py-2 rounded-lg font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {offlineReady.loading ? "Preparing offline..." : "Prepare offline"}
                </button>
              </div>
            </details>
          </div>
        </div>

        {renderOfflinePrepCard()}

        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm shadow-sm">
          <span className="font-bold text-slate-900">{todayStats.sales} sales</span>
          <span className="h-1 w-1 rounded-full bg-slate-300" />
          <span className="font-bold text-slate-900">{todayStats.clients} clients</span>
          <span className="h-1 w-1 rounded-full bg-slate-300" />
          <span className="font-black text-amber-700">{fmt(todayStats.total)}</span>
          <span className="text-xs text-slate-400">today</span>
        </div>

        {recentClients.length > 0 && (
          <section data-testid="recent-clients" className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3 sm:p-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-xs font-black uppercase tracking-wide text-slate-600">Recent customers</span>
              <span className="text-[11px] text-slate-400">Tap to continue</span>
            </div>
            <div className="-mx-1 flex snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-1">
              {recentClients.map((c) => (
                <button
                  key={c.id}
                  onClick={() => handleClientSelect(c)}
                  className="min-w-[154px] max-w-[190px] shrink-0 snap-start rounded-xl border border-blue-100 bg-white px-3 py-3 text-left shadow-sm transition-all duration-200 hover:border-blue-300 hover:bg-blue-50 active:scale-[0.98]"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-blue-500" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-gray-900">
                        {c.nombre} {c.apellido || ""}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-gray-500">
                        {c.negocio || c.telefono || "Recent customer"}
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <section
        ref={clientSearchSectionRef}
        data-testid="client-search-section"
        className="sticky top-0 z-20 -mx-1 space-y-2 scroll-mt-2 bg-white px-1 pb-2 pt-1 sm:static sm:mx-0 sm:space-y-3 sm:bg-transparent sm:px-0 sm:pb-0 sm:pt-4"
      >
        <div className="flex items-end justify-between gap-3 px-1">
          <div>
            <label htmlFor="client-search-input" className="block text-sm font-black text-slate-800">Find a customer</label>
            <p className="mt-0.5 text-xs text-slate-500">Search by name, phone, email or business.</p>
          </div>
          <span className="hidden text-[11px] font-semibold text-blue-600 sm:block">Start typing to filter</span>
        </div>
        <div className="relative">
          <input
            ref={clientSearchInputRef}
            id="client-search-input"
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            aria-label="Find a customer"
            placeholder={
              appMode === 'devolucion'
                ? "Search customer for return…"
                : "Name, phone, email or business…"
            }
            className={`min-h-14 w-full rounded-xl border-2 px-4 py-4 pr-12 text-base font-semibold outline-none transition-all placeholder:font-normal sm:text-lg ${
              appMode === 'devolucion'
                ? 'border-orange-500 bg-orange-50 text-orange-900 focus:border-orange-700 focus:ring-4 focus:ring-orange-100'
                : 'border-slate-300 bg-white text-slate-900 shadow-sm focus:border-blue-500 focus:ring-4 focus:ring-blue-100'
            }`}
            value={clientSearch}
            onFocus={() => {
              if (clientSearchBlurTimerRef.current) {
                window.clearTimeout(clientSearchBlurTimerRef.current);
                clientSearchBlurTimerRef.current = null;
              }
              setClientSearchFocused(true);
              window.requestAnimationFrame(() => {
                clientSearchSectionRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
              });
            }}
            onBlur={() => {
              clientSearchBlurTimerRef.current = window.setTimeout(() => {
                if (document.activeElement !== clientSearchInputRef.current) {
                  setClientSearchFocused(false);
                }
                clientSearchBlurTimerRef.current = null;
              }, 160);
            }}
            onChange={(e) => {
              const value = e.target.value;
    
    // Activar modo devolución con #return
    if (value.trim().toLowerCase() === "#return") {
      setAppMode('devolucion');
      setWalkinDevolucion(false);
      setClientSearch("");
      toast.return("🔄 Return mode ON — search customer or tap 'Walk-in Return'");
      return;
    }

    // Salir del modo devolución con #return escrito de nuevo o #exit
    if (appMode === 'devolucion' && (value.trim().toLowerCase() === "#exit")) {
      setAppMode('venta');
      setWalkinDevolucion(false);
      setClientSearch("");
      return;
    }

              setClientSearch(value);
              if (!value.trim()) {
                setDebouncedClientSearch("");
                setClients([]);
                setFocusedClientIdx(-1);
              }
            }}
          onKeyDown={(e) => {
            // ↓ Move focus down the list
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setFocusedClientIdx(prev => Math.min(prev + 1, clientsSafe.length - 1));
            // ↑ Move focus up the list (−1 = no focus / back to input)
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setFocusedClientIdx(prev => Math.max(prev - 1, -1));
            // Enter → select focused item, or first item if none focused
            } else if (e.key === "Enter" && clientsSafe.length > 0) {
              const idx = focusedClientIdx >= 0 ? focusedClientIdx : 0;
              const c = clientsSafe[idx];
              if (c) {
                handleClientSelect(c);
              }
            // Esc → clear search and reset focus
            } else if (e.key === "Escape") {
              setClientSearch("");
              setDebouncedClientSearch("");
              setClients([]);
              setFocusedClientIdx(-1);
            }
          }}
          />
          {clientLoading ? (
            <div className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-gray-500">
              Searching…
            </div>
          ) : clientSearch ? (
            <button
              type="button"
              onClick={() => {
                setClientSearch("");
                setDebouncedClientSearch("");
                setClients([]);
                setFocusedClientIdx(-1);
              }}
              aria-label="Clear customer search"
              className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-100 text-lg font-bold text-slate-500 hover:bg-slate-200 active:scale-95"
            >
              ×
            </button>
          ) : null}
        </div>

        {debouncedClientSearch.length > 0 && (
          <div className="hidden sm:flex items-center justify-between gap-2 text-xs bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
            <span className="font-semibold text-blue-700">Searching name, phone, email, address and business</span>
            <div className="flex items-center gap-2 text-blue-600 shrink-0">
              <kbd className="bg-white border border-blue-300 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold">↑↓</kbd>
              <span>Navigate</span>
              <kbd className="bg-white border border-blue-300 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold">↵</kbd>
              <span>Select</span>
              <kbd className="bg-white border border-blue-300 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold">Esc</kbd>
              <span>Clear</span>
            </div>
          </div>
        )}
      </section>

      {appMode === "venta" && !clientSearch.trim() && (
        <section
          data-testid="mobile-sales-quick-actions"
          aria-label="Quick sale actions"
          className="grid grid-cols-[minmax(0,1.45fr)_minmax(0,0.8fr)] gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(180px,0.7fr)] sm:gap-3"
        >
          <button
            type="button"
            onClick={startQuickSale}
            className="flex min-h-16 items-center gap-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-3 text-left text-white shadow-md transition-all hover:shadow-lg active:scale-[0.98] sm:min-h-20 sm:px-5"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-xl" aria-hidden="true">
              ⚡
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-black leading-tight">Walk-in Sale</span>
              <span className="mt-0.5 block text-[11px] font-medium text-blue-100">No customer account</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              refreshPendingSales({ silent: true });
              setModalPendingSales(true);
            }}
            className="flex min-h-16 flex-col justify-center rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-left shadow-sm transition-all hover:bg-amber-100 active:scale-[0.98] sm:min-h-20 sm:px-4"
          >
            <span className="text-[11px] font-bold uppercase tracking-wide text-amber-700">Pending</span>
            <span className="mt-0.5 text-sm font-black text-amber-950">
              {pendingStats.total} {pendingStats.total === 1 ? "sale" : "sales"}
            </span>
          </button>
          {recentClients[0] && (
            <button
              type="button"
              onClick={() => handleClientSelect(recentClients[0])}
              className="col-span-2 flex min-h-11 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left shadow-sm transition-all active:scale-[0.99]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-500" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">Recent customer</span>
                  <span className="block truncate text-sm font-bold text-slate-800">
                    {recentClients[0].nombre} {recentClients[0].apellido || ""}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-xs font-bold text-blue-600">Continue →</span>
            </button>
          )}
          <details
            data-testid="mobile-more-sales-tools"
            className="group col-span-2 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
          >
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm font-bold text-slate-700">
              <span>More sales tools</span>
              <span className="text-blue-600 transition-transform group-open:rotate-180" aria-hidden="true">⌄</span>
            </summary>
            <div className="border-t border-slate-100 bg-slate-50/80 p-3">
              {storeMode && (
                <div className="mb-3">
                  <div className="mb-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Store counter</div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <button
                      type="button"
                      onClick={() => {
                        startQuickSale();
                        window.setTimeout(() => productSearchRef.current?.focus(), 120);
                      }}
                      className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-left transition-all hover:bg-blue-100 active:scale-[0.98]"
                    >
                      <span className="block text-xs font-black text-blue-800">Scan products</span>
                      <span className="mt-0.5 block text-[10px] text-blue-600">USB scanner ready</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAppMode("devolucion");
                        setWalkinDevolucion(false);
                        setSelectedInvoice(null);
                        setReturnQuantities({});
                        setClientSearch("");
                      }}
                      className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2.5 text-left transition-all hover:bg-orange-100 active:scale-[0.98]"
                    >
                      <span className="block text-xs font-black text-orange-800">Process return</span>
                      <span className="mt-0.5 block text-[10px] text-orange-600">Find receipt or customer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => lastReceiptRef.current && printThermalReceipt(lastReceiptRef.current)}
                      disabled={!lastReceiptRef.current}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-left transition-all hover:bg-slate-100 active:scale-[0.98] disabled:opacity-50"
                    >
                      <span className="block text-xs font-black text-slate-800">Reprint receipt</span>
                      <span className="mt-0.5 block text-[10px] text-slate-500">Last completed sale</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCashDrawer()}
                      className="rounded-lg border border-amber-200 bg-white px-3 py-2.5 text-left transition-all hover:bg-amber-50 active:scale-[0.98]"
                    >
                      <span className="block text-xs font-black text-amber-800">Open drawer</span>
                      <span className="mt-0.5 block text-[10px] text-amber-600">Receipt printer</span>
                    </button>
                  </div>
                </div>
              )}
              <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <span>
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">Today</span>
                  <span className="block text-xs font-bold text-slate-700">
                    {todayStats.sales} {todayStats.sales === 1 ? "sale" : "sales"} · {todayStats.clients} {todayStats.clients === 1 ? "client" : "clients"}
                  </span>
                </span>
                <span className="text-sm font-black text-amber-700">{fmt(todayStats.total)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() => navigate("/clientes/nuevo", { replace: false })}
                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-left transition-all active:scale-[0.98]"
                >
                  <span className="block text-xs font-black text-emerald-800">+ New customer</span>
                  <span className="mt-0.5 block text-[10px] text-emerald-600">Create customer account</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/facturas")}
                  className="rounded-lg border border-purple-200 bg-purple-50 px-3 py-2.5 text-left transition-all active:scale-[0.98]"
                >
                  <span className="block text-xs font-black text-purple-800">Invoices</span>
                  <span className="mt-0.5 block text-[10px] text-purple-600">Sales history</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/clientes")}
                  className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-left transition-all active:scale-[0.98]"
                >
                  <span className="block text-xs font-black text-blue-800">Customers</span>
                  <span className="mt-0.5 block text-[10px] text-blue-600">Search and manage</span>
                </button>
                <button
                  type="button"
                  onClick={() => prepareOfflineData({ silent: false })}
                  disabled={offlineReady.loading || globalSyncing}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-left transition-all active:scale-[0.98] disabled:opacity-60"
                >
                  <span className="block text-xs font-black text-slate-800">Offline data</span>
                  <span className="mt-0.5 block text-[10px] text-slate-500">
                    {offlineReady.loading ? "Preparing…" : offlineCacheReady ? "Ready to sell" : "Prepare device"}
                  </span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setMigrationMode((value) => !value);
                      toast.info(`Migration mode ${!migrationMode ? "ON" : "OFF"}`);
                    }}
                    className={`col-span-2 rounded-lg border px-3 py-2.5 text-left transition-all active:scale-[0.99] sm:col-span-4 ${
                      migrationMode
                        ? "border-purple-600 bg-purple-600 text-white"
                        : "border-purple-200 bg-white text-purple-800"
                    }`}
                  >
                    <span className="block text-xs font-black">Opening balance adjustments</span>
                    <span className={`mt-0.5 block text-[10px] ${migrationMode ? "text-purple-100" : "text-purple-600"}`}>
                      {migrationMode ? "Adjustment mode is active" : "Admin tool · hidden during normal sales"}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </details>
        </section>
      )}

      <div
        ref={clientListRef}
        className={`overflow-auto overscroll-contain space-y-2 rounded-2xl border border-gray-200 bg-gray-50 p-2 sm:max-h-96 sm:p-3 lg:max-h-[480px] ${
          clientsSafe.length === 0 && debouncedClientSearch.length < 2
            ? "hidden"
            : ""
        } ${
          clientSearchFocused || clientSearch.trim()
            ? "max-h-[calc(100dvh-12rem)]"
            : "max-h-[48dvh]"
        }`}
      >
        {/* ── EMPTY STATE: no search typed yet ── */}
        {clientsSafe.length === 0 && debouncedClientSearch.length < 2 && (
          <div className="px-4 py-3 text-center sm:py-8">
            <p className="text-sm font-semibold text-gray-500">
              <span className="sm:hidden">Search above or start a walk-in sale.</span>
              <span className="hidden sm:inline">Start typing a name, phone or business.</span>
            </p>
            <p className="hidden sm:block text-xs text-gray-400 mt-2">
              Keyboard: arrows to move, Enter to select, Esc to clear.
            </p>
          </div>
        )}

        {/* ── NO RESULTS ── */}
        {clientsSafe.length === 0 && debouncedClientSearch.length >= 2 && !clientLoading && (
          <div className="text-center py-10">
            <p className="text-3xl mb-2">🔍</p>
            <p className="text-gray-500 font-medium text-sm">No clients found</p>
            <p className="text-gray-400 text-xs mt-1">Try a different name, phone or business</p>
            <button
              onClick={() => navigate("/clientes/nuevo", { replace: false })}
              className="mt-4 inline-flex items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
            >
              + Create client
            </button>
          </div>
        )}

        {/* ── CLIENT RESULTS with keyboard focus ── */}
        {clientsSafe.map((c, i) => {
          const balance = getClientBalance(c);
          const hasDebt = balance > 0;
          const isFocused = i === focusedClientIdx;
          const balanceClass = hasDebt
            ? "bg-red-100 text-red-700 border-red-200"
            : "bg-emerald-50 text-emerald-700 border-emerald-200";

          return (
            <div
              key={c.id}
              data-client-idx={i}
              className={`cursor-pointer rounded-xl border-2 bg-white p-3 shadow-sm transition-all duration-150 sm:p-4 ${
                isFocused
                  ? "border-blue-500 bg-blue-50 shadow-md ring-2 ring-blue-200"
                  : "border-transparent hover:border-blue-200 hover:bg-blue-50"
              }`}
              onClick={() => handleClientSelect(c)}
              onMouseEnter={() => setFocusedClientIdx(i)}
            >
              {/* Row 1 — Name + debt badge */}
              <div className="mb-2 flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-center">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {/* Focus indicator */}
                  {isFocused && (
                    <span className="text-blue-500 text-xs font-bold shrink-0">▶</span>
                  )}
                  <span className="font-bold text-gray-900 text-sm truncate">
                    {c.nombre} {c.apellido || ""}
                  </span>
                  {c.negocio && (
                    <span className="bg-blue-100 text-blue-700 text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 hidden sm:inline">
                      🏢 {c.negocio}
                    </span>
                  )}
                </div>
                <span className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-bold ${balanceClass}`}>
                  {hasDebt ? `⚠ Balance ${fmt(balance)}` : "✓ No balance"}
                </span>
              </div>

              {/* Row 2 — Contact chips */}
              <div className="grid grid-cols-1 gap-1.5 text-xs sm:flex sm:flex-wrap">
                <span className="flex w-full items-center gap-1 rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5 font-mono font-semibold text-green-800 sm:w-auto">
                  📞 {c.telefono || "—"}
                </span>
                {c.email && (
                  <span className="hidden w-full max-w-full items-center gap-1 truncate rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 font-mono text-blue-700 sm:flex sm:w-auto sm:max-w-[200px]">
                    📧 {c.email}
                  </span>
                )}
                {c.negocio && (
                  <span className="flex w-full items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-indigo-700 sm:hidden">
                    🏢 {c.negocio}
                  </span>
                )}
                {c.direccion && (
                  <span className="hidden w-full max-w-full items-center gap-1 truncate rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-700 sm:flex sm:w-auto sm:max-w-[260px]">
                    📍 {renderAddress(c.direccion)}
                  </span>
                )}
              </div>

              {/* Row 3 — Balance / credit line */}
              <div className="mt-1.5 hidden items-center justify-between border-t border-gray-100 pt-1.5 text-[10px] text-gray-500 sm:flex">
                <span className={hasDebt ? "text-red-600 font-semibold" : "text-emerald-600 font-semibold"}>
                  {hasDebt ? `Balance due: ${fmt(balance)}` : "No balance due"}
                </span>
                <span className="text-gray-400">#{getCreditNumber(c)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {clientsSafe.length === 0 && debouncedClientSearch.length < 2 && (
        <div className="hidden grid-cols-2 gap-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={startQuickSale}
            className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-3 text-left shadow-sm hover:bg-blue-100 active:scale-[0.99] transition-all"
          >
            <div className="text-xs font-bold text-blue-600 uppercase">Fast sale</div>
            <div className="text-sm font-black text-blue-900 mt-0.5">No client</div>
          </button>
          <button
            type="button"
            onClick={() => {
              refreshPendingSales({ silent: true });
              setModalPendingSales(true);
            }}
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-left shadow-sm hover:bg-amber-100 active:scale-[0.99] transition-all"
          >
            <div className="text-xs font-bold text-amber-600 uppercase">Pending</div>
            <div className="text-sm font-black text-amber-900 mt-0.5">{pendingStats.total} sales</div>
          </button>
          <button
            type="button"
            onClick={() => navigate("/clientes/nuevo", { replace: false })}
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-3 text-left shadow-sm hover:bg-emerald-100 active:scale-[0.99] transition-all"
          >
            <div className="text-xs font-bold text-emerald-600 uppercase">New</div>
            <div className="text-sm font-black text-emerald-900 mt-0.5">Client</div>
          </button>
          <button
            type="button"
            onClick={() => prepareOfflineData({ silent: false })}
            disabled={offlineReady.loading || globalSyncing}
            className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-left shadow-sm hover:bg-slate-50 active:scale-[0.99] transition-all disabled:opacity-60"
          >
            <div className="text-xs font-bold text-slate-500 uppercase">Offline</div>
            <div className="text-sm font-black text-slate-900 mt-0.5">
              {offlineReady.loading ? "Preparing" : offlineCacheReady ? "Ready" : "Prepare"}
            </div>
          </button>
        </div>
      )}

      <div className="h-2" />
    </div>
  );
}

/* ======================== Paso 2: Productos ======================== */
function renderStepProducts() {
  const searchActive = productSearch.trim().length > 0;
  const cartUnits = cartSafe.reduce((sum, item) => sum + Number(item.cantidad || 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">🛒 Add Products</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {selectedClient?.id ? `Selling to ${selectedClient.nombre}` : "Quick sale without customer account"}
            </p>
          </div>
          <div className="shrink-0 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-right">
            <div className="text-[10px] uppercase font-bold text-blue-600">Cart</div>
            <div className="text-sm font-black text-blue-900">{cartUnits} units · {fmt(saleTotal)}</div>
          </div>
        </div>
        {/* Keyboard hints — desktop only */}
        <div className="hidden lg:flex items-center gap-3 text-xs text-gray-400">
          <span className="flex items-center gap-1"><kbd className="bg-gray-100 border border-gray-300 rounded px-1.5 py-0.5 font-mono text-gray-600 text-[10px]">Ctrl+Shift+B</kbd> Search product</span>
          <span className="flex items-center gap-1"><kbd className="bg-gray-100 border border-gray-300 rounded px-1.5 py-0.5 font-mono text-gray-600 text-[10px]">Ctrl+Shift+C</kbd> Back to client</span>
          <span className="flex items-center gap-1"><kbd className="bg-gray-100 border border-gray-300 rounded px-1.5 py-0.5 font-mono text-gray-600 text-[10px]">↑↓ Enter</kbd> Navigate & add</span>
          <span className="flex items-center gap-1"><kbd className="bg-gray-100 border border-gray-300 rounded px-1.5 py-0.5 font-mono text-gray-600 text-[10px]">Esc</kbd> Back</span>
        </div>
      </div>

      {/* ── VISIT NOTEBOOK REQUESTS — shown immediately, whichever way the client was reached ── */}
      {notebookRequestSummary.length > 0 && (
        <div className="rounded-xl border-2 border-violet-300 bg-violet-50 p-3 shadow-sm">
          <div className="text-xs font-black uppercase tracking-wide text-violet-700">📓 Requested during the visit</div>
          <div className="mt-2 space-y-1">
            {notebookRequestSummary.map((item, index) => (
              <div key={`${item.product_text}-${index}`} className="text-sm font-bold text-slate-700">
                {Number(item.quantity)} × {item.product_text}
                {item.item_notes && <span className="font-normal text-amber-700"> · {item.item_notes}</span>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-violet-600">Reference only — add the products below, then mark them sold in the Visit Notebook.</p>
        </div>
      )}

      {/* ── CART (top) ───────────────────────────────── */}
      {cartSafe.length > 0 && (
        <div className="rounded-xl shadow-lg ring-2 ring-emerald-300 bg-white border border-emerald-200 overflow-hidden">
          <div className="bg-gradient-to-r from-emerald-600 to-green-600 px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-white font-bold text-sm">🛒 Cart</span>
              <span className="bg-white/30 text-white text-xs px-2 py-0.5 rounded-full font-semibold">
                {cartSafe.length} {cartSafe.length === 1 ? "item" : "items"}
              </span>
            </div>
            <div className="text-white font-bold text-xl">{fmt(saleTotal)}</div>
          </div>
          <div className="divide-y divide-emerald-100">
            {cartSafe.map((p) => {
              const unitSafe =
                p.precio_unitario > 0
                  ? p.precio_unitario
                  : unitPriceFromProduct(
                      p._pricing || { base: 0, pct: 0, bulkMin: null, bulkPrice: null },
                      p.cantidad
                    );
              const isBulk =
                p._pricing?.bulkMin && p._pricing?.bulkPrice && p.cantidad >= p._pricing.bulkMin && !p._manualDescuento;
              const basePrice = Number(p._pricing?.base || unitSafe);
              const hasDiscount = p._manualDescuento > 0;
              const isDiscountOpen = discountTarget === p.producto_id;
              const stockAvailable = Number(p.stock_available ?? p.cantidad_disponible ?? p.stock);
              const hasStockLimit = Number.isFinite(stockAvailable) && stockAvailable > 0;
              const isAtStockLimit = hasStockLimit && Number(p.cantidad || 0) >= stockAvailable;
              return (
                <div key={p.producto_id} className={`flex items-center gap-3 px-4 ${storeMode ? "py-4" : "py-3"}`}>
                  <div className="flex-1 min-w-0">
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <div className="min-w-0 truncate text-sm font-semibold text-gray-900">{p.nombre}</div>
                      {p.marca && (
                        <span className="max-w-[35%] shrink-0 truncate text-[10px] font-bold uppercase tracking-wide text-gray-400">
                          {p.marca}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-gray-500 flex items-center gap-1 flex-wrap">
                      {hasDiscount ? (
                        <>
                          <span className="line-through text-gray-400">{fmt(basePrice)}</span>
                          <span className="text-emerald-600 font-semibold">{fmt(unitSafe)} ea.</span>
                          <span className="bg-emerald-100 text-emerald-700 font-bold px-1 rounded">
                            {p._manualDescuento}% off
                          </span>
                          <button
                            className="text-gray-400 hover:text-red-500 transition-colors ml-0.5"
                            title="Remove discount"
                            onClick={() => handleSetDescuento(p.producto_id, 0)}
                          >✕</button>
                        </>
                      ) : (
                        <>
                          <span>{fmt(unitSafe)} ea.</span>
                          {isBulk && <span className="text-emerald-600 font-semibold">• bulk</span>}
                          {hasStockLimit && <span className="text-amber-600 font-semibold">• {stockAvailable} available</span>}
                          <button
                            className="text-gray-300 hover:text-blue-500 transition-colors text-[10px] border border-gray-200 hover:border-blue-400 rounded px-1 py-0.5 leading-none"
                            title="Apply discount"
                            onClick={() => { setDiscountTarget(p.producto_id); setDiscountInputVal(""); }}
                          >% off</button>
                        </>
                      )}
                    </div>
                    {isDiscountOpen && (
                      <div className="flex items-center gap-1 mt-1.5">
                        <input
                          type="number"
                          min="0"
                          max={maxDescuentoPct === Infinity ? 100 : maxDescuentoPct}
                          step="1"
                          autoFocus
                          value={discountInputVal}
                          onChange={(e) => setDiscountInputVal(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSetDescuento(p.producto_id, discountInputVal);
                            if (e.key === "Escape") { setDiscountTarget(null); setDiscountInputVal(""); }
                          }}
                          placeholder="0"
                          className="w-14 border border-blue-400 rounded-lg px-2 py-1 text-xs text-center focus:outline-none focus:ring-2 focus:ring-blue-300"
                        />
                        <span className="text-xs text-gray-500">
                          %{maxDescuentoPct < Infinity ? ` (max ${maxDescuentoPct}%)` : ""}
                        </span>
                        <button
                          className="bg-blue-500 text-white text-xs rounded-lg px-2 py-1 hover:bg-blue-600 active:scale-95 transition-all"
                          onClick={() => handleSetDescuento(p.producto_id, discountInputVal)}
                        >✓</button>
                        <button
                          className="text-gray-400 hover:text-gray-600 text-xs px-1"
                          onClick={() => { setDiscountTarget(null); setDiscountInputVal(""); }}
                        >✕</button>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      className={`bg-red-500 text-white rounded-xl font-bold hover:bg-red-600 active:scale-95 transition-all shadow ${storeMode ? "w-12 h-12 text-2xl" : "w-9 h-9 text-lg"}`}
                      onClick={() => handleEditQuantity(p.producto_id, Math.max(1, p.cantidad - 1))}
                    >−</button>
                    <span className={`${storeMode ? "w-10 text-xl" : "w-8 text-lg"} text-center font-bold tabular-nums`}>{p.cantidad}</span>
                    <button
                      className={`${storeMode ? "w-12 h-12 text-2xl" : "w-9 h-9 text-lg"} rounded-xl font-bold active:scale-95 transition-all shadow ${
                        isAtStockLimit
                          ? "bg-amber-500 text-white hover:bg-amber-600"
                          : "bg-emerald-500 text-white hover:bg-emerald-600"
                      }`}
                      title={isAtStockLimit ? `Only ${stockAvailable} available` : "Increase quantity"}
                      onClick={() => handleEditQuantity(p.producto_id, p.cantidad + 1)}
                    >+</button>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="font-bold text-emerald-700 text-sm">{fmt(p.cantidad * unitSafe)}</div>
                    <button
                      className="text-xs text-red-500 hover:text-red-700 transition-colors"
                      onClick={() => handleRemoveProduct(p.producto_id)}
                    >🗑 Remove</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── STOCK WARNING (pendiente retomado con stock insuficiente) ── */}
      {pendingStockIssues.length > 0 && (
        <div className="bg-orange-50 border border-orange-300 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-orange-600 text-lg">⚠️</span>
            <span className="font-bold text-orange-800 text-sm">
              Not enough stock for {pendingStockIssues.length} product{pendingStockIssues.length > 1 ? "s" : ""} in this pending sale
            </span>
          </div>
          <ul className="space-y-1">
            {pendingStockIssues.map(issue => (
              <li key={issue.producto_id} className="flex items-center justify-between text-sm">
                <span className="text-orange-900 font-medium truncate flex-1 mr-2">{issue.nombre}</span>
                <span className={`text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                  issue.available === 0
                    ? "bg-red-100 text-red-700"
                    : "bg-orange-100 text-orange-700"
                }`}>
                  {issue.available === 0
                    ? "Out of stock"
                    : `Requested ${issue.requested} · Available ${issue.available}`}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex gap-2 pt-1">
            <button
              className="flex-1 bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold py-2 rounded-xl active:scale-95 transition-all"
              onClick={autoAdjustCart}
            >
              Auto-adjust quantities
            </button>
            <button
              className="px-4 py-2 text-sm text-orange-700 hover:text-orange-900 font-medium transition-colors"
              onClick={() => setPendingStockIssues([])}
            >
              Ignore
            </button>
          </div>
        </div>
      )}

      {/* ── SEARCH BAR ───────────────────────────────── */}
      <div className={`flex gap-2 ${storeMode ? "rounded-2xl border-2 border-blue-200 bg-blue-50 p-2" : ""}`}>
        <input
          id="product-search-input"
          ref={productSearchRef}
          type="text"
          placeholder="🔍 Search by name, code or brand…   ↓ navigate · ↵ add first · Esc clear"
          className={`flex-1 border-2 border-gray-300 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all ${storeMode ? "p-4 text-base font-semibold bg-white" : "p-3 text-sm"}`}
          value={productSearch}
          onChange={(e) => setProductSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (products.length > 0) setFocusedProductIdx(0);
            } else if (e.key === "Enter") {
              e.preventDefault();
              // Barcode scanners type the code then fire Enter almost instantly —
              // often faster than the debounced search above can refresh `products`.
              // Look up an exact code match directly in the already-loaded inventory
              // instead of trusting the (possibly stale) `products` list, otherwise
              // Enter can add whatever was showing before the scan (e.g. a top-seller
              // like "Agua") instead of the scanned item.
              const typed = productSearch.trim();
              if (typed && isCodeLikeSearch(typed)) {
                const source = allProducts.length > 0 ? allProducts : topProducts;
                const candidates = filterProductRowsLocal(source, typed, { inStockOnly: true, limit: 10 });
                const exact = exactCodeMatches(candidates, typed);
                if (exact.length === 1) {
                  handleAddProduct(exact[0]);
                  return;
                }
                if (exact.length > 1) {
                  openCodePicker(exact);
                  return;
                }
              }
              const idx = focusedProductIdx >= 0 ? focusedProductIdx : 0;
              if (products[idx]) handleAddProduct(products[idx]);
            } else if (e.key === "Escape") {
              setProductSearch("");
              setFocusedProductIdx(-1);
            }
          }}
        />
        {!storeMode && (
          <button
            onClick={() => setShowScanner(true)}
            className="flex items-center gap-2 whitespace-nowrap rounded-xl bg-blue-600 px-4 py-3 font-bold text-white shadow-md transition-all duration-200 hover:bg-blue-700 hover:shadow-lg active:scale-95"
          >
            📷 <span className="hidden sm:inline">Scan</span>
          </button>
        )}
      </div>
      {storeMode && (
        <div className="-mt-2 flex flex-wrap items-center justify-between gap-2 px-2 text-xs">
          <span className="flex items-center gap-2 font-semibold text-blue-700">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            USB scanner ready — scan a code and press Enter
          </span>
          <button
            type="button"
            onClick={() => setShowScanner(true)}
            className="rounded-lg px-2.5 py-1.5 font-semibold text-slate-500 transition-colors hover:bg-slate-100 hover:text-blue-700"
          >
            📷 Use camera instead
          </button>
        </div>
      )}

      {/* ── NOT FOUND ALERT ──────────────────────────── */}
      {noProductFound && (
        <div className="bg-gradient-to-r from-yellow-50 to-amber-50 border-l-4 border-yellow-500 p-4 rounded-lg flex items-start justify-between gap-3">
          <span className="text-yellow-800 text-sm">
            ❌ "<b>{noProductFound}</b>" does not exist in the system
          </span>
          <button
            className="bg-gradient-to-r from-yellow-500 to-amber-500 text-white rounded-lg px-3 py-1.5 text-sm font-semibold shadow-md hover:shadow-lg transition-all whitespace-nowrap"
            onClick={() => navigate(`/productos/nuevo?codigo=${encodeURIComponent(noProductFound)}`)}
          >✨ Create</button>
        </div>
      )}

      {/* ── EXISTS BUT NOT IN VAN ────────────────────── */}
      {productExistsNotInVan && (
        <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border-l-4 border-blue-400 p-4 rounded-lg flex items-start justify-between gap-3">
          <span className="text-blue-800 text-sm">
            📦 "<b>{productExistsNotInVan}</b>" exists in the system but has no stock in this van
          </span>
        </div>
      )}

      {/* ── PRODUCT RESULTS ──────────────────────────── */}
      <div
        ref={productListRef}
        className="max-h-[360px] lg:max-h-[500px] overflow-auto space-y-2 bg-gray-50 rounded-xl p-2 border border-gray-200"
      >
        {productError && !searchActive && (
          <div className="text-red-700 bg-red-50 border border-red-200 rounded-lg p-3 text-sm">🚫 {productError}</div>
        )}

        {products.length === 0 && !noProductFound && (
          <div className="text-gray-400 text-center py-12">
            {searchActive ? (
              searchingInDB ? (
                <><div className="text-2xl mb-2">⏳</div><div className="text-sm">Searching inventory…</div></>
              ) : (
                <><div className="text-2xl mb-2">🔍</div><div className="text-sm">No results found</div></>
              )
            ) : (
              <>
                <div className="text-3xl mb-2">📦</div>
                <div className="text-sm">Search for a product or scan a barcode</div>
                <div className="text-xs mt-2 text-gray-300 hidden sm:block">↓ navigate list · ↵ Enter adds first result · Esc clears</div>
              </>
            )}
          </div>
        )}

        {(products || []).map((p, i) => {
          const inCart    = cartSafe.find((x) => x.producto_id === p.producto_id);
          const isFocused = i === focusedProductIdx;
          const name      = p.productos?.nombre ?? p.nombre ?? "—";
          const code      = p.productos?.codigo ?? p.codigo ?? null;
          const brand     = p.productos?.marca ?? p.marca ?? null;
          const price     = Number(p.productos?.precio ?? p.precio ?? 0);
          const stock     = Number(p.cantidad ?? p.stock ?? 0);
          const size      =
            p.productos?.tamano ?? p.tamano ??
            p.productos?.talla  ?? p.talla  ??
            p.productos?.presentacion ?? p.presentacion ?? null;

          const stockColor =
            stock === 0  ? "bg-red-100 text-red-700"
            : stock <= 3 ? "bg-amber-100 text-amber-700"
            : "bg-emerald-100 text-emerald-700";
          const stockDot = stock === 0 ? "🔴" : stock <= 3 ? "🟡" : "🟢";

          return (
            <div
              key={p.producto_id ?? p.id}
              data-product-idx={i}
              onMouseEnter={() => setFocusedProductIdx(i)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setFocusedProductIdx(prev => Math.min(prev + 1, products.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); if (i === 0) { productSearchRef.current?.focus(); setFocusedProductIdx(-1); } else setFocusedProductIdx(prev => Math.max(prev - 1, 0)); }
                else if (e.key === "Enter") { e.preventDefault(); handleAddProduct(p); }
              }}
              tabIndex={isFocused ? 0 : -1}
              className={`bg-white rounded-xl border-2 transition-all duration-150 shadow-sm overflow-hidden outline-none ${
                isFocused
                  ? "border-blue-500 ring-2 ring-blue-200"
                  : inCart
                  ? "border-emerald-300"
                  : "border-gray-200 hover:border-blue-200"
              }`}
            >
              <div className="flex items-start gap-3 p-3">
                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div
                    className={`font-semibold text-sm truncate mb-1.5 ${inCart ? "text-emerald-800" : "text-gray-900"}`}
                    title={name}
                  >
                    {inCart && <span className="text-emerald-500 mr-1">✓</span>}
                    {name}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {code && (
                      <span className="bg-gray-100 text-gray-600 text-xs px-2 py-0.5 rounded-full border border-gray-200 font-mono">#{code}</span>
                    )}
                    {brand && (
                      <span className="bg-blue-50 text-blue-700 text-xs px-2 py-0.5 rounded-full border border-blue-200">{brand}</span>
                    )}
                    {size && (
                      <span className="bg-purple-50 text-purple-700 text-xs px-2 py-0.5 rounded-full border border-purple-200">{size}</span>
                    )}
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${stockColor}`}>
                      {stockDot} {stock} in stock
                    </span>
                  </div>
                </div>
                {/* Price + action */}
                <div className="flex flex-col items-end gap-2 flex-shrink-0">
                  <div className="font-bold text-blue-700 text-base">{fmt(price)}</div>
                  {!inCart ? (
                    <button
                      disabled={stock === 0}
                      onClick={() => handleAddProduct(p)}
                      className={`${storeMode ? "px-6 py-3 min-h-12 text-base" : "px-4 py-2 text-sm"} rounded-xl font-bold shadow-sm transition-all active:scale-95 ${
                        stock === 0
                          ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                          : "bg-blue-600 text-white hover:bg-blue-700 shadow-md"
                      }`}
                    >
                      {stock === 0 ? "Out of stock" : "+ Add"}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        className={`bg-red-500 text-white rounded-xl font-bold hover:bg-red-600 active:scale-95 transition-all shadow ${storeMode ? "w-12 h-12 text-2xl" : "w-9 h-9 text-lg"}`}
                        onClick={() => handleEditQuantity(p.producto_id, Math.max(1, inCart.cantidad - 1))}
                      >−</button>
                      <input
                        type="number"
                        min={1}
                        max={stock}
                        value={inCart.cantidad}
                        onChange={(e) =>
                          handleEditQuantity(p.producto_id, Number(e.target.value))
                        }
                        className={`${storeMode ? "w-16 h-12 text-lg" : "w-12 h-9 text-sm"} border-2 border-gray-200 rounded-lg text-center font-bold focus:border-blue-500 outline-none`}
                      />
                      <button
                        className={`bg-emerald-500 text-white rounded-xl font-bold hover:bg-emerald-600 active:scale-95 transition-all shadow ${storeMode ? "w-12 h-12 text-2xl" : "w-9 h-9 text-lg"}`}
                        onClick={() => handleEditQuantity(p.producto_id, Math.min(stock, inCart.cantidad + 1))}
                      >+</button>
                    </div>
                  )}
                </div>
              </div>
              {/* In-cart footer row */}
              {inCart && (
                <div className="bg-emerald-50 border-t border-emerald-100 px-3 py-1.5 flex items-center justify-between">
                  <span className="text-xs text-emerald-700">
                    In cart: {inCart.cantidad} × {fmt(price)} = <b>{fmt(inCart.cantidad * price)}</b>
                  </span>
                  <button
                    className="text-xs text-red-500 hover:text-red-700 transition-colors"
                    onClick={() => handleRemoveProduct(p.producto_id)}
                  >🗑 Remove</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* ── NOTES ────────────────────────────────────── */}
      <div>
        <textarea
          className="w-full border-2 border-gray-300 rounded-xl p-4 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all resize-none text-sm"
          placeholder="📝 Optional note that should remain on the invoice..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
        />
      </div>

      {/* Credit quick-bar: shows only when cart has items and client has a balance — concise, no duplication */}
      {selectedClient?.id && (balanceBefore > 0 || amountToCredit > 0 || storeCreditApplied > 0) && cartSafe.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {balanceBefore > 0 && (
            <span className="bg-red-50 border border-red-200 text-red-700 font-semibold px-3 py-1.5 rounded-lg">
              ⚠ Balance: {fmt(balanceBefore)}
            </span>
          )}
          {amountToCredit > 0 && (
            <span className="bg-amber-50 border border-amber-200 text-amber-700 font-semibold px-3 py-1.5 rounded-lg">
              → A/R: {fmt(amountToCredit)}
            </span>
          )}
          {storeCreditApplied > 0 && (
            <span className="bg-green-50 border border-green-300 text-green-800 font-semibold px-3 py-1.5 rounded-lg">
              🎁 Store credit applied: -{fmt(storeCreditApplied)}
            </span>
          )}
          <span className={`border font-semibold px-3 py-1.5 rounded-lg ${creditAvailableAfter >= 0 ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "bg-red-50 border-red-200 text-red-700"}`}>
            Available after: {fmt(creditAvailableAfter)}
          </span>
        </div>
      )}

      {/* ── NAVIGATION ───────────────────────────────── */}
      {!storeMode && (
        <div className="flex flex-col gap-3 pt-4 sm:flex-row">
          <button
            className="order-2 rounded-xl bg-gray-500 px-6 py-3 font-semibold text-white shadow-md transition-colors hover:bg-gray-600 sm:order-1"
            onClick={() => setStep(1)}
          >← Back</button>
          <button
            className="order-1 flex-1 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 px-8 py-3 font-semibold text-white shadow-md transition-all duration-200 hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50 sm:order-2 sm:flex-none"
            disabled={cartSafe.length === 0}
            onClick={() => setStep(3)}
          >Next → Payment</button>
        </div>
      )}

      {storeMode && (
        <>
          <div className="h-20 lg:h-16" aria-hidden="true" />
          <div
            data-testid="store-product-actions"
            className="fixed bottom-[86px] left-3 right-16 z-40 flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-2xl backdrop-blur sm:left-auto sm:w-[500px] lg:hidden"
          >
            <button
              type="button"
              onClick={() => setStep(1)}
              aria-label="Back to customer"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-200 text-xl font-black text-slate-700 hover:bg-slate-300 active:scale-95"
            >
              ←
            </button>
            <div className="min-w-0 flex-1 px-1">
              <div className="truncate text-[10px] font-bold uppercase tracking-wide text-slate-500">Cart</div>
              <div className="truncate text-sm font-black text-slate-900">{cartUnits} units · {fmt(saleTotal)}</div>
            </div>
            <button
              type="button"
              disabled={cartSafe.length === 0}
              onClick={() => setStep(3)}
              className="min-h-12 shrink-0 rounded-xl bg-blue-600 px-4 py-3 text-sm font-black text-white shadow-lg transition-all hover:bg-blue-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              Next → Payment
            </button>
          </div>
        </>
      )}

      {/* ── SCANNER MODAL ────────────────────────────── */}
      {showScanner && (
        <Suspense fallback={null}>
          <BarcodeScanner
            onScan={handleBarcodeScanned}
            onClose={() => setShowScanner(false)}
            isActive={showScanner}
          />
        </Suspense>
      )}

      {/* ── DUPLICATE BARCODE PICKER ─────────────────── */}
      {codePickerMatches && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="border-b bg-amber-50 p-4">
              <div className="font-bold text-amber-900">⚠️ Same code, {codePickerMatches.length} products</div>
              <div className="text-sm text-amber-700 mt-0.5">
                This barcode is shared by more than one product. Tap the one you're selling.
              </div>
            </div>
            <div className="max-h-[60vh] overflow-y-auto divide-y">
              {codePickerMatches.map((p) => {
                const name = p.productos?.nombre ?? p.nombre ?? "—";
                const brand = p.productos?.marca ?? p.marca ?? null;
                const price = Number(p.productos?.precio ?? p.precio ?? 0);
                const stock = Number(p.cantidad ?? p.stock ?? 0);
                const img = codePickerImages[p.producto_id];
                return (
                  <button
                    key={p.producto_id}
                    type="button"
                    onClick={() => handlePickCodeMatch(p)}
                    disabled={stock === 0}
                    className={`flex w-full items-center gap-3 p-3 text-left transition-colors ${
                      stock === 0 ? "opacity-50 cursor-not-allowed" : "hover:bg-blue-50 active:bg-blue-100"
                    }`}
                  >
                    <div className="h-14 w-14 flex-shrink-0 rounded-lg border bg-gray-50 flex items-center justify-center overflow-hidden">
                      {img ? (
                        <img src={img} alt={name} className="h-full w-full object-contain" loading="lazy" />
                      ) : (
                        <span className="text-xl">📦</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm truncate">{name}</div>
                      {brand && <div className="text-xs text-gray-500">{brand}</div>}
                      <div className="text-xs text-gray-500">{stock === 0 ? "Out of stock" : `${stock} in stock`}</div>
                    </div>
                    <div className="font-bold text-blue-700 flex-shrink-0">{fmt(price)}</div>
                  </button>
                );
              })}
            </div>
            <div className="border-t p-3">
              <button
                type="button"
                onClick={() => { setCodePickerMatches(null); setCodePickerImages({}); }}
                className="w-full rounded-lg border px-3 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
/* ======================== Step 3: Payment ======================== */
function renderStepPayment() {
  const isSaleToAR = payments.length === 1 && !!payments[0]?.toAR;
  const pendingAgreementInstallments = (acuerdosCuotasReales || []).filter(
    (cuota) =>
      cuota.acuerdo_estado !== "roto" &&
      Math.max(0, Number(cuota.monto || 0) - Number(cuota.monto_pagado || 0)) > 0.005
  );
  const selectedAgreementCapacity = pendingAgreementInstallments
    .filter((cuota) => selectedAgreementInstallmentIds.includes(cuota.id))
    .reduce(
      (sum, cuota) => sum + Math.max(0, Number(cuota.monto || 0) - Number(cuota.monto_pagado || 0)),
      0
    );
  const selectedAgreementCoverageShort =
    agreementAllocationMode === "selected" &&
    paidToOldDebt > 0.005 &&
    selectedAgreementCapacity + 0.005 < paidToOldDebt;
  const configuredAgreementIsCurrent =
    pendingAgreementData &&
    !pendingAgreementData.waiting &&
    Math.abs(Number(pendingAgreementData.montoCredito || 0) - Number(amountToCredit || 0)) <= 0.01;

  const configureNewPaymentAgreement = async () => {
    if (!selectedClient?.id || saleTotalWithTax <= 100 || amountToCredit <= 0.01) return;
    const previousAgreements = await getAcuerdosActivos(selectedClient.id);
    const debtInAgreements = Number(
      previousAgreements
        .reduce((sum, agreement) => sum + Number(agreement.monto_pendiente || 0), 0)
        .toFixed(2)
    );
    const previousDebt = Number(
      Math.max(debtInAgreements, balanceAfter - amountToCredit, 0).toFixed(2)
    );
    setPendingAgreementData({
      montoCredito: Number(amountToCredit.toFixed(2)),
      saldoActual: Number(creditProfile?.saldo || balanceBefore || 0),
      clientName: `${selectedClient?.nombre || ""} ${selectedClient?.apellido || ""}`.trim(),
      deudaPrevia: previousDebt,
      acuerdosPrevios: previousAgreements,
      waiting: true,
      previousConfigured: configuredAgreementIsCurrent ? pendingAgreementData : null,
    });
  };

  const sendSaleToAR = () => {
    setPayments([{ forma: "efectivo", monto: 0, toAR: true }]);
    setPaymentAutoFilled(false);
    setPaymentError("");
  };

  const collectPaymentInstead = () => {
    setPayments([{
      forma: payments[0]?.forma || "efectivo",
      monto: Number(totalAPagar.toFixed(2)),
    }]);
    setPaymentAutoFilled(true);
    setPaymentError("");
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setStep(2)}
            className="w-9 h-9 rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 transition-colors flex items-center justify-center shrink-0"
            aria-label="Back to products"
          >
            ←
          </button>
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-gray-900">Payment</h2>
            <p className="text-xs text-gray-500 truncate">Complete the sale in one simple step</p>
          </div>
        </div>
        {taxRate > 0 && (
          <button
            onClick={() => setTaxEnabled(v => !v)}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-all shrink-0 ${
              taxEnabled
                ? "bg-emerald-50 border-emerald-300 text-emerald-700"
                : "bg-white border-gray-200 text-gray-500 hover:border-gray-300"
            }`}
          >
            {taxEnabled ? `${taxName} ${taxRate}% ✓` : `+ ${taxName}`}
          </button>
        )}
      </div>

      {/* One clear total, like a checkout/POS screen. */}
      <section className="bg-gradient-to-r from-blue-600 to-indigo-600 rounded-2xl px-5 py-4 text-white shadow-md shadow-blue-200/60" aria-label="Sale total">
        <div className="flex items-start justify-between gap-5">
          <div className="min-w-0 pt-1">
            <div className="text-blue-100 text-[11px] uppercase tracking-wider font-semibold">Customer</div>
            <div className="font-semibold truncate mt-0.5">{selectedClient?.nombre || "Walk-in / Quick Sale"}</div>
            {selectedClient?.id && (
              <div className="text-blue-100 text-xs font-mono mt-0.5">#{getCreditNumber(selectedClient)}</div>
            )}
          </div>
          <div className="text-right shrink-0">
            <div className="text-blue-100 text-[11px] uppercase tracking-wider font-semibold">
              {isSaleToAR ? "Balance after sale" : "Total to collect"}
            </div>
            <div className="text-3xl lg:text-4xl font-black tracking-tight mt-0.5">
              {fmt(isSaleToAR ? balanceAfter : totalAPagar)}
            </div>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-white/20 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-blue-100">
          <span>Sale <b className="text-white">{fmt(saleTotalWithTax)}</b></span>
          {balanceBefore > 0 && <span>Previous balance <b className="text-white">{fmt(balanceBefore)}</b></span>}
          {storeCreditApplied > 0 && <span className="text-emerald-300">Credit applied <b>-{fmt(storeCreditApplied)}</b></span>}
          {taxEnabled && taxAmount > 0 && <span>{taxName} <b className="text-white">{fmt(taxAmount)}</b>{taxIncluded ? " included" : ""}</span>}
        </div>
      </section>

      {/* Primary task: choose method and enter amount. */}
      <section className="bg-white rounded-2xl border border-blue-100 shadow-sm overflow-hidden" aria-label="Collect payment">
        <div className="px-5 py-4 bg-gradient-to-r from-blue-50 to-white flex items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-blue-950">{isSaleToAR ? "Sale on customer account" : "Collect payment"}</h3>
            <p className="text-xs text-gray-500 mt-0.5">Choose a method and confirm the amount</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {payments.length > 1 && (
              <span className="text-xs font-semibold text-blue-700 bg-blue-100 px-2.5 py-1 rounded-full">
                {payments.length} methods
              </span>
            )}
            {hasClientAccount && !isSaleToAR && totalAPagar > 0 && (
              <button
                onClick={sendSaleToAR}
                className="px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100 transition-colors"
              >
                Send sale to A/R
              </button>
            )}
          </div>
        </div>

        <div className="px-5 pb-4 space-y-3">
          {payments.map((p, i) => (
            <div className={`${i > 0 ? "pt-3 border-t border-gray-100" : ""}`} key={i}>
              {/* The payment method rarely changes from the default and only
                  needs to show an icon + short label, so it gets a smaller,
                  fixed column on wider screens (mouse/tablet) — the amount
                  field is what the cashier actually looks at and types into
                  on every sale, so it gets the larger, flexible share
                  instead of being squeezed next to an oversized dropdown. */}
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(110px,140px)_minmax(0,1fr)_auto] gap-2 items-center">
                {p?.toAR ? (
                  <div className="sm:col-span-3 border border-amber-200 bg-amber-50 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-amber-900">Full unpaid sale goes to A/R</div>
                      <div className="text-xs text-amber-700 mt-0.5">No payment is collected now. Credit rules still apply.</div>
                    </div>
                    <div className="flex items-center gap-3 sm:justify-end">
                      <div className="text-right">
                        <div className="text-[10px] uppercase tracking-wide text-amber-700 font-semibold">Added to A/R</div>
                        <div className="text-xl font-black text-amber-900">{fmt(amountToCredit)}</div>
                      </div>
                      <button
                        onClick={collectPaymentInstead}
                        className="h-10 px-3 rounded-lg border border-blue-200 bg-white text-sm font-semibold text-blue-700 hover:bg-blue-50"
                      >
                        Collect instead
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <select
                      aria-label={`Payment method ${i + 1}`}
                      value={p.forma}
                      onChange={(e) => handleChangePayment(i, "forma", e.target.value)}
                      disabled={Boolean(p.terminalSessionId && ["succeeded", "reconciliation_pending", "reconciled"].includes(p.terminalStatus))}
                      className="w-full border border-gray-300 bg-white rounded-xl px-3 py-3 font-medium text-gray-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all disabled:bg-emerald-50 disabled:border-emerald-300 disabled:text-emerald-800"
                    >
                      {availablePaymentMethods.map((fp) => (
                        <option key={fp.key} value={fp.key}>{fp.label}</option>
                      ))}
                    </select>

                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-lg">$</span>
                      <input
                        aria-label={`Payment amount ${i + 1}`}
                        inputMode="decimal"
                        type="text"
                        disabled={Boolean(p.terminalSessionId && ["succeeded", "reconciliation_pending", "reconciled"].includes(p.terminalStatus))}
                        value={p.monto === 0 ? "" : p.monto}
                        onChange={(e) => handleChangePayment(i, "monto", e.target.value.trim() || 0)}
                        onFocus={(e) => { if (p.monto === 0) e.target.value = ""; }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !saleSaveDisabled) {
                            e.preventDefault();
                            saveSale();
                          }
                        }}
                        onBlur={(e) => {
                          const val = e.target.value.trim();
                          if (!val || val === "." || val === "0") handleChangePayment(i, "monto", 0);
                          else {
                            const num = parseFloat(val);
                            handleChangePayment(i, "monto", !isNaN(num) && num > 0 ? Number(num.toFixed(2)) : 0);
                          }
                        }}
                        className="w-full border border-gray-300 rounded-xl pl-7 pr-3 py-3.5 text-right text-2xl font-black text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none disabled:bg-emerald-50 disabled:border-emerald-300 disabled:text-emerald-800 disabled:cursor-not-allowed"
                        placeholder="0.00"
                      />
                    </div>

                    {payments.length > 1 ? (
                      <button
                        onClick={() => handleRemovePayment(i)}
                        disabled={Boolean(p.terminalSessionId && ["succeeded", "reconciliation_pending", "reconciled"].includes(p.terminalStatus))}
                        className="h-11 w-11 rounded-xl text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                        aria-label={`Remove payment method ${i + 1}`}
                      >
                        ✕
                      </button>
                    ) : <div className="hidden sm:block w-11" />}
                  </>
                )}
              </div>

              {p.terminalSessionId && ["succeeded", "reconciliation_pending", "reconciled"].includes(p.terminalStatus) && (
                <div className="mt-2 inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                  🔒 Tap to Pay approved · amount locked
                </div>
              )}

              {p.forma === "transferencia" && !p?.toAR && (
                <div className={`mt-2 rounded-xl px-3 py-2.5 ${p.subMetodo ? "bg-gray-50" : "bg-amber-50 border border-amber-200"}`}>
                  <div className={`text-[11px] font-semibold mb-2 ${p.subMetodo ? "text-gray-500" : "text-amber-700"}`}>
                    {p.subMetodo ? "Transfer service" : "Select the transfer service"}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {TRANSFER_SUBS.map((s) => {
                      const active = p.subMetodo === s.key;
                      return (
                        <button
                          key={s.key}
                          onClick={() => handleChangePayment(i, "subMetodo", active ? null : s.key)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                            active ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-600 border-gray-200 hover:border-blue-300"
                          }`}
                        >
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {p.forma === "cheque" && !p?.toAR && (
                <div className="mt-2">
                  <input
                    type="text"
                    value={p.referencia || ""}
                    onChange={(e) => handleChangePayment(i, "referencia", e.target.value)}
                    placeholder="Check number or reference"
                    className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                  />
                </div>
              )}

              {p.forma === "tarjeta" && !p?.toAR && (
                <details className="mt-2 group" open>
                  <summary className="list-none cursor-pointer text-xs font-semibold text-gray-500 hover:text-gray-700 inline-flex items-center gap-1">
                    <span className="group-open:rotate-90 transition-transform">›</span> Card options · Tap to Pay / QR
                  </summary>
                  <div className="mt-2 bg-gray-50 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleTapToPay(i)}
                      disabled={terminalPaymentIndex !== null || isOffline || !selectedClient}
                      title={isOffline
                        ? "Connect to the internet to use Tap to Pay"
                        : !selectedClient
                          ? "Start a Walk-in Sale or select a customer before starting Tap to Pay"
                          : !selectedClient.id
                            ? "Walk-in Tap to Pay: card will not be saved and no customer balance will be created"
                          : terminalFeatures.android_tap_to_pay_enabled
                            ? "Collect this card payment with the Tools4Care Android companion"
                            : "Tap to Pay pilot; availability is verified securely when started"}
                      className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {terminalPaymentIndex === i ? "Waiting for phone…" : "Tap to Pay"}
                    </button>
                    {(!selectedClient || isOffline) && (
                      <span className="text-xs text-slate-500">
                        {!selectedClient ? "Start a Walk-in Sale or select a customer" : "Internet connection required"}
                      </span>
                    )}
                    {selectedClient && !selectedClient.id && !isOffline && (
                      <span className="text-xs text-slate-500">Walk-in: in-person card only; no saved card or customer balance</span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleGenerateQR(i)}
                      disabled={!selectedClient?.id || terminalPaymentIndex !== null}
                      title={!selectedClient?.id ? "QR payments require a customer account" : "Send a secure QR payment link"}
                      className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Generate QR payment
                    </button>
                    {!isOffline && selectedClient?.id && (
                      <>
                        <button type="button" onClick={() => handleManualCard(i, false)} disabled={terminalPaymentIndex !== null}
                          className="px-3 py-2 rounded-lg bg-slate-800 text-white text-sm font-semibold hover:bg-slate-900 disabled:opacity-50">
                          Enter card securely
                        </button>
                        <button type="button" onClick={() => handleManualCard(i, true)} disabled={terminalPaymentIndex !== null}
                          className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50">
                          Send payment link
                        </button>
                      </>
                    )}
                    <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={applyCardFee[i] || false}
                        onChange={(e) => setApplyCardFee(prev => ({ ...prev, [i]: e.target.checked }))}
                        className="w-4 h-4 text-indigo-600 rounded"
                      />
                      Apply {cardFeePercentage}% card fee
                    </label>
                    {applyCardFee[i] && (
                      <input
                        aria-label="Card fee percentage"
                        type="number" min="0" max="10" step="0.1"
                        value={cardFeePercentage}
                        onChange={(e) => setCardFeePercentage(Math.max(0, Math.min(10, Number(e.target.value))))}
                        className="w-20 border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                      />
                    )}
                  </div>
                  {(terminalFeatures.saved_cards_enabled || savedPaymentMethods.length > 0) && (
                    <div className="mt-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Cards on file</div>
                      {savedPaymentMethods.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {savedPaymentMethods.map((method) => (
                            <button type="button" key={method.id} onClick={() => handleSavedCard(i, method)}
                              disabled={terminalPaymentIndex !== null}
                              className="rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50">
                              {(method.brand || "Card").toUpperCase()} •••• {method.last4 || "—"}
                              {method.exp_month && method.exp_year ? ` · ${String(method.exp_month).padStart(2, "0")}/${String(method.exp_year).slice(-2)}` : ""}
                              <span className="ml-1 text-blue-600">· Charge</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-1 text-xs text-slate-500">No saved card. The customer can authorize saving this card in Tools4Care Pay during the next tap.</div>
                      )}
                    </div>
                  )}
                </details>
              )}
            </div>
          ))}

          {!isSaleToAR && (
            <button
              onClick={handleAddPayment}
              className="text-sm font-semibold text-blue-700 hover:text-blue-800 py-1"
            >
              + Split payment
            </button>
          )}
        </div>

        <div className="border-t border-blue-100 bg-gradient-to-r from-blue-50 to-indigo-50 px-5 py-3 grid grid-cols-2 gap-4">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">Paid now</div>
            <div className="text-xl font-bold text-gray-900">{fmt(paid)}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">
              {hasClientAccount ? "New balance" : "Remaining"}
            </div>
            <div className={`text-xl font-bold ${balanceAfter > 0 || remainingToCollect > 0 ? "text-amber-700" : "text-emerald-700"}`}>
              {hasClientAccount ? fmt(balanceAfter) : fmt(remainingToCollect)}
            </div>
          </div>
        </div>
        {change > 0 && (
          <div className="border-t border-emerald-200 bg-emerald-600 px-5 py-4 flex flex-col items-center justify-center text-center">
            <span className="text-[13px] font-black uppercase tracking-wide text-emerald-50">💵 Change to return</span>
            <span className="text-4xl font-black text-white leading-tight">{fmt(change)}</span>
          </div>
        )}
        {hasClientAccount && amountToCredit > 0 && (
          <div className="border-t border-blue-100 bg-blue-50 px-5 py-2.5 text-sm text-blue-800">
            <b>{fmt(amountToCredit)}</b> unpaid will be added to the customer account automatically.
          </div>
        )}
      </section>

      {selectedClient?.id && saleTotalWithTax > 100 && amountToCredit > 0.01 && agreementSystemReady && (
        <section className={`rounded-2xl border-2 p-4 ${
          configuredAgreementIsCurrent
            ? "border-emerald-300 bg-emerald-50"
            : "border-indigo-300 bg-indigo-50"
        }`} aria-label="New sale payment plan">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className={`text-xs font-black uppercase tracking-wide ${
                configuredAgreementIsCurrent ? "text-emerald-700" : "text-indigo-700"
              }`}>
                {configuredAgreementIsCurrent ? "Payment plan ready" : "Balance will remain"}
              </div>
              <div className="mt-1 text-lg font-black text-slate-950">
                {configuredAgreementIsCurrent && !pendingAgreementData?.skipped
                  ? `${pendingAgreementData?.numCuotas || pendingAgreementData?.plan?.num_cuotas || 1} installments for ${fmt(pendingAgreementData?.plan?.monto_total || (amountToCredit + Number(pendingAgreementData?.deudaPrevia || 0)))}`
                  : configuredAgreementIsCurrent && pendingAgreementData?.skipped
                    ? "No payment agreement selected"
                    : `Set installments for ${fmt(amountToCredit)}`}
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                Choose the number of payments and review due dates before completing this sale.
              </p>
            </div>
            <button
              type="button"
              onClick={configureNewPaymentAgreement}
              className={`min-h-12 shrink-0 rounded-xl px-5 py-3 text-sm font-black text-white shadow-sm ${
                configuredAgreementIsCurrent
                  ? "bg-emerald-700 hover:bg-emerald-800"
                  : "bg-indigo-600 hover:bg-indigo-700"
              }`}
            >
              {configuredAgreementIsCurrent ? "Edit payment plan" : "Set payment plan"}
            </button>
          </div>
        </section>
      )}

      {((storeMode && locationSettings.customer_display_enabled) || (!storeMode && selectedClient?.id)) && (
        <div className="space-y-2">
          <button
          onClick={storeMode ? openCustomerDisplay : openBalanceSummary}
          className={`w-full border-2 rounded-2xl flex items-center justify-between gap-3 shadow-lg active:scale-[0.99] transition-all ${
            storeMode
              ? "border-indigo-400 bg-gradient-to-r from-indigo-600 to-blue-600 px-5 py-5 text-white ring-4 ring-indigo-100 hover:from-indigo-700 hover:to-blue-700"
              : "border-blue-300 bg-gradient-to-r from-white to-blue-50 px-4 py-3 text-blue-950 shadow-blue-100 hover:from-blue-50 hover:to-indigo-100"
          }`}
        >
          <span className="flex items-center gap-3 text-left">
            <span className={`${storeMode ? "w-14 h-14 text-2xl bg-white/20" : "w-9 h-9 text-lg bg-blue-600"} rounded-xl text-white flex items-center justify-center`}>👤</span>
            <span>
              <span className={`block font-black ${storeMode ? "text-lg text-white" : "text-blue-950"}`}>{storeMode ? "Customer Display" : "Show summary to customer"}</span>
              <span className={`block text-xs font-normal ${storeMode ? "text-blue-100" : "text-blue-700"}`}>
                {storeMode ? "Open a separate live screen with items, total, payment and change" : "Clear balance and payment view"}
              </span>
            </span>
          </span>
          <span className={`${storeMode ? "text-white text-2xl" : "text-blue-600"} font-bold`}>→</span>
          </button>
          {storeMode && (
            <button
              type="button"
              onClick={openBalanceSummary}
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              Review on this screen instead
            </button>
          )}
        </div>
      )}

      {/* Only actionable warnings stay visible. */}
      {((oldDebt > 0 && pagoMinimo > 0 && !cubrioMinimo) || excesoCredito > 0 || quickSaleNeedsFullPayment || mostrarAdvertencia) && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 overflow-hidden" aria-label="Payment attention">
          {quickSaleNeedsFullPayment && (
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <div>
                <div className="font-semibold text-amber-900">Full payment required</div>
                <div className="text-xs text-amber-700 mt-0.5">Quick sales cannot leave a balance.</div>
              </div>
              <b className="text-amber-900 shrink-0">{fmt(remainingToCollect)} left</b>
            </div>
          )}
          {oldDebt > 0 && pagoMinimo > 0 && !cubrioMinimo && (
            <div className="px-4 py-3 border-t first:border-t-0 border-amber-200 flex items-center justify-between gap-4">
              <div>
                <div className="font-semibold text-amber-900">Minimum payment not met</div>
                <div className="text-xs text-amber-700 mt-0.5">Required {fmt(pagoMinimo)} on the previous balance.</div>
              </div>
              <b className="text-amber-900 shrink-0">{fmt(faltaParaMinimo)} short</b>
            </div>
          )}
          {excesoCredito > 0 && (
            <div className="px-4 py-3 border-t first:border-t-0 border-rose-200 bg-rose-50 flex items-center justify-between gap-4">
              <div>
                <div className="font-semibold text-rose-800">Credit limit exceeded</div>
                <div className="text-xs text-rose-700 mt-0.5">Only {fmt(creditAvailable)} is available.</div>
              </div>
              <b className="text-rose-800 shrink-0">{fmt(excesoCredito)} over</b>
            </div>
          )}
          {mostrarAdvertencia && (
            <div className="px-4 py-3 border-t first:border-t-0 border-amber-200 text-sm font-semibold text-amber-900">
              Payment exceeds the amount owed. Review the amount before saving.
            </div>
          )}
        </section>
      )}

      {/* Secondary information is available without competing with checkout. */}
      <details className="group bg-white rounded-xl border border-blue-100 overflow-hidden">
        <summary className="list-none cursor-pointer px-4 py-3 flex items-center justify-between text-sm font-semibold text-gray-600 hover:bg-blue-50">
          <span>Account and payment details</span>
          <span className="text-gray-400 group-open:rotate-180 transition-transform">⌄</span>
        </summary>
        <div className="border-t border-gray-100 p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div>
              <div className="text-xs text-gray-500">Previous balance</div>
              <div className="font-semibold text-gray-900 mt-0.5">{fmt(balanceBefore)}</div>
            </div>
            <div>
              <div className="text-xs text-gray-500">Applied to balance</div>
              <div className="font-semibold text-gray-900 mt-0.5">{fmt(paidToOldDebt)}</div>
            </div>
            <div>
              <div className="text-xs text-gray-500">Applied to sale</div>
              <div className="font-semibold text-gray-900 mt-0.5">{fmt(paidForSale)}</div>
            </div>
            <div>
              <div className="text-xs text-gray-500">Account after sale</div>
              <div className="font-semibold text-gray-900 mt-0.5">{fmt(balanceAfter)}</div>
            </div>
          </div>

          {oldDebt > 0 && paid > 0 && (
            <div className="rounded-xl bg-gray-50 p-3 text-sm space-y-2">
              <div className="font-semibold text-gray-700">Payment order (FIFO)</div>
              <div className="flex items-center justify-between text-gray-600">
                <span>1. Previous balance</span><b>{fmt(paidToOldDebt)}</b>
              </div>
              <div className="flex items-center justify-between text-gray-600">
                <span>2. This sale</span><b>{fmt(paidForSale)}</b>
              </div>
            </div>
          )}
        </div>
      </details>

      {selectedClient?.id && (
        <details className="group bg-white rounded-xl border border-blue-100 overflow-hidden">
          <summary className="list-none cursor-pointer px-4 py-3 flex items-center justify-between text-sm font-semibold text-gray-600 hover:bg-blue-50">
            <span>Payment plan and installments</span>
            <span className="text-gray-400 group-open:rotate-180 transition-transform">⌄</span>
          </summary>
          <div className="border-t border-gray-100 p-3 space-y-3">
            {pendingAgreementInstallments.length > 0 && (
              <section className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3" aria-label="Installment allocation">
                <div className="font-bold text-indigo-950">Apply previous-balance payment</div>
                <p className="mt-0.5 text-xs text-indigo-700">
                  Choose how the {fmt(paidToOldDebt)} applied to old debt should cover the agreement.
                </p>

                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAgreementAllocationMode("automatic");
                      setPaymentError("");
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left ${
                      agreementAllocationMode === "automatic"
                        ? "border-indigo-600 bg-indigo-600 text-white"
                        : "border-indigo-200 bg-white text-indigo-900 hover:border-indigo-400"
                    }`}
                  >
                    <span className="block text-sm font-black">Automatic</span>
                    <span className={`block text-xs ${agreementAllocationMode === "automatic" ? "text-indigo-100" : "text-indigo-600"}`}>
                      Oldest installment first
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAgreementAllocationMode("selected");
                      setPaymentError("");
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left ${
                      agreementAllocationMode === "selected"
                        ? "border-indigo-600 bg-indigo-600 text-white"
                        : "border-indigo-200 bg-white text-indigo-900 hover:border-indigo-400"
                    }`}
                  >
                    <span className="block text-sm font-black">Choose installments</span>
                    <span className={`block text-xs ${agreementAllocationMode === "selected" ? "text-indigo-100" : "text-indigo-600"}`}>
                      Cashier controls the allocation
                    </span>
                  </button>
                </div>

                {agreementAllocationMode === "selected" && (
                  <div className="mt-3 space-y-2">
                    {pendingAgreementInstallments.map((cuota) => {
                      const pending = Math.max(
                        0,
                        Number(cuota.monto || 0) - Number(cuota.monto_pagado || 0)
                      );
                      const checked = selectedAgreementInstallmentIds.includes(cuota.id);
                      return (
                        <label
                          key={cuota.id}
                          className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${
                            checked
                              ? "border-indigo-400 bg-white ring-2 ring-indigo-100"
                              : "border-slate-200 bg-white hover:border-indigo-300"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) => {
                              setSelectedAgreementInstallmentIds((current) =>
                                event.target.checked
                                  ? [...current, cuota.id]
                                  : current.filter((id) => id !== cuota.id)
                              );
                              setPaymentError("");
                            }}
                            className="h-5 w-5 rounded border-slate-300 text-indigo-600"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold text-slate-900">
                              Installment #{cuota.numero_cuota}
                            </span>
                            <span className="block text-xs text-slate-500">
                              Due {new Date(cuota.fecha_vencimiento).toLocaleDateString("en-US")}
                            </span>
                          </span>
                          <span className="text-base font-black text-slate-900">{fmt(pending)}</span>
                        </label>
                      );
                    })}

                    <div className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm ${
                      selectedAgreementCoverageShort
                        ? "bg-rose-50 text-rose-800"
                        : "bg-emerald-50 text-emerald-800"
                    }`}>
                      <span className="font-semibold">Selected coverage</span>
                      <b>{fmt(selectedAgreementCapacity)} / {fmt(paidToOldDebt)}</b>
                    </div>
                    {selectedAgreementCoverageShort && (
                      <p className="text-xs font-semibold text-rose-700">
                        Select additional installments before saving the sale.
                      </p>
                    )}
                  </div>
                )}
              </section>
            )}
            <Suspense fallback={<div className="text-sm text-gray-400 p-3">Loading payment plan…</div>}>
              <ClientPaymentView
                compact
                clienteId={selectedClient.id}
                clienteName={`${selectedClient?.nombre || ""} ${selectedClient?.apellido || ""}`.trim()}
                balanceActual={balanceBefore}
                ventaHoy={saleTotal}
                montoAPagar={paid}
                pagoMinimo={pagoMinimo}
                acuerdosData={acuerdosCuotasReales != null ? { cuotasPendientes: acuerdosCuotasReales } : acuerdosResumen}
              />
            </Suspense>
          </div>
        </details>
      )}

      {paymentError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-red-700 text-sm font-semibold text-center">
          {paymentError}
        </div>
      )}

      {/* Desktop uses the persistent POS toolbar; keep one primary action on mobile. */}
      <div className="lg:hidden flex flex-col sm:flex-row gap-3 pt-1">
        <button
          className="bg-gray-100 text-gray-700 px-5 py-3 rounded-xl font-semibold hover:bg-gray-200 order-2 sm:order-1"
          onClick={() => setStep(2)}
          disabled={saving}
        >Back</button>
        <button
          className="bg-emerald-600 hover:bg-emerald-700 text-white px-8 py-4 rounded-xl font-bold disabled:opacity-50 disabled:cursor-not-allowed shadow-sm flex-1 order-1 sm:order-2 text-lg"
          disabled={saleSaveDisabled}
          onClick={saveSale}
        >
          {saleSaveLabel}
        </button>
      </div>

      {/* ── CLIENT BALANCE SUMMARY MODAL ─────────────── */}
      {showBalanceSummary && (
        <div className="fixed inset-0 z-[9999] flex flex-col overflow-hidden"
          style={{ background: "linear-gradient(160deg, #0f172a 0%, #1e1b4b 50%, #1e3a5f 100%)" }}>
          {/* Top bar */}
          <div className="flex items-center justify-between px-5 py-4 bg-black/30 flex-shrink-0">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 bg-green-400 rounded-full animate-pulse" />
              <span className="text-slate-300 text-sm font-semibold">Customer display · review before checkout</span>
            </div>
            <div className="flex items-center gap-2">
              {storeMode && locationSettings.receipt_printing_enabled && (
                <button
                  onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}
                  className="hidden sm:inline-flex bg-white/10 hover:bg-white/20 text-white text-sm font-bold px-4 py-2 rounded-lg transition-colors"
                >⛶ Full screen</button>
              )}
              <button
                onClick={() => setShowBalanceSummary(false)}
                className="bg-red-600 hover:bg-red-700 text-white text-sm font-bold px-4 py-2 rounded-lg transition-colors"
              >✖ Close</button>
            </div>
          </div>

          {/* Client name + date */}
          <div className="text-center pt-8 pb-4 flex-shrink-0">
            <div className="text-slate-400 text-xs uppercase tracking-[0.25em] font-bold mb-2">Account Summary</div>
            <div className="text-4xl font-black text-white tracking-tight">
              {selectedClient?.id
                ? `${selectedClient?.nombre || ""} ${selectedClient?.apellido || ""}`.trim()
                : "Your Purchase"}
            </div>
            <div className="text-slate-400 text-sm mt-2">
              {new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
            </div>
            {cartSafe.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCustomerSummaryItems((visible) => !visible)}
                className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-slate-200 transition-colors hover:bg-white/15"
                aria-expanded={showCustomerSummaryItems}
              >
                <span>{showCustomerSummaryItems ? "▴" : "▾"}</span>
                <span>{showCustomerSummaryItems ? "Hide items" : `Show items (${cartSafe.reduce((sum, item) => sum + Number(item.cantidad || 0), 0)})`}</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-slate-400">Optional</span>
              </button>
            )}
          </div>

          {/* Content rows */}
          <div className="flex-1 overflow-y-auto px-5 py-2 space-y-3">
            {showCustomerSummaryItems && cartSafe.length > 0 && (
              <div className="bg-white/10 backdrop-blur rounded-2xl overflow-hidden">
                <div className="px-5 py-3 border-b border-white/10 flex items-center justify-between">
                  <div className="text-slate-300 text-xs uppercase font-bold tracking-wide">Items</div>
                  <div className="text-slate-400 text-xs">{cartSafe.reduce((sum, item) => sum + Number(item.cantidad || 0), 0)} units</div>
                </div>
                <div className="divide-y divide-white/10">
                  {cartSafe.map((item) => (
                    <div key={item.producto_id} className="px-5 py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-white font-bold truncate">{item.nombre}</div>
                        <div className="text-slate-400 text-xs">{item.cantidad} × {fmt(item.precio_unitario)}</div>
                      </div>
                      <div className="text-white text-lg font-black shrink-0">{fmt(item.cantidad * item.precio_unitario)}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {taxEnabled && taxAmount > 0 && (
              <div className="bg-white/5 border border-white/10 rounded-2xl px-5 py-3 flex items-center justify-between">
                <div className="text-slate-300 text-sm font-bold">Tax ({taxRate}%)</div>
                <div className="text-xl font-black text-white">{fmt(taxAmount)}</div>
              </div>
            )}

            {/* Prior balance */}
            {balanceBefore > 0 && (
              <div className="bg-white/10 backdrop-blur rounded-2xl px-5 py-4 flex items-center justify-between">
                <div>
                  <div className="text-slate-300 text-xs uppercase font-bold tracking-wide">Previous Balance</div>
                  <div className="text-slate-400 text-xs mt-0.5">Amount owed before this visit</div>
                </div>
                <div className="text-3xl font-black text-red-400">{fmt(balanceBefore)}</div>
              </div>
            )}

            {/* This sale */}
            <div className="bg-white/10 backdrop-blur rounded-2xl px-5 py-4 flex items-center justify-between">
              <div>
                <div className="text-slate-300 text-xs uppercase font-bold tracking-wide">Today's Purchase</div>
                <div className="text-slate-400 text-xs mt-0.5">{cartSafe.length} item{cartSafe.length !== 1 ? "s" : ""}</div>
              </div>
              <div className="text-3xl font-black text-blue-300">+ {fmt(saleTotalWithTax)}</div>
            </div>

            {/* Total subtotal (prior + sale) */}
            {balanceBefore > 0 && (
              <div className="border-t border-white/20 pt-1">
                <div className="bg-white/5 border border-white/20 rounded-2xl px-5 py-3 flex items-center justify-between">
                  <div className="text-slate-300 text-sm font-bold uppercase tracking-wide">= Total</div>
                  <div className="text-2xl font-black text-white">{fmt(balanceBefore + saleTotalWithTax)}</div>
                </div>
              </div>
            )}

            {/* Payment */}
            {paid > 0 && (
              <div className="bg-white/10 backdrop-blur rounded-2xl px-5 py-4 flex items-center justify-between">
                <div>
                  <div className="text-slate-300 text-xs uppercase font-bold tracking-wide">Payment Today</div>
                  <div className="text-slate-400 text-xs mt-0.5">Amount received</div>
                </div>
                <div className="text-3xl font-black text-emerald-400">− {fmt(paid)}</div>
              </div>
            )}

            {/* Divider + New balance */}
            <div className={`rounded-2xl px-5 py-6 text-center border-2 ${(selectedClient?.id ? balanceAfter : remainingToCollect) > 0 ? "bg-amber-500/20 border-amber-400/50" : "bg-emerald-500/20 border-emerald-400/50"}`}>
              <div className={`text-xs uppercase font-bold tracking-widest mb-2 ${(selectedClient?.id ? balanceAfter : remainingToCollect) > 0 ? "text-amber-300" : "text-emerald-300"}`}>
                {selectedClient?.id ? "New Balance" : "Remaining Due"}
              </div>
              <div className={`text-6xl font-black ${(selectedClient?.id ? balanceAfter : remainingToCollect) > 0 ? "text-amber-300" : "text-emerald-400"}`}>
                {fmt(selectedClient?.id ? balanceAfter : remainingToCollect)}
              </div>
              {(selectedClient?.id ? balanceAfter : remainingToCollect) === 0 ? (
                <div className="text-emerald-400 font-bold text-lg mt-3">✓ Payment complete</div>
              ) : (
                <div className="text-slate-400 text-sm mt-2">{selectedClient?.id ? "Remaining on account" : "Amount still to collect"}</div>
              )}
            </div>

            {/* Change row */}
            {change > 0 && (
              <div className="bg-green-500/20 border-2 border-green-400/50 rounded-2xl px-5 py-4 flex items-center justify-between">
                <div className="text-green-300 font-bold">💵 Change to return</div>
                <div className="text-3xl font-black text-green-400">{fmt(change)}</div>
              </div>
            )}
          </div>

          <div className="text-center py-4 text-slate-500 text-xs flex-shrink-0">
            Thank you for your business!
          </div>
        </div>
      )}
    </div>
  );
}

  /* ======================== Render raíz ======================== */
  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-blue-50 p-2 sm:p-4">
      <div className={`w-full mx-auto ${storeMode ? "max-w-[1600px]" : "max-w-4xl"}`}>

        <div className="bg-white rounded-xl shadow-lg p-4 sm:p-6 lg:pb-20">
          {modalPendingSales && renderPendingSalesModal()}
          {showQRModal && renderQRModal()}
          {renderPendingReceiptsModal()}

        {!!pendingAgreementData?.waiting && <Suspense fallback={null}><AgreementModal
            isOpen={!!pendingAgreementData?.waiting}
            onClose={() => {
              setPendingAgreementData(pendingAgreementData?.previousConfigured || null);
              setSaving(false);
            }}
            onConfirm={(result) => {
              const confirmedAgreementData = {
                ...pendingAgreementData,
                waiting: false,
                plan: result.plan,
                numCuotas: result.numCuotas,
                isException: result.isException,
                exceptionNote: result.exceptionNote,
                skipped: result.skipped || false,
              };
              setPendingAgreementData(confirmedAgreementData);
            }}
            montoCredito={pendingAgreementData?.montoCredito || 0}
            clientName={pendingAgreementData?.clientName || ''}
            saldoActual={pendingAgreementData?.saldoActual || 0}
            deudaPrevia={pendingAgreementData?.deudaPrevia || 0}
            acuerdosPrevios={pendingAgreementData?.acuerdosPrevios || []}
            reglasCredito={reglasCredito}
            confirmLabel="Use this plan"
            skipLabel="Continue without plan"
            initialNumCuotas={
              pendingAgreementData?.previousConfigured?.numCuotas ||
              pendingAgreementData?.previousConfigured?.plan?.num_cuotas ||
              null
            }
          /></Suspense>}

          {step === 1 && renderStepClient()}
          {step === 2 && renderStepProducts()}
          {step === 3 && renderStepPayment()}
        </div>

        {/* Mobile floating cart bar */}
        {!storeMode && cartSafe.length > 0 && step === 2 && (
          <div className="fixed bottom-0 left-0 right-0 bg-white border-t-2 border-gray-200 p-4 shadow-lg sm:hidden">
            <div className="flex items-center justify-between">
              <div className="text-sm text-gray-600">🛒 {cartSafe.length} items</div>
              <div className="text-xl font-bold text-blue-800">{fmt(saleTotal)}</div>
            </div>
          </div>
        )}

        {/* ── Desktop POS Toolbar — always visible on lg screens ── */}
        <div className="hidden lg:flex fixed bottom-0 left-[248px] xl:left-[268px] right-0 z-40 bg-gray-900 border-t-2 border-gray-700 px-4 py-2 gap-2 items-center">
          {/* Step indicators */}
          <div className="flex items-center gap-1 mr-3">
            {[1,2,3].map(s => (
              <button
                key={s}
                onClick={() => setStep(s)}
                className={`w-8 h-8 rounded-full text-sm font-bold transition-all ${
                  step === s
                    ? "bg-blue-500 text-white scale-110 shadow-lg shadow-blue-500/40"
                    : step > s
                    ? "bg-green-600 text-white"
                    : "bg-gray-700 text-gray-400"
                }`}
              >
                {step > s ? "✓" : s}
              </button>
            ))}
            <span className="text-gray-400 text-xs ml-2">
              {step === 1 ? "Client" : step === 2 ? "Products" : "Payment"}
            </span>
          </div>

          <div className="w-px h-8 bg-gray-700 mx-1" />

          {/* Customer search */}
          <button
            onClick={() => { setStep(1); setTimeout(() => { document.getElementById("client-search-input")?.focus(); }, 50); }}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
              step === 1 ? "bg-blue-600 text-white shadow-lg" : "bg-gray-700 text-gray-200 hover:bg-gray-600"
            }`}
          >
            <span>👤</span>
            <span>Customer</span>
            <kbd className="bg-black/30 text-gray-300 rounded px-1 text-[9px] font-mono">Ctrl+Shift+C</kbd>
          </button>

          {/* Product search */}
          <button
            onClick={() => { setStep(2); setTimeout(() => { document.getElementById("product-search-input")?.focus(); }, 50); }}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
              step === 2 ? "bg-blue-600 text-white shadow-lg" : "bg-gray-700 text-gray-200 hover:bg-gray-600"
            }`}
          >
            <span>📦</span>
            <span>Products</span>
            <kbd className="bg-black/30 text-gray-300 rounded px-1 text-[9px] font-mono">Ctrl+Shift+B</kbd>
          </button>

          {/* Cart summary */}
          {cartSafe.length > 0 && (
            <div className="flex items-center gap-2 px-3 py-2 bg-gray-800 rounded-lg">
              <span className="text-green-400 font-bold text-sm">🛒 {cartSafe.length}</span>
              <span className="text-white font-bold">{fmt(saleTotal)}</span>
            </div>
          )}

          <div className="flex-1" />

          {/* Customer-facing checkout — store mode only */}
          {storeMode && locationSettings.customer_display_enabled && step === 3 && cartSafe.length > 0 && (
            <button
              onClick={openCustomerDisplay}
              className="flex items-center gap-2 px-5 py-3 min-h-12 rounded-xl text-sm font-black bg-indigo-600 hover:bg-indigo-500 text-white transition-all shadow-lg shadow-indigo-900/30"
            >
              <span className="text-lg">👤</span>
              <span>Customer Display</span>
            </button>
          )}

          {/* Print last receipt — store mode only */}
          {storeMode && locationSettings.receipt_printing_enabled && lastReceiptRef.current && (
            <button
              onClick={() => printThermalReceipt(lastReceiptRef.current)}
              className="flex items-center gap-2 px-4 py-3 min-h-12 rounded-xl text-sm font-semibold bg-gray-700 text-gray-200 hover:bg-gray-600 transition-all"
            >
              <span>🖨️</span>
              <span>Print</span>
            </button>
          )}

          {/* Open cash drawer — store mode only */}
          {storeMode && locationSettings.cash_drawer_enabled && (
            <button
              onClick={() => openCashDrawer()}
              className="flex items-center gap-2 px-4 py-3 min-h-12 rounded-xl text-sm font-semibold bg-amber-600 hover:bg-amber-500 text-white transition-all"
            >
              <span>💵</span>
              <span>Drawer</span>
            </button>
          )}

          {/* Store checkout stays visible while products are being selected */}
          {storeMode && step === 2 && (
            <button
              type="button"
              onClick={() => setStep(3)}
              disabled={cartSafe.length === 0}
              className="flex min-h-12 items-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-base font-black text-white shadow-lg shadow-blue-900/30 transition-all hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-gray-600 disabled:text-gray-300 disabled:shadow-none"
            >
              <span>Next → Payment</span>
              {cartSafe.length > 0 && (
                <span className="rounded-lg bg-white/15 px-2 py-1 text-xs">
                  {cartSafe.reduce((sum, item) => sum + Number(item.cantidad || 0), 0)} units · {fmt(saleTotal)}
                </span>
              )}
            </button>
          )}

          {/* Save sale — only on step 3 */}
          {step === 3 && (
            <button
              onClick={saveSale}
              disabled={saleSaveDisabled}
              className={`flex items-center gap-2 px-6 rounded-xl font-bold bg-green-600 hover:bg-green-500 text-white transition-all disabled:opacity-50 shadow-lg shadow-green-700/40 ${storeMode ? "py-3 min-h-12 text-base" : "py-2 text-sm"}`}
            >
              <span>{saving ? "⏳" : "💾"}</span>
              <span>{saleSaveLabel}</span>
              <kbd className="bg-black/30 text-green-200 rounded px-1 text-[9px] font-mono">Ctrl+Enter</kbd>
            </button>
          )}
        </div>
      </div>

      {/* Modal: Ajuste inicial */}
      {showAdjustModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm overflow-hidden">
            <div className="bg-purple-600 text-white px-4 py-3 flex items-center justify-between">
              <div className="font-semibold">Set Opening Balance</div>
              <button onClick={() => setShowAdjustModal(false)} className="opacity-80 hover:opacity-100">
                ✖️
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="text-sm text-gray-600">
                Cliente: <b>{selectedClient?.nombre}</b>
              </div>

              <label className="block text-sm font-medium text-gray-700">Amount</label>
            <input
  type="number"
  min="0.01"
  step="0.01"
  value={adjustAmount}
  onChange={(e) => setAdjustAmount(e.target.value)}
  placeholder="0.00"
  className="w-full border rounded-lg px-3 py-2 disabled:opacity-50 disabled:cursor-not-allowed"
  disabled={savingAdjust} // 🆕 AGREGAR
  autoFocus
/>

              <label className="block text-sm font-medium text-gray-700">Note (optional)</label>
              <input
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />

              <div className="flex gap-2 pt-2">
                <button className="flex-1 bg-gray-500 hover:bg-gray-600 text-white rounded-lg px-4 py-2" onClick={() => setShowAdjustModal(false)}>
                  Cancel
                </button>
<button
  className="flex-1 bg-purple-600 hover:bg-purple-700 text-white rounded-lg px-4 py-2 disabled:opacity-50 disabled:cursor-not-allowed"
  disabled={savingAdjust} // 🆕 DESHABILITAR MIENTRAS GUARDA
  onClick={async () => {
    const amt = Number(adjustAmount);
    const { id: uid } = usuario || {};
    
    if (!selectedClient?.id) {
      toast.warning("No client selected.");
      return;
    }

    if (!amt || isNaN(amt) || amt <= 0) {
      toast.warning("Invalid amount — enter a positive number.");
      return;
    }

    setSavingAdjust(true); // 🆕 DESHABILITAR BOTÓN
    
    try {
      const { error } = await supabase.rpc("cxc_crear_ajuste_inicial", {
        p_cliente_id: selectedClient.id,
        p_monto: amt,
        p_usuario_id: uid,
        p_nota: adjustNote || null,
      });
      
      if (error) {
        throw error;
      }

      // Refrescar crédito
      try {
        const info = await getCxcCliente(selectedClient.id);
        if (info) {
          setCxcLimit(info.limite);
          setCxcAvailable(info.disponible);
          setCxcBalance(info.saldo);
          setClientStoreCredit(Number(info.saldo_favor || 0));
        }
      } catch (refreshErr) {
        console.warn("Error refreshing credit:", refreshErr);
      }
      
      // Cerrar modal y resetear
      setShowAdjustModal(false);
      setAdjustAmount("");
      setAdjustNote("Saldo viejo importado");
      toast.success("Opening balance saved.");

    } catch (error) {
      toast.error("Error: " + (error.message || error));
    } finally {
      setSavingAdjust(false); // 🆕 REHABILITAR BOTÓN
    }
  }}
>
  {savingAdjust ? "💾 Guardando..." : "Save"} {/* 🆕 TEXTO DINÁMICO */}
</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Pending sale alert (client has unfinished order) ── */}
      {pendingSaleAlert && (
        <PendingSaleAlertModal
          client={pendingSaleAlert.client}
          pendingSale={pendingSaleAlert.pendingSale}
          onResume={() => {
            const { pendingSale, client } = pendingSaleAlert;
            setPendingSaleAlert(null);
            handleSelectPendingSale(pendingSale, client);
          }}
          onStartNew={() => {
            const { client } = pendingSaleAlert;
            setPendingSaleAlert(null);
            setSelectedClient(client);
            runCreditAgent(client.id);
          }}
          onCancel={() => setPendingSaleAlert(null)}
        />
      )}

      {/* ── Sale block / override modal ── */}
      {saleBlockModal && (
        <SaleBlockModal
          type={saleBlockModal.type}
          message={saleBlockModal.message}
          clientRisk={clientRisk}
          onOverride={(note) => {
            const r = saleBlockModal.resolve;
            setSaleBlockModal(null);
            r(note);
          }}
          onCancel={() => {
            const r = saleBlockModal.resolve;
            setSaleBlockModal(null);
            r(null);
          }}
        />
      )}

      {/* ── Guest contact modal (venta sin cliente) ── */}
      {guestContactModal && (
        <GuestContactModal
          onConfirm={(contact) => {
            const r = guestContactModal.resolve;
            setGuestContactModal(null);
            r(contact);
          }}
          onSkip={() => {
            const r = guestContactModal.resolve;
            setGuestContactModal(null);
            r(null);
          }}
        />
      )}

      {/* ── POS Actions modal (after sale saved) ── */}
      {showPOSActions && (
        <div className="fixed inset-0 z-[990] flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-green-600 to-emerald-600 px-6 py-5 text-center">
              <div className="text-4xl mb-1">✅</div>
              <div className="text-white font-black text-xl">Sale Saved!</div>
              <div className="text-green-100 text-sm mt-1">What would you like to do next?</div>
            </div>

            {/* Actions grid */}
            <div className="p-5 grid grid-cols-2 gap-3">
              {/* Print Receipt — store mode only */}
              {storeMode && locationSettings.cash_drawer_enabled && (
                <button
                  onClick={() => { if (lastReceiptRef.current) printThermalReceipt(lastReceiptRef.current); }}
                  className="flex flex-col items-center gap-2 bg-gray-900 hover:bg-black text-white rounded-2xl px-4 py-4 active:scale-95 transition-all"
                >
                  <span className="text-3xl">🖨️</span>
                  <span className="font-bold text-sm">Print Receipt</span>
                </button>
              )}

              {/* Open Cash Drawer — store mode only */}
              {storeMode && (
                <button
                  onClick={() => openCashDrawer()}
                  className="flex flex-col items-center gap-2 bg-amber-500 hover:bg-amber-600 text-white rounded-2xl px-4 py-4 active:scale-95 transition-all"
                >
                  <span className="text-3xl">💵</span>
                  <span className="font-bold text-sm">Open Drawer</span>
                </button>
              )}

              {/* Send SMS */}
              {lastReceiptRef.current?.clientPhone && (
                <button
                  onClick={async () => {
                    const text = composeReceiptMessageEN(lastReceiptRef.current);
                    await sendSmsIfPossible({ phone: lastReceiptRef.current.clientPhone, text });
                  }}
                  className="flex flex-col items-center gap-2 bg-green-600 hover:bg-green-700 text-white rounded-2xl px-4 py-4 active:scale-95 transition-all"
                >
                  <span className="text-3xl">💬</span>
                  <span className="font-bold text-sm">Send SMS</span>
                  <span className="text-green-100 text-[10px] truncate max-w-full">{lastReceiptRef.current.clientPhone}</span>
                </button>
              )}

              {/* Invoice email — auto-sent above when the client has one on
                  file; this shows that result, or (walk-in / no email saved)
                  lets the driver type one in on the spot. */}
              {!isOffline && lastReceiptRef.current?.saleId && (
                lastReceiptRef.current?.clientEmail ? (
                  <div className="col-span-2 sm:col-span-1 flex flex-col items-center justify-center gap-1 bg-blue-50 border-2 border-blue-200 rounded-2xl px-4 py-4 text-center">
                    <span className="text-3xl">
                      {invoiceEmailStatus === "sent" ? "✅" : invoiceEmailStatus === "error" ? "⚠️" : "📧"}
                    </span>
                    <span className="font-bold text-sm text-blue-900">
                      {invoiceEmailStatus === "sending" ? "Emailing invoice…"
                        : invoiceEmailStatus === "sent" ? "Invoice emailed"
                        : invoiceEmailStatus === "error" ? "Email failed"
                        : "Invoice email"}
                    </span>
                    <span className="text-blue-700 text-[10px] truncate max-w-full">{invoiceEmailAddress}</span>
                    {invoiceEmailStatus === "error" && (
                      <button
                        type="button"
                        onClick={() => {
                          setInvoiceEmailStatus("sending");
                          sendInvoiceEmailForVenta(lastReceiptRef.current.saleId, invoiceEmailAddress).then((result) => {
                            if (result.ok) { setInvoiceEmailStatus("sent"); toast.success(`Invoice emailed to ${invoiceEmailAddress}`, 4000); }
                            else { setInvoiceEmailStatus("error"); toast.error(result.error || "Could not send invoice email"); }
                          });
                        }}
                        className="mt-1 text-[11px] font-bold text-blue-700 underline"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="col-span-2 sm:col-span-1 flex flex-col gap-2 bg-blue-50 border-2 border-blue-200 rounded-2xl px-3 py-3">
                    <span className="text-xs font-bold text-blue-900">
                      {invoiceEmailStatus === "sent" ? "✅ Invoice emailed" : "📧 Email invoice? (optional)"}
                    </span>
                    {invoiceEmailStatus === "sent" ? (
                      <span className="text-blue-700 text-[11px] truncate">{invoiceEmailAddress}</span>
                    ) : (
                      <>
                        <input
                          type="email"
                          value={manualInvoiceEmail}
                          onChange={(e) => setManualInvoiceEmail(e.target.value)}
                          placeholder="client@email.com"
                          className="h-9 rounded-lg border border-blue-300 px-2 text-sm outline-none focus:border-blue-500"
                        />
                        <button
                          type="button"
                          disabled={!manualInvoiceEmail.trim() || invoiceEmailStatus === "sending"}
                          onClick={() => {
                            const email = manualInvoiceEmail.trim();
                            setInvoiceEmailStatus("sending");
                            setInvoiceEmailAddress(email);
                            sendInvoiceEmailForVenta(lastReceiptRef.current.saleId, email).then((result) => {
                              if (result.ok) { setInvoiceEmailStatus("sent"); toast.success(`Invoice emailed to ${email}`, 4000); }
                              else { setInvoiceEmailStatus("error"); toast.error(result.error || "Could not send invoice email"); }
                            });
                          }}
                          className="h-9 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-bold"
                        >
                          {invoiceEmailStatus === "sending" ? "Sending…" : invoiceEmailStatus === "error" ? "Retry" : "Send Invoice"}
                        </button>
                      </>
                    )}
                  </div>
                )
              )}

              {/* New Sale — spans full width */}
              <button
                onClick={() => setShowPOSActions(false)}
                className="col-span-2 flex items-center justify-center gap-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl px-4 py-4 active:scale-95 transition-all"
              >
                <span className="text-2xl">➕</span>
                <div className="text-left">
                  <div className="font-bold text-base">New Sale</div>
                  <div className="text-emerald-100 text-xs">Start the next transaction</div>
                </div>
                <kbd className="ml-auto bg-white/20 text-white/80 rounded px-1.5 py-0.5 text-[10px] font-mono">Esc</kbd>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Channel selection modal ── */}
      {channelModal && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-xs mx-4">
            <h3 className="text-lg font-bold text-gray-800 mb-1">Send Receipt</h3>
            <p className="text-sm text-gray-500 mb-5">How would you like to send the receipt?</p>
            <div className="flex flex-col gap-3">
              {channelModal.hasPhone && (
                <button
                  onClick={() => { const r = channelModal.resolve; setChannelModal(null); r("sms"); }}
                  className="flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white font-semibold py-3 rounded-xl transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>
                  Send by SMS
                </button>
              )}
              {channelModal.hasEmail && (
                <button
                  onClick={() => { const r = channelModal.resolve; setChannelModal(null); r("email"); }}
                  className="flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                  Send by Email
                </button>
              )}
              <button
                onClick={() => { const r = channelModal.resolve; setChannelModal(null); r(null); }}
                className="text-gray-500 hover:text-gray-700 font-semibold py-2 rounded-xl transition-colors border border-gray-200 hover:border-gray-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
