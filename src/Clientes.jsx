import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { supabase } from "./supabaseClient";
import { serializeCanonicalAddress } from "./utils/address";

// Keep customer-facing text consistent while preserving the user's spelling.
// We title-case each word (e.g. "juan perez" → "Juan Perez") and leave
// acronyms such as MA/ZIP untouched where those fields have their own rules.
function titleCaseWords(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s'-])([\p{L}])/gu, (_, prefix, letter) => `${prefix}${letter.toLocaleUpperCase()}`);
}
import { useToast } from "./hooks/useToast";
import { useVan } from "./hooks/VanContext";
import { useSyncGlobal } from "./hooks/SyncContext";
import { usePermisos } from "./hooks/usePermisos";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import QRCode from "qrcode";
import { loadPdfLibs } from "./utils/lazyPdf";
import { resolveTenantBrand } from "./lib/tenantBrand";
import { useLocation, useNavigate } from "react-router-dom";
import { useStoreMode } from "./hooks/useStoreMode";
import { useUsuario } from "./UsuarioContext";
import { activateCustomerPortal, getCustomerPortalStatus } from "./lib/adminApi";
import {
  getStoredStoreCashSessionIdForDevice,
  getStoreDeviceId,
  resolveOpenStoreCashSession,
} from "./lib/storeRegister";
import { clientDigits, filterClientsLocal, isPhoneLikeSearch, phoneSearchVariants } from "./utils/clientSearch";
import Avatar from "./components/ui/Avatar";
import {
  Search, Plus, Edit, DollarSign, FileText, User, Phone, Mail,
  MapPin, Building2, Calendar, TrendingUp, X, Check, ChevronsLeft,
  ChevronLeft, ChevronRight, ChevronsRight, BarChart3, RefreshCcw,
  ChevronDown, ChevronUp, Trash2, Download, Link2, Send, ShieldCheck, Copy
} from "lucide-react";

/* === CxC centralizado === */
import { getCxcCliente, subscribeClienteLimiteManual } from "./lib/cxc";
import { getSaleTaxParts } from "./lib/saleTax";
import {
  createTerminalPaymentSession,
  createManualCardCheckout,
  chargeSavedPaymentMethod,
  finalizeTerminalArPayment,
  getSavedPaymentMethods,
  openManualCardCheckout,
  openTerminalCompanion,
  shareManualCardCheckout,
  waitForManualCardCheckout,
  waitForTerminalPayment,
} from "./lib/terminalPayments";

/* === Offline === */
import { guardarPagoOffline, obtenerClientesCache, guardarClientesCache } from "./utils/offlineDB";
import ClientFinancialTimeline from "./components/ClientFinancialTimeline";

/* === Leer desde la vista === */
const CLIENTS_VIEW = "clientes_balance_v2";

/* -------------------- Utilidades -------------------- */
const estadosUSA = [
  "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA",
  "KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ",
  "NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT",
  "VA","WA","WV","WI","WY"
];

// ZIPs más comunes de MA (puedes ampliar libremente)
const ZIP_MA_LOCAL = {
  // Boston y barrios/PO
  "02108": { ciudad: "Boston", estado: "MA" },
  "02109": { ciudad: "Boston", estado: "MA" },
  "02110": { ciudad: "Boston", estado: "MA" },
  "02111": { ciudad: "Boston", estado: "MA" },
  "02113": { ciudad: "Boston", estado: "MA" },
  "02114": { ciudad: "Boston", estado: "MA" },
  "02115": { ciudad: "Boston", estado: "MA" },
  "02116": { ciudad: "Boston", estado: "MA" },
  "02118": { ciudad: "Boston", estado: "MA" },
  "02119": { ciudad: "Roxbury", estado: "MA" },
  "02120": { ciudad: "Mission Hill", estado: "MA" },
  "02121": { ciudad: "Dorchester", estado: "MA" },
  "02122": { ciudad: "Dorchester", estado: "MA" },
  "02124": { ciudad: "Dorchester", estado: "MA" },
  "02125": { ciudad: "Dorchester", estado: "MA" },
  "02126": { ciudad: "Mattapan", estado: "MA" },
  "02127": { ciudad: "South Boston", estado: "MA" },
  "02128": { ciudad: "East Boston", estado: "MA" },
  "02129": { ciudad: "Charlestown", estado: "MA" },
  "02130": { ciudad: "Jamaica Plain", estado: "MA" },
  "02131": { ciudad: "Roslindale", estado: "MA" },
  "02132": { ciudad: "West Roxbury", estado: "MA" },
  "02134": { ciudad: "Allston", estado: "MA" },
  "02135": { ciudad: "Brighton", estado: "MA" },
  "02136": { ciudad: "Hyde Park", estado: "MA" },

  // Cambridge / Somerville / Brookline
  "02138": { ciudad: "Cambridge", estado: "MA" },
  "02139": { ciudad: "Cambridge", estado: "MA" },
  "02140": { ciudad: "Cambridge", estado: "MA" },
  "02141": { ciudad: "Cambridge", estado: "MA" },
  "02142": { ciudad: "Cambridge", estado: "MA" },
  "02143": { ciudad: "Somerville", estado: "MA" },
  "02144": { ciudad: "Somerville", estado: "MA" },
  "02145": { ciudad: "Somerville", estado: "MA" },
  "02445": { ciudad: "Brookline", estado: "MA" },
  "02446": { ciudad: "Brookline", estado: "MA" },

  // North Shore
  "01901": { ciudad: "Lynn", estado: "MA" },
  "01902": { ciudad: "Lynn", estado: "MA" },
  "01905": { ciudad: "Lynn", estado: "MA" },
  "01915": { ciudad: "Beverly", estado: "MA" },
  "01923": { ciudad: "Danvers", estado: "MA" },
  "01930": { ciudad: "Gloucester", estado: "MA" },
  "01940": { ciudad: "Lynnfield", estado: "MA" },
  "01945": { ciudad: "Marblehead", estado: "MA" },
  "01950": { ciudad: "Newburyport", estado: "MA" },
  "01960": { ciudad: "Peabody", estado: "MA" },
  "01970": { ciudad: "Salem", estado: "MA" },
  "01984": { ciudad: "Wenham", estado: "MA" },

  // MetroWest / Middlesex
  "01701": { ciudad: "Framingham", estado: "MA" },
  "01702": { ciudad: "Framingham", estado: "MA" },
  "01760": { ciudad: "Natick", estado: "MA" },
  "01801": { ciudad: "Woburn", estado: "MA" },
  "01810": { ciudad: "Andover", estado: "MA" },
  "01821": { ciudad: "Billerica", estado: "MA" },
  "01824": { ciudad: "Chelmsford", estado: "MA" },
  "01826": { ciudad: "Dracut", estado: "MA" },
  "01844": { ciudad: "Methuen", estado: "MA" },
  "01850": { ciudad: "Lowell", estado: "MA" },
  "01852": { ciudad: "Lowell", estado: "MA" },
  "01854": { ciudad: "Lowell", estado: "MA" },

  // Worcester y centro
  "01602": { ciudad: "Worcester", estado: "MA" },
  "01603": { ciudad: "Worcester", estado: "MA" },
  "01604": { ciudad: "Worcester", estado: "MA" },
  "01545": { ciudad: "Shrewsbury", estado: "MA" },
  "01581": { ciudad: "Westborough", estado: "MA" },

  // South Shore / South Coast
  "02301": { ciudad: "Brockton", estado: "MA" },
  "02302": { ciudad: "Brockton", estado: "MA" },
  "02368": { ciudad: "Randolph", estado: "MA" },
  "02370": { ciudad: "Rockland", estado: "MA" },
  "02375": { ciudad: "Easton", estado: "MA" },
  "02720": { ciudad: "Fall River", estado: "MA" },
  "02740": { ciudad: "New Bedford", estado: "MA" },
  "02780": { ciudad: "Taunton", estado: "MA" },

  // Cape & Islands
  "02601": { ciudad: "Hyannis", estado: "MA" },
  "02641": { ciudad: "Eastham", estado: "MA" },
  "02657": { ciudad: "Provincetown", estado: "MA" },
  "02664": { ciudad: "South Yarmouth", estado: "MA" },
  "02532": { ciudad: "Buzzards Bay", estado: "MA" },
  "02540": { ciudad: "Falmouth", estado: "MA" },
  "02554": { ciudad: "Nantucket", estado: "MA" },

  // Western MA
  "01002": { ciudad: "Amherst", estado: "MA" },
  "01020": { ciudad: "Chicopee", estado: "MA" },
  "01089": { ciudad: "West Springfield", estado: "MA" },
  "01103": { ciudad: "Springfield", estado: "MA" },
  "01201": { ciudad: "Pittsfield", estado: "MA" },
};

// Lookup rápido en el mapa local
function zipToCiudadEstado(zip) {
  return ZIP_MA_LOCAL[zip] || { ciudad: "", estado: "" };
}

// Detecta si un ZIP pertenece a MA (010–027 y 055xx)
function isMA(zip) {
  const s = String(zip || "").replace(/\D/g, "");
  if (s.length !== 5) return false;
  const p = Number(s.slice(0, 3));
  return (p >= 10 && p <= 27) || p === 55;
}

async function lookupZipOnline(zip) {
  // caché simple en localStorage
  try {
    const cacheKey = `zip:${zip}`;
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const obj = JSON.parse(cached);
      if (obj?.ciudad || obj?.estado) return obj;
    }
  } catch {}

  try {
    const res = await fetch(`https://api.zippopotam.us/us/${zip}`);
    if (!res.ok) return null;
    const data = await res.json();
    const place = data?.places?.[0];
    if (!place) return null;
    const out = {
      ciudad: String(place["place name"] || "").trim(),
      estado: String(place["state abbreviation"] || "").trim().toUpperCase(),
    };
    try { localStorage.setItem(`zip:${zip}`, JSON.stringify(out)); } catch {}
    return out;
  } catch {
    return null;
  }
}

// === Helpers numéricos (evitan mostrar "-0.00")
const safe2 = (n) => {
  const x = Math.round(Number(n || 0) * 100) / 100;
  return Math.abs(x) < 0.005 ? 0 : x;
};
const fmtSafe = (n) =>
  `$${safe2(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function chunkArray(arr, size = 80) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

/** ================== HELPERS DIRECCIÓN ================== */
/**
 * Acepta un string de dirección libre (ej: "11 Winthrop Ave, Beverly MA 01915")
 * y devuelve un objeto normalizado {calle, ciudad, estado, zip}.
 */
function parseDireccionString(raw) {
  if (!raw || typeof raw !== "string") {
    return { calle: "", ciudad: "", estado: "", zip: "" };
  }

  // normaliza espacios y comas "raras"
  let s = raw
    .replace(/\s+/g, " ")
    .replace(/\bNone\b/gi, "")
    .replace(/\s+,/g, ",")
    .trim();

  // ZIP (5 o 4 dígitos al final; si tiene 4, asumimos leading zero)
  let zip = "";
  const zipMatch = s.match(/(\d{5}|\d{4})\s*$/);
  if (zipMatch) {
    zip = zipMatch[1];
    if (zip.length === 4) zip = "0" + zip;
    s = s.replace(new RegExp(`[,\\s]*${zipMatch[1]}\\s*$`), "").trim();
  }

  // ESTADO (dos letras al final, con o sin coma)
  let estado = "";
  const stateMatch = s.match(/(?:,|\s)([A-Z]{2})\s*$/i);
  if (stateMatch) {
    estado = (stateMatch[1] || "").toUpperCase();
    s = s.replace(new RegExp(`[,\\s]*${estado}\\s*$`, "i"), "").trim();
  }

  // CALLE / CIUDAD
  let calle = "";
  let ciudad = "";
  if (s.includes(",")) {
    const parts = s.split(",").map(t => t.trim()).filter(Boolean);
    if (parts.length >= 2) {
      ciudad = parts.pop() || "";
      calle = parts.join(", ");
    } else {
      calle = parts[0] || "";
    }
  } else {
    const tokens = s.split(" ").filter(Boolean);
    if (tokens.length >= 2) {
      ciudad = tokens.slice(-1)[0];
      calle  = tokens.slice(0, -1).join(" ");
    } else {
      calle = s;
    }
  }

  // Si tenemos ZIP pero falta ciudad/estado, intenta inferir
  if (zip && (!estado || !ciudad)) {
    const z = zipToCiudadEstado(zip);
    if (!estado && z.estado) estado = z.estado;
    if (!ciudad && z.ciudad) ciudad = z.ciudad;
  }

  return {
    calle: calle.trim(),
    ciudad: ciudad.trim(),
    estado: (estado || "").toUpperCase(),
    zip
  };
}

/**
 * Normaliza cualquier forma de "direccion":
 *  - objeto {calle, ciudad, estado, zip}
 *  - string JSON con esas llaves
 *  - string libre (ej: "11 Winthrop Ave, Beverly MA 01915")
 */
function normalizeDireccion(raw) {
  if (!raw) return { calle: "", ciudad: "", estado: "", zip: "" };

  if (typeof raw === "string") {
    const s = raw.trim();

    // Si parece JSON, intenta parsear como objeto
    if (s.startsWith("{") && s.endsWith("}")) {
      try {
        const o = JSON.parse(s);
        return {
          calle:  o.calle  || "",
          ciudad: o.ciudad || "",
          estado: (o.estado || "").toUpperCase(),
          zip:    o.zip    || "",
        };
      } catch {
        // si falla, cae a parseo de texto libre
      }
    }

    // Texto libre
    return parseDireccionString(s);
  }

  if (typeof raw === "object") {
    return {
      calle:  raw.calle  || "",
      ciudad: raw.ciudad || "",
      estado: (raw.estado || "").toUpperCase(),
      zip:    raw.zip    || "",
    };
  }

  return { calle: "", ciudad: "", estado: "", zip: "" };
}

/**
 * Devuelve un string presentable para UI siempre en formato:
 * "calle, ciudad, estado, zip" o "No address" si no hay datos.
 */
function prettyAddress(raw) {
  const d = normalizeDireccion(raw);
  const parts = [d.calle, d.ciudad, d.estado, d.zip].filter(Boolean);
  return parts.length ? parts.join(", ") : "No address";
}

/** ✅ Formateo en tiempo real y para mostrar sin asteriscos: "(555) 123-4567" */
function formatPhoneForInput(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.startsWith("1") && d.length > 10) d = d.slice(1);
  d = d.slice(0, 10);
  if (d.length === 0) return "";
  if (d.length < 4) return `(${d}`;
  const a = d.slice(0, 3);
  if (d.length < 7) return `(${a}) ${d.slice(3)}`;
  const b = d.slice(3, 6);
  const c = d.slice(6);
  return `(${a}) ${b}-${c}`;
}

// UUID para idempotencia
const makeUUID = () =>
  (globalThis.crypto?.randomUUID?.()) ||
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0, v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

// ⚡ Wrapper OPTIMIZADO para obtener CxC (solo cuando se necesita)
async function safeGetCxc(clienteId) {
  try {
    const info = await getCxcCliente(clienteId);
    if (info) {
      return {
        saldo: Number(info.saldo ?? 0),
        limite: Number(info.limite ?? 0),
        disponible: Number(info.disponible ?? 0),
        limite_manual_aplicado: Boolean(info.limite_manual_aplicado ?? false),
        score: Number(info.score ?? 600),
      };
    }
  } catch (_) {
    if (!clienteId) return null;
    const { data, error } = await supabase
      .from("v_cxc_cliente_detalle")
      .select("saldo, limite_politica, credito_disponible, score_base")
      .eq("cliente_id", clienteId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      saldo: Number(data.saldo ?? 0),
      limite: Number(data.limite_politica ?? 0),
      disponible: Number(data.credito_disponible ?? 0),
      limite_manual_aplicado: false,
      score: Number(data.score_base ?? 600),
    };
  }
  return null;
}

/* ===================================================================
   ======  Mensajes / Recibos (SMS / Email)  =========================
   =================================================================== */

const COMPANY_NAME  = import.meta?.env?.VITE_COMPANY_NAME  || "Tools4CareMovil";
const COMPANY_EMAIL = import.meta?.env?.VITE_COMPANY_EMAIL || "Tools4care@gmail.com";
const EMAIL_MODE = (import.meta?.env?.VITE_EMAIL_MODE || "mailto").toLowerCase();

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

async function createStripeCheckoutSession(amount, description = "Pago de cliente") {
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
        description: String(description || "Pago de cliente").slice(0, 120),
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
  if (!data?.url || !data?.sessionId) {
    throw new Error("Respuesta inválida de create_checkout_session (faltan url/sessionId)");
  }

  return {
    url: data.url,
    sessionId: data.sessionId,
    // Use the branded redirect for QR/share surfaces; Stripe still hosts the
    // secure card form after the redirect.
    shortUrl: `${window.location.origin}/pay/${data.sessionId}`,
  };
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
const fmtCurrency = (n) => fmtSafe(n);
function getCreditNumber(c) { return c?.credito_id || c?.id || "—"; }
function isIOS() {
  const ua = navigator.userAgent || navigator.vendor || "";
  return /iPad|iPhone|iPod|Macintosh/.test(ua);
}

// Desktop browsers (Windows, Linux, and most Mac setups) have no handler for
// the sms: scheme — clicking the link is a silent no-op, not an error, so
// sendSmsIfPossible() would otherwise report "opened: true" as if the text
// had actually gone out. Only attempt the deep link on an actual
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
    a.href = href; a.rel = "noopener"; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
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

  const mailto = buildMailtoUrl(to, subject, text);
  const w = mailto ? window.open(mailto, "_blank") : null;
  if (!w && text) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, via: "mailto-copy" }; // caller shows toast
    } catch {
      return { ok: false, reason: "mailto_failed_and_clipboard_failed" };
    }
  }
  return { ok: true, via: "mailto" };
}
async function askChannel({ hasPhone, hasEmail, confirmFn }) {
  if (!hasPhone && !hasEmail) return null;
  if (hasPhone && !hasEmail) {
    const ok = await confirmFn("Send receipt via SMS?", { confirmLabel: "Send SMS" });
    return ok ? "sms" : null;
  }
  if (!hasPhone && hasEmail) {
    const ok = await confirmFn("Send receipt via Email?", { confirmLabel: "Send Email" });
    return ok ? "email" : null;
  }
  // Both available — default to SMS
  const ok = await confirmFn("Send receipt via SMS?", { confirmLabel: "Send SMS", cancelLabel: "Skip" });
  return ok ? "sms" : null;
}
function composePaymentMessageEN({ clientName, creditNumber, dateStr, amount, prevBalance, newBalance, pointOfSaleName, payments = [], creditScore, creditLimit, availableCredit, storeUrl, companyName }) {
  const lines = [];
  lines.push(`${companyName || COMPANY_NAME} — Payment Receipt`);
  lines.push(`Date: ${dateStr}`);
  if (pointOfSaleName) lines.push(`Point of sale: ${pointOfSaleName}`);
  if (clientName) lines.push(`Customer: ${clientName} (Credit #${creditNumber || "—"})`);
  lines.push("");
  lines.push(`Payment received: ${fmtCurrency(amount)}`);
  if (payments.length > 1) {
    payments.forEach((payment) => lines.push(`  ${payment.method}: ${fmtCurrency(payment.amount)}`));
  }
  lines.push(`Previous balance: ${fmtCurrency(prevBalance)}`);
  lines.push(`*** New balance: ${fmtCurrency(newBalance)} ***`);
  if (Number.isFinite(Number(creditScore))) {
    lines.push("");
    lines.push(`Credit score: ${Number(creditScore)}`);
    lines.push(`Credit limit: ${fmtCurrency(creditLimit)}`);
    lines.push(`Available credit: ${fmtCurrency(availableCredit)}`);
  }
  if (storeUrl) {
    lines.push("");
    lines.push(`We're online! Shop anytime at ${storeUrl}`);
  }
  lines.push("");
  lines.push(`Msg&data rates may apply. Reply STOP to opt out. HELP for help.`);
  return lines.join("\n");
}
async function requestAndSendPaymentReceipt({ client, payload, confirmFn, toastFn }) {
  const hasPhone = !!client?.telefono;
  const hasEmail = !!client?.email;
  if (!hasPhone && !hasEmail) return;

  const wants = await askChannel({ hasPhone, hasEmail, confirmFn });
  if (!wants) return;

  const subject = `${COMPANY_NAME} — Payment ${new Date().toLocaleDateString()}`;
  const text = composePaymentMessageEN(payload);
  const html = text;

  if (wants === "sms") {
    const res = await sendSmsIfPossible({ phone: client.telefono, text });
    if (res?.copied) toastFn?.info("Text copied — open your Messages app and paste.");
  } else if (wants === "email") {
    const res = await sendEmailSmart({ to: client.email, subject, html, text });
    if (res?.via === "mailto-copy") toastFn?.info("Email copied — open your email app and paste.");
  }
}

const TRANSFER_SUBS = [
  { key: "zelle",    label: "Zelle",     color: "bg-purple-600" },
  { key: "cashapp",  label: "Cash App",  color: "bg-green-600"  },
  { key: "venmo",    label: "Venmo",     color: "bg-blue-600"   },
  { key: "applepay", label: "Apple Pay", color: "bg-gray-800"   },
];

function paymentMethodLabel(method, transferMethod, reference) {
  if (method === "Transfer" && transferMethod) {
    return `Transfer - ${TRANSFER_SUBS.find((option) => option.key === transferMethod)?.label || transferMethod}`;
  }
  if (method === "Check" && String(reference || "").trim()) {
    return `Check - ${String(reference).trim()}`;
  }
  return method;
}

/* -------------------- COMPONENTE PRINCIPAL -------------------- */
export default function Clientes() {
  const { puedeEliminarClientes } = usePermisos();
  const { usuario } = useUsuario();
  const { toast, confirm } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  // Tabla
  const [clientes, setClientes] = useState([]);
  const [busqueda, setBusqueda] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalRows, setTotalRows] = useState(0);

  // Totales header (globales)
  const [totales, setTotales] = useState({ totalClients: 0, withDebt: 0, totalOutstanding: 0 });
  const [totalesUpdatedAt, setTotalesUpdatedAt] = useState(null);

  // Detalles / modales
  const [clienteSeleccionado, setClienteSeleccionado] = useState(null);
  const [mostrarStats, setMostrarStats] = useState(false);
  const [mostrarEdicion, setMostrarEdicion] = useState(false);
  const [mostrarAbono, setMostrarAbono] = useState(false);
  const [resumen, setResumen] = useState({ ventas: [], pagos: [], balance: 0, cxc: null, timeline: [], timelineLoading: false });

  const [mensaje, setMensaje] = useState("");
  const [estadoInput, setEstadoInput] = useState("");
  const [estadoOpciones, setEstadoOpciones] = useState(estadosUSA);
  const [isLoading, setIsLoading] = useState(false);
  const [barberias, setBarberias] = useState([]);
  const [shopSuggestionField, setShopSuggestionField] = useState("");

  // Auto-refresh crédito refs
  const focusHandlerRef = useRef(null);
  const intervalRef = useRef(null);
  const realtimeUnsubRef = useRef(null);

  // --- Formulario ---
  const [form, setForm] = useState({
    nombre: "",
    telefono: "",
    email: "",
    negocio: "",
    barberia_id: null,
    direccion: { calle: "", ciudad: "", estado: "", zip: "" },
    notas: "",
  });

  useEffect(() => {
    if (!mostrarEdicion) return;
    let active = true;
    supabase
      .from("barberias")
      .select("id,nombre,direccion")
      .order("nombre")
      .then(({ data }) => { if (active) setBarberias(data || []); });
    return () => { active = false; };
  }, [mostrarEdicion]);

  const shopNameSuggestions = useMemo(() => {
    const term = String(form.negocio || "").trim().toLowerCase();
    if (!term) return barberias.slice(0, 8);
    return barberias.filter((shop) => shop.nombre?.toLowerCase().includes(term)).slice(0, 8);
  }, [barberias, form.negocio]);

  const shopAddressSuggestions = useMemo(() => {
    const term = String(form.direccion?.calle || "").trim().toLowerCase();
    if (!term) return [];
    return barberias.filter((shop) =>
      String(shop.direccion || "").toLowerCase().includes(term)
    ).slice(0, 8);
  }, [barberias, form.direccion?.calle]);

  // Ref para buscar con atajo
  const searchRef = useRef(null);
  const searchShellRef = useRef(null);
  const [hl, setHl] = useState(-1);
  useEffect(() => setHl(-1), [clientes]);
  useEffect(() => {
    if (hl >= 0) document.getElementById(`cliente-row-${hl}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [hl]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true });
      if (window.innerWidth < 768) {
        searchShellRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  /* -------------------- Debounce búsqueda -------------------- */
  useEffect(() => {
    const t = setTimeout(
      () => setDebounced(busqueda.trim()),
      isPhoneLikeSearch(busqueda) ? 45 : 220
    );
    return () => clearTimeout(t);
  }, [busqueda]);

  /* -------------------- Totales globales (cards) -------------------- */
  async function cargarTotales() {
    // One server-side aggregate avoids three view scans and downloading all
    // balances to the browser. Keep a fallback for older deployments.
    const { data: aggregate, error: aggregateError } = await supabase.rpc("get_clientes_balance_totals");
    const row = Array.isArray(aggregate) ? aggregate[0] : aggregate;
    if (!aggregateError && row) {
      setTotales({ totalClients: Number(row.total_clients || 0), withDebt: Number(row.clients_with_debt || 0), totalOutstanding: Number(row.total_outstanding || 0) });
      setTotalesUpdatedAt(new Date());
      return;
    }
    const [{ count: totalClients }, { count: withDebt }, { data: saldosRows }] = await Promise.all([
      supabase.from(CLIENTS_VIEW).select("*", { count: "exact", head: true }),
      supabase.from(CLIENTS_VIEW).select("*", { count: "exact", head: true }).gt("balance", 0),
      supabase.from(CLIENTS_VIEW).select("balance"),
    ]);
    setTotales({ totalClients: totalClients || 0, withDebt: withDebt || 0, totalOutstanding: (saldosRows || []).reduce((s, r) => s + Math.max(0, Number(r.balance || 0)), 0) });
    setTotalesUpdatedAt(new Date());
  }

/* ⚡ OPTIMIZADO: Cargar página CON búsqueda completa de dirección */
const fetchPage = async (opts = {}) => {
  const { p = page, ps = pageSize, q = debounced } = opts;
  setIsLoading(true);
  setMensaje("");

  // ── MODO OFFLINE: usar caché local ────────────────────────
  if (!navigator.onLine) {
    const cached = await obtenerClientesCache();
    if (cached.length > 0) {
      let resultados = cached;
      if (q) {
        resultados = filterClientsLocal(cached, q, cached.length);
      }
      const from = (p - 1) * ps;
      setClientes(resultados.slice(from, from + ps));
      setTotalRows(resultados.length);
    } else {
      setMensaje("📵 Offline — no cached clients found.");
    }
    setIsLoading(false);
    return;
  }

  const from = (p - 1) * ps;
  const to = from + ps - 1;
  const qDigits = clientDigits(q);
  const phoneLike = isPhoneLikeSearch(q);

  let query = supabase
    .from(CLIENTS_VIEW)
    .select("*", { count: "exact" })
    .order("nombre", { ascending: true });

  if (q) {
    const like = `%${q}%`;
    const phoneVariants = phoneSearchVariants(q);
    const strictPhoneSearch = phoneLike && qDigits.length >= 7;

    // 🔍 BÚSQUEDA COMPLETA: Nombre, Email, Negocio, Teléfono, Dirección
    const textFilters = [
      `nombre.ilike.${like}`,
      `email.ilike.${like}`,
      `negocio.ilike.${like}`,
      `telefono.ilike.${like}`,
      `direccion.ilike.${like}`,     // ✅ Dirección completa
      `dir_calle.ilike.${like}`,     // ✅ Calle
      `dir_ciudad.ilike.${like}`,    // ✅ Ciudad
      `dir_estado.ilike.${like}`,    // ✅ Estado
      `dir_zip.ilike.${like}`,       // ✅ ZIP
    ];
    const phoneFilters = [];

    // 🔍 Búsqueda por dígitos de teléfono (si hay al menos 3 dígitos)
    if (qDigits.length >= 3) {
      const likeDigits = `%${qDigits}%`;
      phoneFilters.push(
        ...(phoneLike ? phoneVariants.flatMap((v) => [
          `tel_norm.ilike.${clientDigits(v)}%`,
          `tel_norm.ilike.%${clientDigits(v)}%`,
        ]) : []),
        `tel_norm.ilike.${likeDigits}`,
        `tel_norm.ilike.%1${qDigits}%`
      );
    }

    const filtros = strictPhoneSearch ? phoneFilters : [...textFilters, `telefono.ilike.${like}`, ...phoneFilters];
    query = query.or(filtros.join(","));
  }

  query = query.range(q ? 0 : from, q ? Math.max(to, phoneLike ? 99 : to) : to);

  const { data, error, count } = await query;
  if (error) {
    setMensaje("Error loading clients");
    setIsLoading(false);
    return;
  }

  const rows = data || [];
  const orderedRows = q ? filterClientsLocal(rows, q, rows.length).slice(from, to + 1) : rows;
  setClientes(orderedRows);
  setTotalRows(count || 0);
  setIsLoading(false);

  // ── Guardar en caché (solo primera página sin búsqueda) ──
  if (!q && p === 1 && data?.length > 0) {
    // Guardamos también en background para no bloquear
    setTimeout(() => guardarClientesCache(data), 0);
  }
};

  useEffect(() => {
    fetchPage({ p: 1, ps: pageSize, q: debounced });
    setPage(1);
  }, [debounced, pageSize]);

  useEffect(() => {
    fetchPage({ p: page, ps: pageSize, q: debounced });
  }, [page]);

  useEffect(() => { cargarTotales(); }, []);

  // ── Auto-refresh cuando el sync completa con ventas/pagos offline ──
  const { onSyncComplete } = useSyncGlobal();
  useEffect(() => {
    const unsub = onSyncComplete(({ ventasSubidas, pagosSubidos }) => {
      if (ventasSubidas > 0 || pagosSubidos > 0) {
        console.log('🔄 [Clientes] Sync completó — refrescando lista y saldos...');
        fetchPage({ p: 1, ps: pageSize, q: debounced });
        cargarTotales();
      }
    });
    return unsub;
  }, [onSyncComplete, pageSize, debounced]);

  useEffect(() => {
    if (location.pathname.endsWith("/clientes/nuevo")) {
      abrirNuevoCliente();
    } else {
      setMostrarEdicion(false);
    }
  }, [location.pathname]);

  function abrirNuevoCliente() {
    setForm({
      nombre: "",
      telefono: "",
      email: "",
      negocio: "",
      barberia_id: null,
      direccion: { calle: "", ciudad: "", estado: "", zip: "" },
    });
    setEstadoInput("");
    setEstadoOpciones(estadosUSA);
    setClienteSeleccionado(null);
    setMostrarEdicion(true);
    setMensaje("");
  }

  // Atajo local: ⌘/Ctrl+N (nuevo). ⌘/Ctrl+K pertenece al buscador global.
  useEffect(() => {
    const handler = (e) => {
      const key = (e.key || "").toLowerCase();
      const meta = e.metaKey || e.ctrlKey;
      if (!meta) return;
      if (key === "n") {
        e.preventDefault();
        abrirNuevoCliente();
        navigate("/clientes/nuevo");
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  /** Helper: open client detail with notas fetched from the real table */
  async function abrirDetalleCliente(cArg, dArg) {
    const base = dArg ? { ...cArg, direccion: dArg } : cArg;
    let notas = base?.notas || "";
    if (base?.id && !notas) {
      try {
        const { data } = await supabase
          .from("clientes")
          .select("notas")
          .eq("id", base.id)
          .maybeSingle();
        notas = data?.notas || "";
      } catch (_) { /* keep empty */ }
    }
    setClienteSeleccionado({ ...base, notas });
    setMostrarStats(true);
  }

  useEffect(() => {
    const clientId = new URLSearchParams(location.search).get("client");
    if (!clientId) return;

    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("clientes")
        .select("*")
        .eq("id", clientId)
        .maybeSingle();
      if (!cancelled && !error && data) await abrirDetalleCliente(data);
      if (!cancelled && (error || !data)) toast.warning("Customer could not be opened.");
    })();

    return () => { cancelled = true; };
  }, [location.search]);

  /** ================== EDITAR CLIENTE ================== */
  async function handleEditCliente(cArg) {
    const c = cArg || clienteSeleccionado;
    if (!c) return;

    let direccion = { calle: "", ciudad: "", estado: "", zip: "" };
    const raw = c?.direccion;

    if (typeof raw === "string" && raw) {
      direccion = parseDireccionString(raw);
    } else if (raw && typeof raw === "object") {
      direccion = {
        calle: raw.calle || "",
        ciudad: raw.ciudad || "",
        estado: (raw.estado || "").toUpperCase(),
        zip: raw.zip || ""
      };
      if (direccion.zip && (!direccion.estado || !direccion.ciudad)) {
        const z = zipToCiudadEstado(direccion.zip);
        if (!direccion.estado && z.estado) direccion.estado = z.estado;
        if (!direccion.ciudad && z.ciudad) direccion.ciudad = z.ciudad;
      }
    } else if (typeof raw === "string") {
      direccion = { calle: raw || "", ciudad: "", estado: "", zip: "" };
    }

    const telFmt = formatPhoneForInput(c?.telefono ?? c?.phone ?? "");

    // notas is not in the clientes_balance_v2 view — fetch directly from clientes table
    let notas = c?.notas || "";
    if (c?.id && !c?.notas) {
      try {
        const { data: notasData } = await supabase
          .from("clientes")
          .select("notas")
          .eq("id", c.id)
          .maybeSingle();
        notas = notasData?.notas || "";
      } catch (_) { /* fallback to empty */ }
    }

    setForm({
      nombre:  c?.nombre  || "",
      telefono: telFmt     || "",
      email:   c?.email    || "",
      negocio: c?.negocio  || "",
      barberia_id: c?.barberia_id || null,
      direccion,
      notas,
    });

    const estadoUpper = (direccion.estado || "").toUpperCase();
    setEstadoInput(estadoUpper);
    const filtradas = estadosUSA.filter(s => s.startsWith(estadoUpper));
    setEstadoOpciones(filtradas.length ? filtradas : estadosUSA);

    setClienteSeleccionado({ ...c, direccion });
    setMostrarEdicion(true);
    setMensaje("");
  }

  function handleChange(e) {
    const { name, value } = e.target;

    // Teléfono → formateo en vivo
    if (name === "telefono") {
      const pretty = formatPhoneForInput(value);
      setForm((f) => ({ ...f, telefono: pretty }));
      return;
    }

    // Campos de dirección
    if (["calle", "ciudad", "estado", "zip"].includes(name)) {
      setForm((f) => {
        const dir = { ...(f.direccion || { calle: "", ciudad: "", estado: "", zip: "" }) };
        const v = value ?? "";

        // STATE: siempre 2 letras mayúsculas + afinamos datalist
        if (name === "estado") {
          dir.estado = v.toUpperCase().slice(0, 2);
          setEstadoInput(dir.estado);
          setEstadoOpciones(estadosUSA.filter((s) => s.startsWith(dir.estado)));
          return { ...f, direccion: dir, barberia_id: name === "calle" ? null : f.barberia_id };
        }

        // ZIP: al tener 5 dígitos → fija estado/ciudad usando mapa local y lookup online
        if (name === "zip") {
          const zip = String(v).replace(/\D/g, "").slice(0, 5);
          dir.zip = zip;

          if (zip.length === 5) {
            // Si corresponde a Massachusetts, fija MA
            if (isMA(zip)) {
              dir.estado = "MA";
              setEstadoInput("MA");
              setEstadoOpciones(estadosUSA.filter((s) => s.startsWith("MA")));
            }

            // 1) Mapa local (siempre pisamos para reflejar el ZIP nuevo)
            const local = zipToCiudadEstado(zip);
            if (local.ciudad || local.estado) {
              dir.ciudad = local.ciudad || "";
              dir.estado = (local.estado || dir.estado || "").toUpperCase();
              setEstadoInput(dir.estado);
              setEstadoOpciones(estadosUSA.filter((s) => s.startsWith(dir.estado)));
            }

            // 2) Lookup online (también pisa, pero cuidamos carreras si el ZIP cambió)
            lookupZipOnline(zip).then((z) => {
              if (!z) return;
              setForm((f2) => {
                const cur = f2.direccion || {};
                if ((cur.zip || "") !== zip) return f2; // el usuario cambió el ZIP mientras llegaba la respuesta

                const next = {
                  ...cur,
                  ciudad: z.ciudad || cur.ciudad || "",
                  estado: (z.estado || cur.estado || "").toUpperCase(),
                };
                setEstadoInput(next.estado);
                setEstadoOpciones(estadosUSA.filter((s) => s.startsWith(next.estado)));
                return { ...f2, direccion: next };
              });
            });
          }
        }

        // Calle / Ciudad normales
        dir[name] = v;
        return { ...f, direccion: dir, barberia_id: name === "calle" ? null : f.barberia_id };
      });
      return;
    }

    // Resto de campos
    if (name === "nombre" || name === "negocio") {
      setForm((f) => ({
        ...f,
        [name]: String(value ?? "").toLocaleUpperCase(),
        ...(name === "negocio" ? { barberia_id: null } : {}),
      }));
      return;
    }
    setForm((f) => ({ ...f, [name]: value ?? "", ...(name === "negocio" ? { barberia_id: null } : {}) }));
  }

  function selectBarbershop(shop) {
    const address = normalizeDireccion(shop.direccion);
    setForm((current) => ({
      ...current,
      negocio: shop.nombre || "",
      barberia_id: shop.id,
      direccion: address,
    }));
    const state = (address.estado || "").toUpperCase();
    setEstadoInput(state);
    setEstadoOpciones(estadosUSA.filter((item) => item.startsWith(state)));
    setShopSuggestionField("");
  }

  async function handleGuardar(e) {
    e.preventDefault();
    setIsLoading(true);
    if (!form.nombre) {
      setMensaje("Full name is required");
      setIsLoading(false);
      return;
    }

    // --- Normalización de teléfono y email (GUARDADO NO CAMBIA) ---
    const phoneDigits = String(form.telefono || "").replace(/\D/g, "");
    const telefonoFinal =
      phoneDigits.length === 0
        ? ""
        : phoneDigits.length === 10
        ? `+1${phoneDigits}`
        : `+${phoneDigits}`;
    const emailFinal = String(form.email || "").trim();

    const normalizedAddress = {
      ...(form.direccion || {}),
      // Street and city are human-facing; state remains uppercase and ZIP is
      // numeric as enforced by the form controls.
      calle: titleCaseWords(form.direccion?.calle),
      ciudad: titleCaseWords(form.direccion?.ciudad),
      estado: String(form.direccion?.estado || "").toUpperCase(),
      zip: String(form.direccion?.zip || "").trim(),
    };
    const direccionFinal = serializeCanonicalAddress(normalizedAddress);

    const payload = {
      nombre: titleCaseWords(form.nombre).toLocaleUpperCase(),
      telefono: telefonoFinal,
      email: emailFinal,
      negocio: titleCaseWords(form.negocio).toLocaleUpperCase(),
      barberia_id: form.barberia_id || null,
      direccion: direccionFinal,
      notas: (form.notas || "").trim(),
    };

    if (!clienteSeleccionado) {
      const { error } = await supabase.from("clientes").insert([payload]);
      if (error) setMensaje("Error saving: " + error.message);
      else {
        setMensaje("Client saved successfully");
        setMostrarEdicion(false);
        navigate("/clientes");
        await fetchPage({ p: 1, ps: pageSize, q: debounced });
        await cargarTotales();
      }
    } else {
      const { error } = await supabase.from("clientes").update(payload).eq("id", clienteSeleccionado.id);
      if (error) setMensaje("Error editing: " + error.message);
      else {
        setMensaje("Changes saved successfully");
        setMostrarEdicion(false);
        navigate("/clientes");
        await fetchPage({ p: page, ps: pageSize, q: debounced });
      }
    }
    setIsLoading(false);
  }

  async function handleEliminar(cliente) {
    if (!cliente) return;
    const ok = await confirm("Delete this client?", { confirmLabel: "Delete", danger: true });
    if (!ok) return;
    setIsLoading(true);
    const { error } = await supabase.from("clientes").delete().eq("id", cliente.id);
    if (error) setMensaje("Error deleting: " + error.message);
    else {
      setMensaje("Client deleted");
      setMostrarStats(false);
      setClienteSeleccionado(null);
      const lastPage = Math.max(1, Math.ceil((totalRows - 1) / pageSize));
      const newPage = Math.min(page, lastPage);
      setPage(newPage);
      await fetchPage({ p: newPage, ps: pageSize, q: debounced });
      await cargarTotales();
    }
    setIsLoading(false);
  }

  // ---------- Auto-refresh de crédito ----------
  const refreshCreditoActivo = useMemo(() => {
    return async () => {
      if (!clienteSeleccionado?.id) return;
      const info = await safeGetCxc(clienteSeleccionado.id);
      if (info) {
        setResumen((r) => ({ ...r, balance: info.saldo, cxc: info }));
      }
    };
  }, [clienteSeleccionado?.id]);

  useEffect(() => {
    if (!clienteSeleccionado?.id) return;
    (async () => { await refreshCreditoActivo(); })();
  }, [clienteSeleccionado?.id, refreshCreditoActivo]);

  useEffect(() => {
    focusHandlerRef.current = async () => { await refreshCreditoActivo(); };
    const handler = () => focusHandlerRef.current && focusHandlerRef.current();
    window.addEventListener("focus", handler);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") handler();
    });
    return () => {
      window.removeEventListener("focus", handler);
    };
  }, [refreshCreditoActivo]);

  useEffect(() => {
    intervalRef.current = setInterval(() => {
      refreshCreditoActivo();
    }, 20000);
    return () => clearInterval(intervalRef.current);
  }, [refreshCreditoActivo]);

  useEffect(() => {
    if (realtimeUnsubRef.current) {
      realtimeUnsubRef.current.unsubscribe?.();
      realtimeUnsubRef.current = null;
    }
    if (!clienteSeleccionado?.id) return;

    try {
      const sub = subscribeClienteLimiteManual(clienteSeleccionado.id, async () => {
        await refreshCreditoActivo();
      });
      realtimeUnsubRef.current = sub;
    } catch {
      const channel = supabase
        .channel(`clientes-limite-manual-${clienteSeleccionado.id}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "clientes", filter: `id=eq.${clienteSeleccionado.id}` },
          async () => { await refreshCreditoActivo(); }
        )
        .subscribe();
      realtimeUnsubRef.current = channel;
    }

    return () => {
      if (realtimeUnsubRef.current) {
        realtimeUnsubRef.current.unsubscribe?.();
        try { supabase.removeChannel?.(realtimeUnsubRef.current); } catch {}
        realtimeUnsubRef.current = null;
      }
    };
  }, [clienteSeleccionado?.id, refreshCreditoActivo]);

  useEffect(() => {
    async function cargarResumen() {
      if (!clienteSeleccionado) {
        setResumen({ ventas: [], pagos: [], productosComprados: [], balance: 0, cxc: null, timeline: [], timelineLoading: false });
        return;
      }
      setResumen((prev) => ({ ...prev, timelineLoading: true }));
      const [ventasRes, pagosRes, ledgerRes, cxcInfo] = await Promise.all([
        supabase.from("ventas").select("id, fecha, created_at, total_venta, total, total_pagado, estado_pago, tipo, numero_factura, venta_origen_id, pago").eq("cliente_id", clienteSeleccionado.id),
        supabase.from("pagos").select("id, fecha_pago, monto, metodo_pago").eq("cliente_id", clienteSeleccionado.id),
        supabase
          .from("v_financial_ledger")
          .select("entry_key,occurred_at,business_date,event_type,payment_method,amount,direction,affects_cash,affects_ar,description,source_table,source_id,metadata")
          .eq("cliente_id", clienteSeleccionado.id)
          .order("occurred_at", { ascending: false })
          .limit(1000),
        safeGetCxc(clienteSeleccionado.id),
      ]);
      const ventas = ventasRes.data || [];
      const pagos = pagosRes.data || [];
      let productosComprados = [];
      const ventaIds = ventas
        .filter((sale) => (sale.tipo || "venta") !== "devolucion")
        .map((sale) => sale.id)
        .filter(Boolean);
      for (const group of chunkArray(ventaIds, 80)) {
        const { data: detalleRows } = await supabase
          .from("detalle_ventas")
          .select("venta_id, cantidad, precio_unitario, subtotal, productos:producto_id(nombre, costo)")
          .in("venta_id", group);
        productosComprados.push(...(detalleRows || []));
      }
      const balanceCxC = cxcInfo ? cxcInfo.saldo : 0;
      const purchaseRecords = ventas
        .filter((sale) => (sale.tipo || "venta") !== "devolucion")
        .map((sale) => ({
          entry_key: `purchase:${sale.id}`,
          occurred_at: sale.fecha || sale.created_at,
          business_date: String(sale.fecha || sale.created_at || "").slice(0, 10),
          event_type: "purchase_record",
          payment_method: null,
          amount: Number(sale.total_venta ?? sale.total ?? 0),
          direction: "record",
          affects_cash: false,
          affects_ar: false,
          description: sale.numero_factura ? `Invoice ${sale.numero_factura}` : `Invoice #${sale.id.slice(0, 8)}`,
          source_table: "ventas",
          source_id: sale.id,
          metadata: { status: sale.estado_pago, paid: Number(sale.total_pagado || 0) },
        }));
      const ledger = [...(ledgerRes.data || []), ...purchaseRecords]
        .sort((a, b) => new Date(b.occurred_at || 0) - new Date(a.occurred_at || 0));
      let runningBalance = Number(balanceCxC || 0);
      const withBalances = ledger.map((entry) => {
        if (!entry.affects_ar) return entry;
        const balanceAfter = safe2(runningBalance);
        const balanceBefore = safe2(balanceAfter - Number(entry.amount || 0));
        runningBalance = balanceBefore;
        return { ...entry, balance_before: balanceBefore, balance_after: balanceAfter };
      });
      setResumen({
        ventas,
        pagos,
        productosComprados,
        balance: balanceCxC,
        cxc: cxcInfo,
        timeline: withBalances,
        timelineLoading: false,
      });
    }
    if (clienteSeleccionado && (mostrarStats || mostrarEdicion || mostrarAbono)) cargarResumen();
  }, [clienteSeleccionado, mostrarStats, mostrarEdicion, mostrarAbono]);

  const pageCount = useMemo(() => Math.max(1, Math.ceil(totalRows / pageSize)), [totalRows, pageSize]);

  /* -------------------- PDF helper -------------------- */
  // Totals are tax-inclusive (getSaleTaxParts reads the tax actually stored
  // with each sale) and net returns against sales, but the statement itself
  // only shows one number per month/lifetime — no subtotal/tax breakdown.
  async function generatePDF(range) {
    if (!clienteSeleccionado) return;
    const { jsPDF, autoTable } = await loadPdfLibs();
    const doc = new jsPDF();
    const brand = usuario?.tenant_id ? await resolveTenantBrand(usuario.tenant_id) : null;
    const businessName = brand?.nombre || "Tools4Care";
    const businessAddress = brand?.direccion || "108 Lafayette St, Salem, MA 01970";
    const businessPhone = brand?.telefono || "(978) 594-1624";

    const ventasInRange = (resumen.ventas || []).filter((v) => {
      if (!range?.start && !range?.end) return true;
      const f = v.fecha || "";
      return (!range.start || f >= range.start) && (!range.end || f <= range.end);
    });

    const comprasPorMes = {};
    ventasInRange.forEach((v) => {
      if (!v.fecha) return;
      const mes = v.fecha.slice(0, 7);
      const sign = (v.tipo || "venta") === "devolucion" ? -1 : 1;
      comprasPorMes[mes] = (comprasPorMes[mes] || 0) + sign * getSaleTaxParts(v).grand;
    });
    const totalForRange = Object.values(comprasPorMes).reduce((a, b) => a + b, 0);
    const rangeLabel = range?.label || "Lifetime";

    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.text(businessName, 14, 20);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.text(businessAddress, 14, 27);
    doc.text(`Phone: ${businessPhone}`, 14, 34);
    doc.setLineWidth(0.5);
    doc.line(14, 38, 196, 38);

    doc.setFontSize(16);
    doc.setFont("helvetica", "bold");
    doc.text("Barber Expense Statement", 14, 47);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text("Summary of business purchases for expense / tax record-keeping purposes (e.g. IRS filing).", 14, 53);
    doc.setTextColor(0);
    doc.setLineWidth(0.5);
    doc.line(14, 58, 196, 58);

    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Client Information", 14, 66);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Full Name: ${clienteSeleccionado.nombre || ""}`, 14, 73);
    doc.text(`Business Name: ${clienteSeleccionado.negocio || ""}`, 14, 79);
    const dirTxt = prettyAddress(clienteSeleccionado.direccion);
    doc.text(`Address: ${dirTxt}`, 14, 85);
    doc.text(`Phone: ${formatPhoneForInput(clienteSeleccionado.telefono) || ""}`, 14, 91);

    const todayStr = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
    doc.text(`Statement date: ${todayStr}`, 140, 73);
    doc.text(`Report period: ${rangeLabel}`, 140, 79);

    doc.setLineWidth(0.5);
    doc.line(14, 96, 196, 96);

    autoTable(doc, {
      startY: 102,
      head: [["Summary", "Amount"]],
      body: [[`Total (${rangeLabel})`, fmtSafe(totalForRange)]],
      theme: "grid",
      styles: { fontSize: 11 },
      headStyles: { fillColor: [25, 118, 210] },
      bodyStyles: { fontStyle: "bold" },
    });

    const monthlyRows = Object.entries(comprasPorMes)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([mes, total]) => {
        const [y, mo] = mes.split("-").map(Number);
        const label = new Date(y, mo - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
        return [label, fmtSafe(total)];
      });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY + 8,
      head: [["Month", "Total"]],
      body: monthlyRows,
      theme: "grid",
      styles: { fontSize: 10 },
      headStyles: { fillColor: [25, 118, 210] },
    });

    const finalY = doc.lastAutoTable.finalY || 110;
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(
      "This statement is provided for your records and does not constitute tax advice. Please consult your accountant or tax professional.",
      14, finalY + 10, { maxWidth: 182 }
    );

    doc.save(`BarberExpenseStatement_${clienteSeleccionado.nombre || "Client"}.pdf`);
  }

  /* -------------------- UI -------------------- */
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 dark:from-slate-900 dark:via-slate-900 dark:to-slate-900">
      <div className="max-w-7xl mx-auto px-2.5 py-3 sm:px-6 sm:py-6">
        <section
          ref={searchShellRef}
          aria-labelledby="customer-search-title"
          className="mb-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-lg dark:border-slate-700 dark:bg-slate-800 sm:mb-5 sm:p-5"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1
                id="customer-search-title"
                className="truncate text-xl font-black text-slate-950 dark:text-white sm:text-2xl"
              >
                Customers
              </h1>
              <p className="mt-0.5 hidden text-xs text-slate-500 dark:text-slate-400 sm:block">
                Find an account, review its balance or record a payment.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {clienteSeleccionado?.id && (
                <button
                  onClick={() => safeGetCxc(clienteSeleccionado.id).then(info => {
                    if (info) {
                      setResumen(r => ({ ...r, balance: info.saldo, cxc: info }));
                      setMensaje("Credit refreshed");
                      setTimeout(() => setMensaje(""), 1200);
                    }
                  })}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-200 bg-white text-blue-700 transition-colors hover:border-blue-400 hover:bg-blue-50"
                  title="Refresh credit"
                  aria-label="Refresh selected customer credit"
                >
                  <RefreshCcw size={18} />
                </button>
              )}
              <button
                onClick={() => { abrirNuevoCliente(); navigate("/clientes/nuevo"); }}
                className="flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 text-sm font-black text-white shadow-md transition-all hover:from-blue-700 hover:to-indigo-700 hover:shadow-lg sm:px-5"
                title="New Client (⌘/Ctrl+N)"
              >
                <Plus size={18} />
                <span>New customer</span>
              </button>
            </div>
          </div>

          <div className="mb-2 flex items-end justify-between gap-3 px-0.5">
            <div>
              <label htmlFor="customer-management-search" className="block text-sm font-black text-slate-800 dark:text-slate-100">
                Find a customer
              </label>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Search by name, phone, email, business or address.
              </p>
            </div>
            <span className="hidden text-[11px] font-semibold text-blue-600 sm:block">Start typing to filter</span>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-blue-500" size={21} />
            <input
              ref={searchRef}
              id="customer-management-search"
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoFocus
              aria-label="Find a customer"
              className="min-h-14 w-full rounded-xl border-2 border-slate-300 bg-white py-3.5 pl-12 pr-12 text-base font-semibold text-slate-950 shadow-sm outline-none transition-all placeholder:font-normal placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 sm:text-lg"
              placeholder="Name, phone, email or business…"
              value={busqueda}
              onChange={e => setBusqueda(e.target.value ?? "")}
              onFocus={() => {
                window.requestAnimationFrame(() => {
                  searchShellRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
                });
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHl((i) => Math.min(i < 0 ? 0 : i + 1, clientes.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHl((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const target = hl >= 0 ? clientes[hl] : clientes[0];
                  if (target) abrirDetalleCliente(target, target.direccion);
                } else if (e.key === "Escape") {
                  setBusqueda("");
                  setHl(-1);
                }
              }}
              title="Focus Search (⌘/Ctrl+K)"
            />
            {busqueda && (
              <button
                type="button"
                onClick={() => {
                  setBusqueda("");
                  setHl(-1);
                  searchRef.current?.focus();
                }}
                aria-label="Clear customer search"
                className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-100 text-lg font-bold text-slate-500 transition-colors hover:bg-slate-200"
              >
                ×
              </button>
            )}
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-blue-100 bg-blue-50 px-3 py-2.5">
              <div className="text-[9px] font-black uppercase tracking-wide text-blue-600 sm:text-[10px]">Customers</div>
              <div className="mt-0.5 text-lg font-black text-blue-800 sm:text-xl">{totales.totalClients}</div>
            </div>
            <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2.5">
              <div className="text-[9px] font-black uppercase tracking-wide text-amber-700 sm:text-[10px]">With debt</div>
              <div className="mt-0.5 text-lg font-black text-amber-800 sm:text-xl">{totales.withDebt}</div>
            </div>
            <div className="min-w-0 rounded-xl border border-rose-100 bg-rose-50 px-3 py-2.5">
              <div className="text-[9px] font-black uppercase tracking-wide text-rose-600 sm:text-[10px]">Outstanding debt</div>
              <div className="mt-0.5 truncate text-base font-black text-rose-700 sm:text-xl">
                {fmtSafe(totales.totalOutstanding)}
              </div>
              <div className="mt-0.5 text-[9px] font-medium text-rose-500" title="Sum of current positive customer balances">
                Current balances{totalesUpdatedAt ? ` · ${totalesUpdatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}
              </div>
            </div>
          </div>
        </section>

        {/* Main card */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-800">

          {/* Loading */}
          {isLoading && (
            <div className="flex justify-center items-center py-16">
              <div className="relative">
                <div className="w-16 h-16 border-8 border-blue-200 rounded-full"></div>
                <div className="w-16 h-16 border-8 border-blue-600 border-t-transparent rounded-full animate-spin absolute top-0 left-0"></div>
              </div>
            </div>
          )}

          {/* Table */}
          {!isLoading && (
            <>
              {/* Mobile View - Cards */}
              <div className="space-y-2 p-2.5 md:hidden">
                <div className="flex items-center justify-between gap-3 px-1 py-1 text-[11px] font-semibold text-slate-500">
                  <span>{busqueda.trim() ? `${clientes.length} matching customers` : "Customer list"}</span>
                  <span>Tap for details</span>
                </div>
                {clientes.map((c, idx) => {
                  // Dirección: aceptar string u objeto
                  const dRaw = c.direccion;
                  let dObj = null;
                  if (typeof dRaw === "string" && dRaw) {
                    try { dObj = JSON.parse(dRaw); } catch { dObj = null; }
                  } else if (dRaw && typeof dRaw === "object") {
                    dObj = dRaw;
                  }
                  const d = dObj || { calle: "", ciudad: "", estado: "", zip: "" };

                  const saldo = Number(c.balance || 0);

                  return (
                    <div
                      id={`cliente-row-${idx}`}
                      key={c.id}
                      className={`cursor-pointer rounded-xl border bg-white p-3 shadow-sm transition-all active:scale-[0.99] ${
                        idx === hl ? "border-blue-500 ring-2 ring-blue-200" : "border-slate-200"
                      }`}
                      onClick={() => abrirDetalleCliente(c, dObj ? d : dRaw)}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                            <User size={18} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <h3 className="truncate text-sm font-black text-slate-900">{c.nombre}</h3>
                              {c.client_number != null && (
                                <span className="shrink-0 text-[11px] font-bold text-slate-400">#{c.client_number}</span>
                              )}
                            </div>
                            {c.negocio && (
                              <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-500">
                                <Building2 size={12} />
                                {c.negocio}
                              </p>
                            )}
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                              {c.telefono && (
                                <span className="flex items-center gap-1">
                                  <Phone size={12} />
                                  {formatPhoneForInput(c.telefono)}
                                </span>
                              )}
                              {c.email && (
                                <span className="max-w-[180px] truncate">{c.email}</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-black ${
                            safe2(saldo) > 0
                              ? "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
                              : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                          }`}
                        >
                          {safe2(saldo) > 0 ? fmtSafe(saldo) : "No balance"}
                        </span>
                      </div>

                      {safe2(saldo) > 0 && (
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            const info = await safeGetCxc(c.id);
                            setClienteSeleccionado({ ...c, direccion: dObj ? d : dRaw });
                            setResumen((r) => ({ ...r, balance: info ? info.saldo : saldo, cxc: info || null }));
                            setMostrarAbono(true);
                          }}
                          className="mt-2.5 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-black text-white shadow-sm transition-colors hover:bg-emerald-700"
                        >
                          <DollarSign size={14} />
                          Record payment
                        </button>
                      )}
                    </div>
                  );
                })}
                {clientes.length === 0 && (
                  <div className="text-center py-12">
                    <div className="bg-gradient-to-br from-gray-100 to-gray-200 rounded-full p-4 w-20 h-20 mx-auto mb-4 flex items-center justify-center shadow-inner">
                      <Search className="text-gray-400" size={32} />
                    </div>
                    <p className="text-gray-700 font-bold text-lg mb-1">No clients found</p>
                    <p className="text-gray-500 text-sm">Try adjusting your search criteria</p>
                  </div>
                )}
              </div>

              {/* Desktop View - Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gradient-to-r from-gray-50 to-blue-50 dark:from-slate-900 dark:to-slate-900 border-b-2 border-gray-200 dark:border-slate-700">
                    <tr>
                      <th className="px-6 py-4 text-left text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wider">Client Info</th>
                      <th className="px-6 py-4 text-left text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wider">Contact</th>
                      <th className="px-6 py-4 text-left text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wider">Address</th>
                      <th className="px-6 py-4 text-left text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wider">Balance</th>
                      <th className="px-6 py-4 text-left text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wider">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-slate-700">
                    {clientes.map((c, idx) => {
                      // Dirección: aceptar string u objeto
                      const dRaw = c.direccion;
                      let dObj = null;
                      if (typeof dRaw === "string" && dRaw) {
                        try { dObj = JSON.parse(dRaw); } catch { dObj = null; }
                      } else if (dRaw && typeof dRaw === "object") {
                        dObj = dRaw;
                      }
                      const d = dObj || { calle: "", ciudad: "", estado: "", zip: "" };

                      const saldo = Number(c.balance || 0);

                      return (
                        <tr
                          id={`cliente-row-${idx}`}
                          key={c.id}
                          className={`hover:bg-gradient-to-r hover:from-blue-50 hover:to-indigo-50 dark:hover:from-slate-700 dark:hover:to-slate-700 cursor-pointer transition-all duration-200 ${
                            idx === hl ? "bg-blue-50 ring-2 ring-inset ring-blue-400" : ""
                          }`}
                          onClick={() => abrirDetalleCliente(c, dObj ? d : dRaw)}
                        >
                          <td className="px-6 py-4">
                            <div className="flex items-center">
                              <Avatar name={c.nombre || "?"} className="mr-3" />
                              <div>
                                <div className="text-sm font-bold text-gray-900 dark:text-slate-100 flex items-center gap-1.5">
                                  {c.nombre}
                                  {c.client_number != null && (
                                    <span className="text-xs font-bold text-gray-400">#{c.client_number}</span>
                                  )}
                                </div>
                                {c.negocio && (
                                  <div className="text-sm text-gray-600 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                                    <Building2 size={12} />
                                    {c.negocio}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="space-y-1">
                              {c.telefono && (
                                <div className="text-sm text-gray-900 flex items-center gap-2">
                                  <Phone size={14} className="text-gray-400" />
                                  {formatPhoneForInput(c.telefono)}
                                </div>
                              )}
                              {c.email && (
                                <div className="text-sm text-gray-600 flex items-center gap-2">
                                  <Mail size={14} className="text-gray-400" />
                                  {c.email}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="text-sm text-gray-900 flex items-start gap-2">
                              <MapPin size={14} className="text-gray-400 mt-0.5 shrink-0" />
                              <div className="max-w-xs">{prettyAddress(c.direccion)}</div>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <span
                              className={`inline-flex items-center px-3 py-1.5 rounded-full text-sm font-bold shadow-sm ${
                                safe2(saldo) > 0 ? "bg-red-500 text-white" : "bg-green-500 text-white"
                              }`}
                            >
                              {fmtSafe(saldo)}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <button
                              className="bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all duration-200 shadow-md hover:shadow-lg"
                              onClick={async (e) => {
                                e.stopPropagation();
                                const info = await safeGetCxc(c.id);
                                setClienteSeleccionado({ ...c, direccion: dObj ? d : dRaw });
                                setResumen((r) => ({ ...r, balance: info ? info.saldo : saldo, cxc: info || null }));
                                setMostrarAbono(true);
                              }}
                            >
                              <DollarSign size={16} />
                              Payment
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {clientes.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-6 py-16 text-center">
                          <div className="flex flex-col items-center gap-4">
                            <div className="bg-gradient-to-br from-gray-100 to-gray-200 rounded-full p-4 shadow-inner">
                              <Search className="text-gray-400" size={32} />
                            </div>
                            <p className="text-gray-700 font-bold text-lg">No clients found</p>
                            <p className="text-gray-500">Try adjusting your search criteria</p>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Footer: paginación */}
              <div className="flex flex-col md:flex-row items-center justify-between gap-4 px-6 py-4 border-t-2 border-gray-200 bg-gradient-to-r from-gray-50 to-blue-50">
                <div className="text-gray-700 font-medium">
                  Showing <span className="font-bold text-blue-600">{clientes.length}</span> of{" "}
                  <span className="font-bold text-blue-600">{totalRows}</span> • Page{" "}
                  <span className="font-bold text-blue-600">{page}</span> / {pageCount}
                </div>
                <div className="flex items-center gap-4">
                  <label className="text-gray-700 font-medium">Page size</label>
                  <select
                    className="px-4 py-2 border-2 border-gray-300 rounded-xl font-medium bg-white hover:border-blue-400 focus:ring-2 focus:ring-blue-500 transition-all"
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                  >
                    {[10, 25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>

                  <div className="flex items-center gap-2">
                    <button
                      className="p-2 rounded-xl border-2 border-gray-300 bg-white hover:bg-blue-50 hover:border-blue-400 disabled:opacity-40 disabled:hover:bg-white disabled:hover:border-gray-300 transition-all shadow-sm"
                      disabled={page <= 1}
                      onClick={() => setPage(1)}
                    >
                      <ChevronsLeft size={18} />
                    </button>
                    <button
                      className="p-2 rounded-xl border-2 border-gray-300 bg-white hover:bg-blue-50 hover:border-blue-400 disabled:opacity-40 disabled:hover:bg-white disabled:hover:border-gray-300 transition-all shadow-sm"
                      disabled={page <= 1}
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button
                      className="p-2 rounded-xl border-2 border-gray-300 bg-white hover:bg-blue-50 hover:border-blue-400 disabled:opacity-40 disabled:hover:bg-white disabled:hover:border-gray-300 transition-all shadow-sm"
                      disabled={page >= pageCount}
                      onClick={() => setPage(p => Math.min(pageCount, p + 1))}
                    >
                      <ChevronRight size={18} />
                    </button>
                    <button
                      className="p-2 rounded-xl border-2 border-gray-300 bg-white hover:bg-blue-50 hover:border-blue-400 disabled:opacity-40 disabled:hover:bg-white disabled:hover:border-gray-300 transition-all shadow-sm"
                      disabled={page >= pageCount}
                      onClick={() => setPage(pageCount)}
                    >
                      <ChevronsRight size={18} />
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Mensajes */}
        {mensaje && (
          <div
            className={`fixed top-6 right-6 px-6 py-4 rounded-xl shadow-2xl z-50 transition-all duration-300 border-2 ${
              mensaje.includes("Error") || mensaje.includes("invalid")
                ? "bg-gradient-to-r from-red-500 to-rose-500 text-white border-red-600"
                : "bg-gradient-to-r from-green-500 to-emerald-500 text-white border-green-600"
            }`}
          >
            <div className="flex items-center gap-3 font-semibold">
              {mensaje.includes("Error") ? <X size={20} /> : <Check size={20} />}
              {mensaje}
            </div>
          </div>
        )}
      </div>

      {/* Modal Stats */}
      {mostrarStats && clienteSeleccionado && (
        <ClienteStatsModal
          open={mostrarStats}
          cliente={clienteSeleccionado}
          resumen={resumen}
          onClose={() => setMostrarStats(false)}
          onEdit={() => { setMostrarStats(false); handleEditCliente(clienteSeleccionado); }}
          onDelete={puedeEliminarClientes ? handleEliminar : null}
          generatePDF={generatePDF}
          canManagePortal={(usuario?.rol || "").toLowerCase() === "admin"}
          onRefreshCredito={async () => {
            const info = await safeGetCxc(clienteSeleccionado.id);
            if (info) setResumen(r => ({ ...r, balance: info.saldo, cxc: info }));
          }}
        />
      )}

      {/* Modal edición */}
      {mostrarEdicion && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <form
            onSubmit={handleGuardar}
            className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden"
          >
            <div className="p-6 bg-gradient-to-r from-blue-600 to-indigo-600 text-white">
              <h3 className="text-2xl font-bold flex items-center gap-2">
                {clienteSeleccionado ? <Edit size={24} /> : <Plus size={24} />}
                {clienteSeleccionado ? "Edit Client" : "New Client"}
              </h3>
              <p className="text-blue-100 mt-2 text-sm">
                {clienteSeleccionado ? "Update client information" : "Add a new client to your system"}
              </p>
            </div>

            <div className="p-6 overflow-y-auto max-h-[calc(90vh-240px)]">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="md:col-span-2">
                  <label className="flex items-center gap-2 font-bold text-gray-700 mb-2">
                    <User size={18} />
                    Full Name *
                  </label>
                  <input
                    name="nombre"
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200"
                    value={form.nombre ?? ""}
                    onChange={handleChange}
                    required
                    placeholder="Enter full name"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-2 font-bold text-gray-700 mb-2">
                    <Phone size={18} />
                    Phone
                  </label>
                  <input
                    name="telefono"
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200"
                    value={form.telefono ?? ""}
                    onChange={handleChange}
                    placeholder="(555) 123-4567"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-2 font-bold text-gray-700 mb-2">
                    <Mail size={18} />
                    Email
                  </label>
                  <input
                    name="email"
                    type="email"
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200"
                    value={form.email ?? ""}
                    onChange={handleChange}
                    placeholder="email@example.com"
                  />
                </div>

                <div className="relative md:col-span-2">
                  <label className="flex items-center gap-2 font-bold text-gray-700 mb-2">
                    <Building2 size={18} />
                    {usuario?.tenant_id ? "Business (optional)" : "Barbershop"}
                  </label>
                  <input
                    name="negocio"
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200"
                    value={form.negocio ?? ""}
                    onChange={handleChange}
                    onFocus={() => setShopSuggestionField("name")}
                    onBlur={() => window.setTimeout(() => setShopSuggestionField(""), 150)}
                    placeholder={usuario?.tenant_id ? "Business name (optional)" : "Type or choose the barbershop"}
                    autoComplete="off"
                  />
                  {form.barberia_id && (
                    <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-700">
                      <Check size={14} /> {usuario?.tenant_id ? "Linked to this business" : "Linked to this barbershop"}
                    </div>
                  )}
                  {shopSuggestionField === "name" && shopNameSuggestions.length > 0 && (
                    <div className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-xl border border-gray-200 bg-white p-1 shadow-xl">
                      {shopNameSuggestions.map((shop) => (
                        <button key={shop.id} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => selectBarbershop(shop)} className="block w-full min-w-0 rounded-lg px-3 py-3 text-left hover:bg-blue-50">
                          <span className="block truncate font-black text-gray-900">{shop.nombre}</span>
                          <span className="block truncate text-xs text-gray-500">{prettyAddress(shop.direccion)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Address Information */}
                <div className="md:col-span-2">
                  <h4 className="flex items-center gap-2 font-bold text-gray-800 mb-4 text-lg">
                    <MapPin size={20} />
                    Address Information
                  </h4>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Street */}
                    <div className="relative md:col-span-2">
                      <label className="font-bold text-gray-700 mb-2 block">Street</label>
                      <input
                        name="calle"
                        className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                        value={form.direccion?.calle ?? ""}
                        onChange={handleChange}
                        onFocus={() => setShopSuggestionField("address")}
                        onBlur={() => window.setTimeout(() => setShopSuggestionField(""), 150)}
                        placeholder="Type an address to find the barbershop"
                        autoComplete="off"
                      />
                      {shopSuggestionField === "address" && shopAddressSuggestions.length > 0 && (
                        <div className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-xl border border-gray-200 bg-white p-1 shadow-xl">
                          {shopAddressSuggestions.map((shop) => (
                            <button key={shop.id} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => selectBarbershop(shop)} className="block w-full min-w-0 rounded-lg px-3 py-3 text-left hover:bg-blue-50">
                              <span className="block truncate font-black text-gray-900">{prettyAddress(shop.direccion)}</span>
                              <span className="block truncate text-xs text-gray-500">{shop.nombre}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* ZIP (al escribir 5 dígitos autollenará ciudad/estado) */}
                    <div>
                      <label className="font-bold text-gray-700 mb-2 block">ZIP Code</label>
                      <input
                        name="zip"
                        className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                        value={form.direccion?.zip ?? ""}
                        onChange={handleChange}
                        maxLength={5}
                        placeholder="02118"
                        inputMode="numeric"
                        pattern="\d{5}"
                      />
                    </div>

                    {/* City */}
                    <div>
                      <label className="font-bold text-gray-700 mb-2 block">City</label>
                      <input
                        name="ciudad"
                        className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                        value={form.direccion?.ciudad ?? ""}
                        onChange={handleChange}
                        placeholder="Boston"
                      />
                    </div>

                    {/* State (con datalist) */}
                    <div>
                      <label className="font-bold text-gray-700 mb-2 block">State</label>
                      <input
                        name="estado"
                        className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all uppercase"
                        placeholder="MA"
                        value={estadoInput ?? ""}
                        onChange={handleChange}
                        list="estados-lista"
                        autoComplete="off"
                        maxLength={2}
                        style={{ textTransform: "uppercase" }}
                      />
                      <datalist id="estados-lista">
                        {estadoOpciones.map((e) => (
                          <option value={e} key={e}>
                            {e}
                          </option>
                        ))}
                      </datalist>
                    </div>
                  </div>
                </div>

                {/* Notes */}
                <div className="md:col-span-2 mt-2">
                  <label className="flex items-center gap-2 font-bold text-gray-700 mb-2">
                    📝 Notes
                  </label>
                  <textarea
                    name="notas"
                    rows={3}
                    className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all resize-none text-sm"
                    value={form.notas ?? ""}
                    onChange={handleChange}
                    placeholder="Internal notes about this client — payment behavior, preferences, alerts..."
                  />
                </div>

              </div>
            </div>

            <div className="p-6 bg-gray-50 border-t-2 border-gray-200 flex gap-4">
              <button
                type="submit"
                disabled={isLoading}
                className="flex-1 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:from-gray-400 disabled:to-gray-500 text-white font-bold px-6 py-3.5 rounded-xl transition-all duration-200 flex items-center justify-center gap-2 shadow-lg"
              >
                {isLoading ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    Saving...
                  </>
                ) : (
                  <>
                    <Check size={20} />
                    Save Client
                  </>
                )}
              </button>
              <button
                type="button"
                className="flex-1 bg-gradient-to-r from-gray-600 to-gray-700 hover:from-gray-700 hover:to-gray-800 text-white font-bold px-6 py-3.5 rounded-xl transition-all duration-200 flex items-center justify-center gap-2 shadow-lg"
                onClick={() => {
                  setMostrarEdicion(false);
                  navigate("/clientes");
                }}
                disabled={isLoading}
              >
                <X size={20} />
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Abono */}
      {mostrarAbono && clienteSeleccionado && (
        <ModalAbonar
          cliente={clienteSeleccionado}
          resumen={resumen}
          onClose={() => setMostrarAbono(false)}
          refresh={async () => { await fetchPage({ p: page, ps: pageSize, q: debounced }); await cargarTotales(); }}
          setResumen={setResumen}
        />
      )}
    </div>
  );
}

/* -------------------- MODAL: ESTADÍSTICAS (HEADER COMPACTO) -------------------- */
const STATS_RANGE_PRESETS = [
  { value: "lifetime", label: "Lifetime" },
  { value: "last_3_months", label: "Last 3 Months" },
  { value: "last_12_months", label: "Last 12 Months" },
  { value: "this_year", label: "This Calendar Year" },
  { value: "last_year", label: "Last Calendar Year" },
  { value: "custom", label: "Custom Range" },
];

function resolveStatsRange(preset, customFrom, customTo) {
  const today = new Date();
  const todayISO = today.toISOString().slice(0, 10);
  if (preset === "last_3_months") {
    const d = new Date(today); d.setMonth(d.getMonth() - 3);
    return { start: d.toISOString().slice(0, 10), end: todayISO, label: "Last 3 Months" };
  }
  if (preset === "last_12_months") {
    const d = new Date(today); d.setFullYear(d.getFullYear() - 1);
    return { start: d.toISOString().slice(0, 10), end: todayISO, label: "Last 12 Months" };
  }
  if (preset === "this_year") {
    return { start: `${today.getFullYear()}-01-01`, end: todayISO, label: `Calendar Year ${today.getFullYear()}` };
  }
  if (preset === "last_year") {
    const y = today.getFullYear() - 1;
    return { start: `${y}-01-01`, end: `${y}-12-31`, label: `Calendar Year ${y}` };
  }
  if (preset === "custom" && customFrom && customTo) {
    const fromLabel = new Date(`${customFrom}T00:00:00`).toLocaleDateString("en-US");
    const toLabel = new Date(`${customTo}T00:00:00`).toLocaleDateString("en-US");
    return { start: customFrom, end: customTo, label: `${fromLabel} – ${toLabel}` };
  }
  return { start: null, end: null, label: "Lifetime" };
}

function PortalAccessPanel({ cliente }) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const actionRef = useRef(false);

  const loadStatus = useCallback(async () => {
    if (!cliente?.id) return;
    setLoading(true);
    setError("");
    try {
      setStatus(await getCustomerPortalStatus(cliente.id));
    } catch (statusError) {
      setError(statusError.message || "Could not load portal access.");
    } finally {
      setLoading(false);
    }
  }, [cliente?.id]);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  async function activatePortal() {
    if (actionRef.current) return;
    actionRef.current = true;
    setActivating(true);
    setError("");
    setMessage("");
    try {
      const result = await activateCustomerPortal(cliente.id);
      setStatus(result);
      setMessage(result.emailSent
        ? `Access email sent to ${result.email}.`
        : `Portal activated, but the email could not be sent: ${result.emailError || "unknown error"}`);
    } catch (activationError) {
      setError(activationError.message || "Could not activate the customer portal.");
    } finally {
      actionRef.current = false;
      setActivating(false);
    }
  }

  async function copyPortalLink() {
    await navigator.clipboard.writeText("https://tools4care.vercel.app/portal");
    setMessage("Portal link copied.");
  }

  return (
    <section className="mb-6 rounded-2xl border border-blue-200 bg-blue-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-blue-600 p-2 text-white"><ShieldCheck size={19} /></span>
          <div><h4 className="font-black text-slate-900">Customer portal access</h4><p className="text-xs text-slate-600">Securely connect this customer record to their email login.</p></div>
        </div>
        {status?.active && <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-800">Portal active</span>}
      </div>

      {loading ? <p className="mt-4 text-sm text-slate-500">Checking portal access…</p> : (
        <div className="mt-4">
          <div className="rounded-xl bg-white p-3 text-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Login email</p>
            <p className="mt-1 font-bold text-slate-900">{status?.email || cliente.email || "No email saved"}</p>
            {status?.lastSignInAt && <p className="mt-1 text-xs text-slate-500">Last sign-in: {new Date(status.lastSignInAt).toLocaleString("en-US")}</p>}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={activatePortal} disabled={activating || !cliente.email} className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50">
              {activating ? <><RefreshCcw className="animate-spin" size={16} /> Activating…</> : status?.active ? <><Send size={16} /> Send new access link</> : <><Link2 size={16} /> Activate portal</>}
            </button>
            <button type="button" onClick={copyPortalLink} className="flex items-center justify-center gap-2 rounded-xl border border-blue-300 bg-white px-4 py-3 text-sm font-bold text-blue-800"><Copy size={16} /> Copy portal link</button>
          </div>
          {!cliente.email && <p className="mt-3 rounded-lg bg-amber-100 p-2 text-xs font-semibold text-amber-900">Save a valid email in the customer profile before activating the portal.</p>}
          {message && <p className="mt-3 rounded-lg bg-emerald-100 p-2 text-xs font-semibold text-emerald-900">{message}</p>}
          {error && <p className="mt-3 rounded-lg bg-red-100 p-2 text-xs font-semibold text-red-800">{error}</p>}
        </div>
      )}
    </section>
  );
}

function ClienteStatsModal({
  open, cliente, resumen, onClose, onEdit, onDelete, generatePDF, onRefreshCredito, canManagePortal
}) {
  const [rangePreset, setRangePreset] = useState("lifetime");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  if (!open || !cliente) return null;

  const resolvedRange = resolveStatsRange(rangePreset, customFrom, customTo);
  const inRange = (dateStr) => {
    if (!resolvedRange.start && !resolvedRange.end) return true;
    const f = dateStr || "";
    return (!resolvedRange.start || f >= resolvedRange.start) && (!resolvedRange.end || f <= resolvedRange.end);
  };
  const ventasInRange = (resumen.ventas || []).filter((v) => inRange(v.fecha));
  const ventaIdsInRange = new Set(ventasInRange.map((v) => v.id));
  const pagosInRange = (resumen.pagos || []).filter((p) => inRange(p.fecha_pago));
  const productosInRange = (resumen.productosComprados || []).filter((row) =>
    (!resolvedRange.start && !resolvedRange.end) || ventaIdsInRange.has(row.venta_id)
  );

  const comprasPorMes = {};
  let lifetimeTotal = 0;
  ventasInRange.forEach(v => {
    if (!v.fecha) return;
    const mes = v.fecha.slice(0, 7);
    const sign = (v.tipo || "venta") === "devolucion" ? -1 : 1;
    const amount = sign * getSaleTaxParts(v).grand;
    comprasPorMes[mes] = (comprasPorMes[mes] || 0) + amount;
    lifetimeTotal += amount;
  });
  const pagosPorMes = {};
  pagosInRange.forEach(p => {
    if (!p.fecha_pago) return;
    const mes = p.fecha_pago.slice(0, 7);
    pagosPorMes[mes] = (pagosPorMes[mes] || 0) + Number(p.monto || 0);
  });
  const productMap = {};
  productosInRange.forEach((row) => {
    const name = row.productos?.nombre || "Unknown product";
    const qty = Number(row.cantidad || 0);
    const revenue = Number(row.subtotal || 0) || (qty * Number(row.precio_unitario || 0));
    const cost = qty * Number(row.productos?.costo || 0);
    if (!productMap[name]) productMap[name] = { name, qty: 0, revenue: 0, profit: 0 };
    productMap[name].qty += qty;
    productMap[name].revenue += revenue;
    productMap[name].profit += revenue - cost;
  });
  const topProducts = Object.values(productMap)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);
  const bestMonth = Object.entries(comprasPorMes)
    .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))[0] || null;
  const totalPaid = Object.values(pagosPorMes).reduce((s, v) => s + Number(v || 0), 0);
  const paymentCoverage = lifetimeTotal > 0 ? (totalPaid / lifetimeTotal) * 100 : 0;

  const mesesGrafico = [];
  const hoy = new Date();
  for (let i = 0; i < 12; i++) {
    const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
    const label = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    mesesGrafico.unshift(label);
  }
  const dataChart = mesesGrafico.map(mes => ({
    mes: mes.slice(5),
    fullMes: mes,
    compras: comprasPorMes[mes] || 0,
    pagos: pagosPorMes[mes] || 0,
  }));

  const limite = Number(resumen?.cxc?.limite ?? 0);
  const disponible = Number(resumen?.cxc?.disponible ?? 0);
  const saldo = Number(resumen?.balance ?? 0);

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-5xl h-[95vh] sm:max-h-[90vh] overflow-hidden flex flex-col">
        {/* 🆕 HEADER COMPACTO - STICKY */}
        <div className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white sticky top-0 z-20 shrink-0 shadow-lg">
          {/* Top bar con nombre y botones */}
          <div className="p-4 flex items-center justify-between border-b border-white/20">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className="bg-white/20 rounded-xl p-2 shrink-0">
                <User size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-xl font-bold truncate">
                  {cliente.nombre}
                  {cliente.client_number != null && (
                    <span className="ml-2 text-sm font-semibold text-blue-100">#{cliente.client_number}</span>
                  )}
                </h3>
                {resumen?.cxc?.limite_manual_aplicado && (
                  <div className="text-xs uppercase tracking-wide text-yellow-200 font-bold">⚠️ Manual limit</div>
                )}
              </div>
            </div>
            
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={onRefreshCredito}
                className="bg-white/20 hover:bg-white/30 text-white p-2 rounded-lg transition-colors"
                title="Refresh credit"
              >
                <RefreshCcw size={16} />
              </button>
              <button
                className="bg-white/20 hover:bg-white/30 text-white px-3 py-2 rounded-lg font-semibold flex items-center gap-1.5 transition-colors text-sm"
                onClick={() => onEdit && onEdit()}
              >
                <Edit size={16} />
                Edit
              </button>
              <button 
                className="text-white/80 hover:text-white bg-white/20 hover:bg-white/30 rounded-lg p-2 transition-colors" 
                onClick={onClose}
              >
                <X size={20} />
              </button>
            </div>
          </div>

          {/* Cards compactas en una fila */}
          <div className="px-4 pb-3 pt-2">
            <div className="grid grid-cols-3 gap-2">
              <div className="bg-white/10 rounded-lg p-2 backdrop-blur-sm">
                <div className="text-[10px] uppercase tracking-wide text-white/70 font-bold">Current Balance</div>
                <div className="text-lg font-bold mt-0.5">{saldo >= 0 ? `$${saldo.toFixed(2)}` : `-$${Math.abs(saldo).toFixed(2)}`}</div>
              </div>
              <div className="bg-white/10 rounded-lg p-2 backdrop-blur-sm">
                <div className="text-[10px] uppercase tracking-wide text-white/70 font-bold">Effective Limit</div>
                <div className="text-lg font-bold mt-0.5">${limite.toFixed(2)}</div>
              </div>
              <div className="bg-white/10 rounded-lg p-2 backdrop-blur-sm">
                <div className="text-[10px] uppercase tracking-wide text-white/70 font-bold">Available</div>
                <div className={`text-lg font-bold mt-0.5 ${disponible >= 0 ? "text-emerald-200" : "text-rose-200"}`}>${disponible.toFixed(2)}</div>
              </div>
            </div>

            {/* Info de contacto compacta */}
            <div className="mt-2 flex items-center gap-3 flex-wrap text-xs text-blue-100">
              {cliente.email && (
                <div className="flex items-center gap-1 truncate">
                  <Mail size={12} className="shrink-0" />
                  <span className="truncate">{cliente.email}</span>
                </div>
              )}
              {cliente.telefono && (
                <div className="flex items-center gap-1">
                  <Phone size={12} />
                  {formatPhoneForInput(cliente.telefono)}
                </div>
              )}
              {cliente.negocio && (
                <div className="flex items-center gap-1 truncate">
                  <Building2 size={12} className="shrink-0" />
                  <span className="truncate">{cliente.negocio}</span>
                </div>
              )}
              {cliente.direccion && (
                <div className="flex items-center gap-1 truncate">
                  <MapPin size={12} className="shrink-0" />
                  <span className="truncate max-w-xs">{prettyAddress(cliente.direccion)}</span>
                </div>
              )}
            </div>

            {/* Notes banner — visible at a glance when opening the client */}
            {cliente.notas && (
              <div className="mt-2 flex items-start gap-2 bg-amber-400/20 border border-amber-300/40 rounded-lg px-3 py-2">
                <span className="text-amber-200 text-sm shrink-0">📝</span>
                <span className="text-amber-100 text-xs leading-relaxed whitespace-pre-wrap">{cliente.notas}</span>
              </div>
            )}
          </div>
        </div>

        {/* Body - SCROLLABLE */}
        <div 
          className="flex-1 overflow-y-auto overscroll-contain"
          style={{ 
            WebkitOverflowScrolling: 'touch',
            paddingBottom: 'max(env(safe-area-inset-bottom), 24px)'
          }}
        >
          <div className="p-6">
            {canManagePortal && <PortalAccessPanel cliente={cliente} />}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
              <div className="bg-gradient-to-br from-green-50 to-emerald-50 border-2 border-green-200 rounded-2xl p-5 shadow-lg">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-green-700 text-sm font-bold uppercase tracking-wide">Sales · {resolvedRange.label}</p>
                    <p className="text-3xl font-bold text-green-800 mt-2">{fmtSafe(lifetimeTotal)}</p>
                  </div>
                  <div className="bg-green-500 p-3 rounded-xl shadow-md">
                    <TrendingUp className="text-white" size={24} />
                  </div>
                </div>
              </div>

              <div className="bg-gradient-to-br from-blue-50 to-cyan-50 border-2 border-blue-200 rounded-2xl p-5 shadow-lg">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-blue-700 text-sm font-bold uppercase tracking-wide">Orders · {resolvedRange.label}</p>
                    <p className="text-3xl font-bold text-blue-800 mt-2">{ventasInRange.length}</p>
                  </div>
                  <div className="bg-blue-500 p-3 rounded-xl shadow-md">
                    <FileText className="text-white" size={24} />
                  </div>
                </div>
              </div>

              <div className={`bg-gradient-to-br ${(resumen?.balance ?? 0) > 0 ? 'from-red-50 to-rose-50 border-red-200' : 'from-green-50 to-emerald-50 border-green-200'} border-2 rounded-2xl p-5 shadow-lg`}>
                <div className="flex items-center justify-between">
                  <div>
                    <p className={`${(resumen?.balance ?? 0) > 0 ? 'text-red-700' : 'text-green-700'} text-sm font-bold uppercase tracking-wide`}>Current Balance</p>
                    <p className={`text-3xl font-bold ${(resumen?.balance ?? 0) > 0 ? 'text-red-800' : 'text-green-800'} mt-2`}>${Number(resumen?.balance ?? 0).toFixed(2)}</p>
                  </div>
                  <div className={`${(resumen?.balance ?? 0) > 0 ? 'bg-red-500' : 'bg-green-500'} p-3 rounded-xl shadow-md`}>
                    <DollarSign className="text-white" size={24} />
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-4 mb-6">
              <div className="bg-white border-2 border-slate-200 rounded-2xl p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h4 className="font-bold text-slate-900 flex items-center gap-2">
                      <BarChart3 size={18} />
                      Products this client buys most
                    </h4>
                    <p className="text-xs text-slate-500">Ranked by revenue, with estimated profit when product cost exists.</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] uppercase font-bold text-slate-400">Payment coverage</p>
                    <p className={`text-lg font-bold ${paymentCoverage >= 90 ? "text-emerald-700" : paymentCoverage >= 70 ? "text-amber-700" : "text-red-700"}`}>
                      {paymentCoverage.toFixed(0)}%
                    </p>
                  </div>
                </div>
                {topProducts.length === 0 ? (
                  <div className="text-sm text-slate-400 py-6 text-center bg-slate-50 rounded-xl">No product detail available yet.</div>
                ) : (
                  <div className="space-y-2">
                    {topProducts.map((p, index) => {
                      const share = lifetimeTotal > 0 ? (p.revenue / lifetimeTotal) * 100 : 0;
                      const margin = p.revenue > 0 ? (p.profit / p.revenue) * 100 : 0;
                      return (
                        <div key={p.name} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate">{index + 1}. {p.name}</p>
                              <p className="text-xs text-slate-500">{p.qty} units · {share.toFixed(0)}% of client sales</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-bold text-blue-700">{fmtSafe(p.revenue)}</p>
                              <p className={`text-xs font-semibold ${p.profit >= 0 ? "text-emerald-700" : "text-red-700"}`}>
                                Profit {fmtSafe(p.profit)} {p.profit !== p.revenue && `· ${margin.toFixed(0)}%`}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="bg-gradient-to-br from-indigo-50 to-blue-50 border-2 border-indigo-100 rounded-2xl p-5 shadow-sm">
                <h4 className="font-bold text-slate-900 mb-4 flex items-center gap-2">
                  <TrendingUp size={18} />
                  Decision snapshot
                </h4>
                <div className="space-y-3">
                  <div className="bg-white/80 rounded-xl p-3 border border-indigo-100">
                    <p className="text-[10px] uppercase font-bold text-indigo-500">Best purchase month</p>
                    <p className="text-lg font-bold text-slate-900">{bestMonth ? `${bestMonth[0]} · ${fmtSafe(bestMonth[1])}` : "—"}</p>
                  </div>
                  <div className="bg-white/80 rounded-xl p-3 border border-indigo-100">
                    <p className="text-[10px] uppercase font-bold text-indigo-500">Total paid recorded</p>
                    <p className="text-lg font-bold text-emerald-700">{fmtSafe(totalPaid)}</p>
                  </div>
                  <div className="bg-white/80 rounded-xl p-3 border border-indigo-100">
                    <p className="text-[10px] uppercase font-bold text-indigo-500">Current buying signal</p>
                    <p className="text-sm font-semibold text-slate-700">
                      {saldo <= 30
                        ? "Small balance. Do not treat as high risk by amount alone."
                        : saldo > limite && limite > 0
                          ? "Over credit limit. Review before extending more credit."
                          : "Review products bought and recent payments before changing credit."}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <ClientFinancialTimeline
              entries={resumen.timeline || []}
              loading={resumen.timelineLoading}
            />

            {/* Filtro por rango de fecha — controla las tarjetas, el chart y el PDF */}
            <div className="mb-6">
              <label className="flex items-center gap-2 font-bold text-gray-800 mb-3 text-lg">
                <Calendar size={20} />
                Date Range
              </label>
              <select
                className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-200 bg-white font-medium shadow-sm"
                value={rangePreset}
                onChange={e => setRangePreset(e.target.value)}
              >
                {STATS_RANGE_PRESETS.map(p => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
              {rangePreset === "custom" && (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-gray-500">From</span>
                    <input
                      type="date"
                      className="w-full px-3 py-2.5 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white font-medium"
                      value={customFrom}
                      max={customTo || undefined}
                      onChange={e => setCustomFrom(e.target.value)}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-gray-500">To</span>
                    <input
                      type="date"
                      className="w-full px-3 py-2.5 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white font-medium"
                      value={customTo}
                      min={customFrom || undefined}
                      onChange={e => setCustomTo(e.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Chart */}
            <div className="bg-gradient-to-br from-gray-50 to-blue-50 rounded-2xl p-6 mb-6 border-2 border-gray-200 shadow-lg">
              <h4 className="font-bold mb-4 text-gray-900 flex items-center gap-2 text-xl">
                <BarChart3 size={24} />
                Sales Trend (Last 12 Months)
              </h4>
              <div className="h-80 sm:h-96">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dataChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                    <XAxis dataKey="mes" fontSize={12} stroke="#6b7280" tickLine={false} fontWeight="600" />
                    <YAxis fontSize={12} stroke="#6b7280" tickLine={false} fontWeight="600" />
                    <Tooltip
                      formatter={(v, name) => [`$${Number(v).toFixed(2)}`, name === "pagos" ? "Payments" : "Sales"]}
                      labelStyle={{ color: '#374151', fontWeight: '600' }}
                      contentStyle={{
                        backgroundColor: 'white',
                        border: '2px solid #3b82f6',
                        borderRadius: '12px',
                        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.15)'
                      }}
                    />
                    <Bar dataKey="compras" fill="#3b82f6" radius={[8, 8, 0, 0]} />
                    <Bar dataKey="pagos" fill="#10b981" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Acciones secundarias */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3">
              <button 
                onClick={() => generatePDF(resolvedRange)} 
                className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white px-5 py-3 rounded-xl font-bold flex items-center justify-center gap-2 shadow-lg transition-all"
              >
                <Download size={18} />
                Export PDF
              </button>
              {onDelete && (
                <button
                  onClick={() => onDelete(cliente)}
                  className="bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white px-5 py-3 rounded-xl font-bold flex items-center justify-center gap-2 shadow-lg transition-all"
                >
                  <Trash2 size={18} />
                  Delete Client
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------- MODAL: ABONO CON QR STRIPE -------------------- */
function ModalAbonar({ cliente, resumen, onClose, refresh, setResumen }) {
  const { van } = useVan();
  const { usuario } = useUsuario();
  const { storeMode } = useStoreMode();
  const { toast } = useToast();
  // Tenant pilot accounts don't have card payments enabled yet (one shared
  // platform Stripe key, no per-tenant Stripe Connect).
  const isTenantUser = Boolean(usuario?.tenant_id);

  // Snapshot de saldo al abrir (evita saltos)
  const [saldoBase, setSaldoBase] = useState(Number(resumen?.balance ?? cliente?.balance ?? 0));
  const [cargandoSaldo, setCargandoSaldo] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setCargandoSaldo(true);
      try {
        const info = await safeGetCxc(cliente.id);
        if (alive && info && typeof info.saldo === "number") {
          setSaldoBase(Number(info.saldo));
        }
      } finally {
        if (alive) setCargandoSaldo(false);
      }
    })();
    return () => { alive = false; };
  }, [cliente.id]);

  // 🔒 Candado anti doble submit
  const submitLockRef = useRef(false);
  const paymentBatchRef = useRef(null);

  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

  const [monto, setMonto] = useState("");
  const [metodo, setMetodo] = useState("Cash");
  const [subMetodo, setSubMetodo] = useState(null);
  const [checkReference, setCheckReference] = useState("");
  const [extraPayments, setExtraPayments] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [paymentDone, setPaymentDone] = useState(false);
  const [receiptData, setReceiptData] = useState(null);
  const [mensaje, setMensaje] = useState("");
  const [showCustomerPaymentSummary, setShowCustomerPaymentSummary] = useState(false);
  const [terminalPaymentBusy, setTerminalPaymentBusy] = useState(false);
  const [terminalPaymentResult, setTerminalPaymentResult] = useState(null);
  const [savedPaymentMethods, setSavedPaymentMethods] = useState([]);

  useEffect(() => {
    let active = true;
    getSavedPaymentMethods(cliente.id).then((methods) => { if (active) setSavedPaymentMethods(methods); })
      .catch(() => { if (active) setSavedPaymentMethods([]); });
    return () => { active = false; };
  }, [cliente.id]);

  // 🆕 ESTADOS PARA STRIPE QR
  const [showQRModal, setShowQRModal] = useState(false);
  const [qrCodeData, setQRCodeData] = useState(null);
  const [qrAmount, setQRAmount] = useState(0);
  const [qrPollingActive, setQRPollingActive] = useState(false);
  const qrPollingIntervalRef = useRef(null);
  // Once Stripe confirms a charge, that amount is real money already moved —
  // lock it so it can't be edited/overwritten by accident. Cash/other split
  // parts (extraPayments) stay editable so a customer can still cover the
  // rest of the balance a different way in the same payment.
  const [stripeAmountLocked, setStripeAmountLocked] = useState(false);

  // 🆕 ESTADOS PARA FEE DE TARJETA
  const [applyCardFee, setApplyCardFee] = useState(false);
  const [cardFeePercentage, setCardFeePercentage] = useState(3);

  // 🆕 CUOTAS PENDIENTES para indicador de cobertura
  const [cuotasPendientes, setCuotasPendientes] = useState([]);
  const cargarCuotasRef = useRef(null);

  // Helper: fetch cuotas pendientes del cliente
  async function fetchCuotasPendientes(clienteId) {
    const { data } = await supabase
      .from("cuotas_acuerdo")
      .select(`
        id, numero_cuota, monto, monto_pagado, estado, fecha_vencimiento, acuerdo_id,
        acuerdos_pago!inner ( id, estado, cliente_id, fecha_acuerdo, monto_total )
      `)
      .eq("acuerdos_pago.cliente_id", clienteId)
      .eq("acuerdos_pago.estado", "activo")
      .in("estado", ["pendiente", "vencida", "parcial"])
      .order("fecha_vencimiento", { ascending: true });
    return (data || [])
      .filter(c => Math.round((c.monto - c.monto_pagado) * 100) / 100 > 0)
      .sort((a, b) => {
        const fa = a.acuerdos_pago?.fecha_acuerdo || "";
        const fb = b.acuerdos_pago?.fecha_acuerdo || "";
        if (fa !== fb) return fa.localeCompare(fb);
        return (a.numero_cuota || 0) - (b.numero_cuota || 0);
      });
  }

  // Helper: aplica pagos a cuotas via direct fetch (bypass RPC cache)
  async function aplicarCuotasDirect(clienteId, monto) {
    try {
      const rpcCache = JSON.parse(localStorage.getItem('rpc-availability-v1') || '{}');
      if (rpcCache['aplicar_pago_a_cuotas'] === false) {
        delete rpcCache['aplicar_pago_a_cuotas'];
        localStorage.setItem('rpc-availability-v1', JSON.stringify(rpcCache));
      }
    } catch (_) {}
    const sbUrl = import.meta?.env?.VITE_SUPABASE_URL || 'https://gvloygqbavibmpakzdma.supabase.co';
    const sbKey = import.meta?.env?.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd2bG95Z3FiYXZpYm1wYWt6ZG1hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTA5NTY3MTAsImV4cCI6MjA2NjUzMjcxMH0.YgDh6Gi-6jDYHP3fkOavIs6aJ9zlb_LEjEg5sLsdb7o';
    const session = supabase.auth.session ? supabase.auth.session() : (await supabase.auth.getSession())?.data?.session;
    const authHeader = session?.access_token ? `Bearer ${session.access_token}` : `Bearer ${sbKey}`;
    const res = await fetch(`${sbUrl}/rest/v1/rpc/aplicar_pago_a_cuotas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': sbKey, 'Authorization': authHeader },
      body: JSON.stringify({ p_cliente_id: clienteId, p_monto: monto }),
    });
    if (!res.ok) console.warn('⚠️ aplicar_pago_a_cuotas:', res.status, await res.text());
  }

  // Carga cuotas + auto-reconcilia si acuerdos > saldo CxC
  useEffect(() => {
    let alive = true;

    async function cargarYReconciliar() {
      try {
        // 1. CxC balance (source of truth)
        const cxcInfo = await safeGetCxc(cliente.id);
        const cxcBalance = cxcInfo ? Math.round(Number(cxcInfo.saldo ?? 0) * 100) / 100 : 0;
        if (alive && cxcInfo && setResumen) setResumen(r => ({ ...r, balance: cxcInfo.saldo, cxc: cxcInfo }));

        // 2. Cuotas pendientes
        let cuotas = await fetchCuotasPendientes(cliente.id);

        // 3. Auto-reconcile: si el total de cuotas > saldo CxC, aplicar la diferencia
        if (cuotas.length > 0) {
          const totalCuotas = Math.round(cuotas.reduce((s, c) => s + (c.monto - c.monto_pagado), 0) * 100) / 100;
          const discrepancia = Math.round((totalCuotas - cxcBalance) * 100) / 100;
          if (discrepancia > 0.01) {
            console.log(`🔄 Reconciliando cuotas: total=${totalCuotas} cxc=${cxcBalance} diff=${discrepancia}`);
            await aplicarCuotasDirect(cliente.id, discrepancia);
            cuotas = await fetchCuotasPendientes(cliente.id); // recargar tras reconciliar
          }
        }

        if (alive) setCuotasPendientes(cuotas);
      } catch (err) {
        console.warn("Error cargando cuotas:", err);
      }
    }

    cargarCuotasRef.current = cargarYReconciliar;
    cargarYReconciliar();
    return () => { alive = false; };
  }, [cliente.id, setResumen]);

  const totalPaymentAmount = useMemo(() => round2(
    Number(monto || 0) + extraPayments.reduce((sum, part) => sum + Number(part.amount || 0), 0)
  ), [monto, extraPayments]);

const coberturaCuotas = useMemo(() => {
    const pago = totalPaymentAmount;

    // Siempre calcular el total pendiente real
    const totalPendiente = cuotasPendientes.reduce(
      (s, c) => s + Math.round((c.monto - c.monto_pagado) * 100) / 100, 0
    );

    if (pago <= 0 || cuotasPendientes.length === 0) {
      return { cuotas: [], sobrante: 0, totalPendiente };
    }

let restante = pago;
    const resultado = [];

    for (const cuota of cuotasPendientes) {
      const pendiente = Math.round((cuota.monto - cuota.monto_pagado) * 100) / 100;

      if (restante <= 0) {
        resultado.push({ ...cuota, pendiente, aplicado: 0, quedaPendiente: pendiente, status: "sin_cubrir" });
        continue;
      }

      const aplicar = Math.min(restante, pendiente);
      const quedaPendiente = Math.round((pendiente - aplicar) * 100) / 100;
      restante = Math.round((restante - aplicar) * 100) / 100;

      resultado.push({
        ...cuota, pendiente, aplicado: aplicar, quedaPendiente,
        status: quedaPendiente <= 0 ? "pagada" : "parcial",
      });
    }

    return { cuotas: resultado, sobrante: Math.max(0, restante), totalPendiente: Math.round(totalPendiente * 100) / 100 };
  }, [totalPaymentAmount, cuotasPendientes]);

  const saldoActual = Number(saldoBase ?? 0);
  const disponible = Number(resumen?.cxc?.disponible ?? 0);
  const limite = Number(resumen?.cxc?.limite ?? 0);
  const montoNum = totalPaymentAmount;

  // Cálculo robusto en centavos
  const prevCents = Math.max(0, Math.round(saldoActual * 100));
  const payCents = Math.max(0, Math.round(montoNum * 100));
  const excedenteCents = Math.max(0, payCents - prevCents);
  const excedente = excedenteCents / 100;
  const remainingBalance = Math.max(0, (prevCents - Math.min(payCents, prevCents)) / 100);
  const paymentPreviewParts = [
    {
      amount: round2(Number(monto || 0)),
      method: paymentMethodLabel(metodo, subMetodo, checkReference),
    },
    ...extraPayments.map((part) => ({
      amount: round2(Number(part.amount || 0)),
      method: paymentMethodLabel(part.method, part.subMethod, part.reference),
    })),
  ].filter((part) => part.amount > 0);

  // 🆕 FUNCIÓN PARA GENERAR QR
  async function handleGenerateQR() {
    let amount = Number(monto);

    if (!amount || amount <= 0) {
      setMensaje("⚠️ Ingresa un monto válido antes de generar el QR");
      setTimeout(() => setMensaje(""), 2000);
      return;
    }

    // A direct A/R payment must reduce the customer's balance by exactly the
    // amount Stripe collects. Until processing fees have their own ledger
    // column, charging a surcharge here would incorrectly reduce principal by
    // the fee as well.
    if (applyCardFee) {
      setMensaje("Turn off the card fee before creating an A/R payment link. The payment and balance reduction must match exactly.");
      return;
    }

    const feeAmount = 0;
    const totalAmount = amount;

    if (totalAmount > saldoActual + 0.005) {
      setMensaje("⚠️ El total con cargo de tarjeta no puede superar el balance pendiente.");
      return;
    }

    setQRAmount(totalAmount);

    // Mostrar confirmación si hay fee
    if (applyCardFee) {
      const confirmed = await confirm(
        `Card fee of ${cardFeePercentage}% will be applied.`,
        {
          detail: `Base: ${fmtSafe(amount)} + Fee: ${fmtSafe(feeAmount)} = Total: ${fmtSafe(totalAmount)}`,
          confirmLabel: "Continue",
        }
      );
      if (!confirmed) return;
    }

    // Crear sesión de pago reconciliable con CxC
    let checkoutUrl;
    try {
      setTerminalPaymentBusy(true);
      setMensaje("Preparando enlace seguro de pago…");
      const contextId = globalThis.crypto?.randomUUID?.() || makeUUID();
      const created = await createManualCardCheckout({
        clienteId: cliente.id,
        vanId: van?.id || null,
        contextType: "ar_payment",
        contextId,
        amountCents: Math.round(totalAmount * 100),
      });

      checkoutUrl = created.short_url || created.url;
      const qrData = await generateQRCode(checkoutUrl);
      if (!qrData) throw new Error("Error generando código QR");
      setQRCodeData(qrData);
      setShowQRModal(true);
      setQRPollingActive(true);
      startTerminalCheckoutPolling(created.checkout_session_id, applyCardFee, amount, feeAmount);
    } catch (e) {
      setMensaje(`❌ Error generando checkout: ${e.message || e}`);
      setTimeout(() => setMensaje(""), 3000);
      setTerminalPaymentBusy(false);
      return;
    }
  }

  async function handleCxCTapToPay() {
    const amount = round2(Number(monto || 0));
    if (!amount || amount <= 0) {
      setMensaje("Enter a valid amount before starting Tap to Pay.");
      return;
    }
    if (amount > saldoActual + 0.005) {
      setMensaje("Tap to Pay cannot exceed the customer's current balance.");
      return;
    }
    if (!van?.id) {
      setMensaje("Select a VAN before starting Tap to Pay.");
      return;
    }

    setTerminalPaymentBusy(true);
    setMensaje("Preparing secure Tap to Pay…");
    try {
      // context_id is a UUID column; the deferred behavior is encoded in the
      // context type so PostgreSQL never receives a prefixed non-UUID value.
      const contextId = globalThis.crypto?.randomUUID?.() || makeUUID();
      const created = await createTerminalPaymentSession({
        clienteId: cliente.id,
        vanId: van.id,
        contextType: "ar_payment_deferred",
        contextId,
        amountCents: Math.round(amount * 100),
        offerSaveCard: true,
      });
      openTerminalCompanion(created.companion_url);
      const result = await waitForTerminalPayment(created.session_id);
      // A successful Stripe charge can briefly arrive before the first
      // reconciliation finishes. Finalize the same idempotent session instead
      // of treating that state as a failed payment or asking the operator to
      // charge the card again.
      let reconciledResult = result;
      if (result.status === "reconciliation_pending") {
        setMensaje("Payment approved. Finishing the balance update…");
        reconciledResult = await finalizeTerminalArPayment(created.session_id);
      }
      if (!["succeeded", "reconciled"].includes(reconciledResult?.status)) {
        throw new Error("Stripe approved the payment, but account reconciliation is still pending. Do not charge again; refresh and check the payment history.");
      }

      setMetodo("Card");
      setMonto(String(amount));
      setTerminalPaymentResult({ sessionId: created.session_id, amount, cardSaved: reconciledResult.card_saved ?? result.card_saved });
      setMensaje(
        `✅ Tap to Pay approved and recorded — ${fmtSafe(amount)}.` +
        (result.card_saved ? " Card saved with customer authorization." : ""),
      );
      await aplicarCuotasDirect(cliente.id, amount);
      const info = await safeGetCxc(cliente.id);
      if (info) {
        setSaldoBase(Number(info.saldo || 0));
        setResumen?.((current) => ({ ...current, balance: info.saldo, cxc: info }));
      }
      const newBalance = round2(Number(info?.saldo ?? Math.max(0, saldoActual - amount)));
      setReceiptData({
        clientName: cliente?.nombre || cliente?.negocio || "", creditNumber: getCreditNumber(cliente),
        dateStr: new Date().toLocaleString(), pointOfSaleName: van?.nombre || van?.alias || "",
        amount, prevBalance: saldoActual, newBalance, creditScore: info?.score,
        creditLimit: info?.limite, availableCredit: info?.disponible, cambioDevuelto: 0,
        payments: [{ method: "Tap to Pay", amount }],
      });
      setPaymentDone(true);
      await cargarCuotasRef.current?.();
      await refresh?.();
    } catch (error) {
      setMensaje(`❌ ${error?.message || "Tap to Pay could not be completed."}`);
    } finally {
      setTerminalPaymentBusy(false);
    }
  }

  async function handleCxCManualCard(shareLink = false) {
    const amount = round2(Number(monto || 0));
    if (!amount || amount <= 0) return setMensaje("Enter a valid amount first.");
    if (amount > saldoActual + 0.005) return setMensaje("Card payment cannot exceed the customer's current balance.");
    if (!van?.id) return setMensaje("Select a VAN before starting the card payment.");
    setTerminalPaymentBusy(true);
    setMensaje("Preparing Stripe secure card form…");
    try {
      const contextId = globalThis.crypto?.randomUUID?.() || makeUUID();
      const created = await createManualCardCheckout({
        clienteId: cliente.id, vanId: van.id, contextType: "ar_payment", contextId,
        amountCents: Math.round(amount * 100),
        sendEmail: shareLink,
      });
      if (shareLink) {
        const mode = await shareManualCardCheckout(created.url, [cliente.nombre, cliente.negocio].filter(Boolean).join(" — ") || "customer", created.short_url, amount);
        const emailNote = created.email_queued ? " Email delivery was also queued." : "";
        setMensaje((mode === "copied" ? "Secure Stripe link copied. Waiting for payment…" : "Secure Stripe link shared. Waiting for payment…") + emailNote);
      } else {
        openManualCardCheckout(created.url);
        setMensaje("Complete the card payment in Stripe. Tools4Care is waiting for confirmation…");
      }
      const result = await waitForManualCardCheckout(created.checkout_session_id);
      if (result.status !== "reconciled") throw new Error("Stripe approved the payment, but account reconciliation is still pending.");
      setMetodo("Card"); setMonto(String(amount));
      setTerminalPaymentResult({ sessionId: result.terminal_session_id, amount, cardSaved: result.card_saved });
      setMensaje(`✅ Card payment approved and recorded — ${fmtSafe(amount)}.${result.card_saved ? " Card saved with customer authorization." : ""}`);
      await aplicarCuotasDirect(cliente.id, amount);
      const info = await safeGetCxc(cliente.id);
      if (info) { setSaldoBase(Number(info.saldo || 0)); setResumen?.((current) => ({ ...current, balance: info.saldo, cxc: info })); }
      const newBalance = round2(Number(info?.saldo ?? Math.max(0, saldoActual - amount)));
      setReceiptData({
        clientName: cliente?.nombre || cliente?.negocio || "", creditNumber: getCreditNumber(cliente),
        dateStr: new Date().toLocaleString(), pointOfSaleName: van?.nombre || van?.alias || "",
        amount, prevBalance: saldoActual, newBalance, creditScore: info?.score,
        creditLimit: info?.limite, availableCredit: info?.disponible, cambioDevuelto: 0,
        payments: [{ method: "Stripe card", amount }],
      });
      setPaymentDone(true);
      await cargarCuotasRef.current?.(); await refresh?.();
    } catch (error) {
      setMensaje(`❌ ${error?.message || "The manual card payment could not be completed."}`);
    } finally { setTerminalPaymentBusy(false); }
  }

  async function handleCxCSavedCard(method) {
    const amount = round2(Number(monto || 0));
    if (!amount || amount <= 0) return setMensaje("Enter a valid amount first.");
    if (amount > saldoActual + 0.005) return setMensaje("Card payment cannot exceed the customer's current balance.");
    const approved = window.confirm(`Charge ${(method.brand || "card").toUpperCase()} •••• ${method.last4} for ${fmtSafe(amount)}? Confirm the customer authorized this payment now.`);
    if (!approved) return;
    setTerminalPaymentBusy(true); setMensaje("Charging saved card securely…");
    try {
      const contextId = globalThis.crypto?.randomUUID?.() || makeUUID();
      const result = await chargeSavedPaymentMethod({
        clienteId: cliente.id, paymentMethodId: method.id, vanId: van?.id,
        contextType: "ar_payment", contextId, amountCents: Math.round(amount * 100),
      });
      if (result.status !== "reconciled") throw new Error("Stripe approved the charge, but balance reconciliation is pending.");
      setTerminalPaymentResult({ sessionId: result.terminal_session_id, amount, cardSaved: true });
      await aplicarCuotasDirect(cliente.id, amount);
      const info = await safeGetCxc(cliente.id);
      const newBalance = round2(Number(info?.saldo ?? Math.max(0, saldoActual - amount)));
      setSaldoBase(newBalance); setResumen?.((current) => ({ ...current, balance: newBalance, cxc: info }));
      setReceiptData({
        clientName: cliente?.nombre || cliente?.negocio || "", creditNumber: getCreditNumber(cliente),
        dateStr: new Date().toLocaleString(), pointOfSaleName: van?.nombre || van?.alias || "",
        amount, prevBalance: saldoActual, newBalance, creditScore: info?.score,
        creditLimit: info?.limite, availableCredit: info?.disponible, cambioDevuelto: 0,
        payments: [{ method: `${method.brand || "Card"} •••• ${method.last4}`, amount }],
      });
      setMensaje(`✅ Saved card charged and balance updated — ${fmtSafe(amount)}.`); setPaymentDone(true);
      await cargarCuotasRef.current?.(); await refresh?.();
    } catch (error) { setMensaje(`❌ ${error?.message || "Saved card could not be charged."}`); }
    finally { setTerminalPaymentBusy(false); }
  }

  // 🆕 FUNCIÓN DE POLLING
  function startCheckoutPolling(sessionId, hasFee, baseAmount, feeAmount) {
    if (qrPollingIntervalRef.current) {
      clearInterval(qrPollingIntervalRef.current);
    }

    console.log("🌀 Iniciando polling para session:", sessionId);

    let errorCount = 0;
    const MAX_ERRORS = 3;

    const timeoutId = setTimeout(() => {
      if (qrPollingIntervalRef.current) {
        clearInterval(qrPollingIntervalRef.current);
        qrPollingIntervalRef.current = null;
        setQRPollingActive(false);
        setShowQRModal(false);
        setMensaje("⏰ Payment timeout. Please verify manually.");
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
            setMensaje("❌ Connection error with Stripe. Please verify your configuration.");
          }
          return;
        }

        errorCount = 0;

        console.log("📊 Estado Stripe:", {
          status: res.status,
          paid: res.paid,
          payment_status: res.payment_status,
          session_status: res.session_status
        });

        if (res.paid === true || res.status === "complete") {
          clearInterval(qrPollingIntervalRef.current);
          clearTimeout(timeoutId);
          qrPollingIntervalRef.current = null;
          setQRPollingActive(false);

          const paidAmount = Number(res.amount || 0) / 100;

          // Si hay fee, actualizar el monto base (sin fee)
          const amountToSet = hasFee ? baseAmount : paidAmount;

          if (Number.isFinite(amountToSet) && amountToSet > 0) {
            setMonto(Number(amountToSet.toFixed(2)));
            setMetodo("Card");
            // Money already moved on Stripe's side — lock this amount so it
            // can't be edited out from under the charge. Extra split parts
            // (cash, transfer, etc.) stay open below for the remainder.
            setStripeAmountLocked(true);
          }

          setShowQRModal(false);

          setMensaje(
            "✅ Payment confirmed with Stripe!\n\n" +
            `💰 Amount charged: ${fmtSafe(paidAmount)}\n` +
            (hasFee ? `📊 Base amount: ${fmtSafe(baseAmount)}\n💳 Card fee (${cardFeePercentage}%): ${fmtSafe(feeAmount)}\n\n` : "") +
            "👉 Click 'Record Payment' to complete."
          );

          return;
        }

        if (res.status === "expired") {
          clearInterval(qrPollingIntervalRef.current);
          clearTimeout(timeoutId);
          qrPollingIntervalRef.current = null;
          setQRPollingActive(false);
          setMensaje("❌ Payment session expired.");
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
          setMensaje("❌ Critical error. Please verify your connection and Stripe configuration.");
        }
      }
    }, 3000);
  }

  async function startTerminalCheckoutPolling(checkoutSessionId, hasFee, baseAmount, feeAmount) {
    try {
      const result = await waitForManualCardCheckout(checkoutSessionId, {
        timeoutMs: 15 * 60 * 1000,
        intervalMs: 2000,
      });
      if (result.status !== "reconciled") {
        throw new Error("Stripe aprobó el pago, pero la conciliación de Tools4Care sigue pendiente.");
      }

      const paidAmount = hasFee ? round2(baseAmount + feeAmount) : round2(baseAmount);
      setQRPollingActive(false);
      setShowQRModal(false);
      setTerminalPaymentResult({ sessionId: result.terminal_session_id, amount: baseAmount, cardSaved: result.card_saved });
      setMetodo("Card");
      setMonto(String(baseAmount));
      setMensaje(`✅ Pago por enlace confirmado y aplicado — ${fmtSafe(baseAmount)}.` + (result.card_saved ? " Tarjeta guardada con autorización." : ""));
      await aplicarCuotasDirect(cliente.id, baseAmount);
      const info = await safeGetCxc(cliente.id);
      if (info) {
        setSaldoBase(Number(info.saldo || 0));
        setResumen?.((current) => ({ ...current, balance: info.saldo, cxc: info }));
      }
      const newBalance = round2(Number(info?.saldo ?? Math.max(0, saldoActual - baseAmount)));
      setReceiptData({
        clientName: cliente?.nombre || cliente?.negocio || "", creditNumber: getCreditNumber(cliente),
        dateStr: new Date().toLocaleString(), pointOfSaleName: van?.nombre || van?.alias || "",
        amount: paidAmount, prevBalance: saldoActual, newBalance, creditScore: info?.score,
        creditLimit: info?.limite, availableCredit: info?.disponible, cambioDevuelto: 0,
        payments: [{ method: "Stripe payment link", amount: paidAmount }],
      });
      setPaymentDone(true);
      await cargarCuotasRef.current?.();
      await refresh?.();
    } catch (error) {
      setQRPollingActive(false);
      setShowQRModal(false);
      setMensaje(`❌ ${error?.message || "El pago por enlace no pudo completarse."}`);
    } finally {
      setTerminalPaymentBusy(false);
    }
  }

  // 🆕 CERRAR MODAL QR
  function handleCloseQRModal() {
    if (qrPollingIntervalRef.current) {
      clearInterval(qrPollingIntervalRef.current);
      qrPollingIntervalRef.current = null;
    }
    setQRPollingActive(false);
    setShowQRModal(false);
    setQRCodeData(null);
  }

  // 🆕 LIMPIAR AL DESMONTAR
  useEffect(() => {
    return () => {
      if (qrPollingIntervalRef.current) {
        clearInterval(qrPollingIntervalRef.current);
      }
    };
  }, []);

  // Función guardarAbono
  async function guardarAbono(e) {
    e.preventDefault();

    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setGuardando(true);
    setMensaje("");

    try {
      if (!van || !van.id) throw new Error("You must select a VAN before adding a payment.");

      const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

      const saldoActualUI = round2(Number(saldoBase ?? resumen?.balance ?? cliente?.balance ?? 0));
      const additionalPaymentParts = extraPayments.map((part) => ({
          amount: round2(Number(part.amount || 0)),
          method: paymentMethodLabel(part.method, part.subMethod, part.reference),
          reference: part.method === "Check" ? String(part.reference || "").trim() : null,
          baseMethod: part.method,
        }));
      const rawPaymentParts = terminalPaymentResult
        ? [{ amount: round2(Number(terminalPaymentResult.amount || 0)), method: "Tap to Pay", reference: terminalPaymentResult.sessionId || null, baseMethod: "Card" }, ...additionalPaymentParts]
        : [
            {
              amount: round2(Number(monto || 0)),
              method: paymentMethodLabel(metodo, subMetodo, checkReference),
              reference: metodo === "Check" ? checkReference.trim() : null,
              baseMethod: metodo,
              subMethod: subMetodo,
            },
            ...additionalPaymentParts,
          ];
      if (terminalPaymentResult && rawPaymentParts.length === 0) {
        setMensaje("El pago con tarjeta ya fue registrado. Agrega efectivo, transferencia o cheque solo si el cliente pagará una parte adicional.");
        return;
      }
      if (rawPaymentParts.some((part) => !part.amount || part.amount <= 0)) {
        throw new Error("Every payment source must have an amount greater than 0.");
      }
      if (rawPaymentParts.some((part) => part.baseMethod === "Check" && !part.reference)) {
        throw new Error("Enter the check number or reference for every check payment.");
      }
      if (rawPaymentParts.some((part) => part.baseMethod === "Transfer" && !part.subMethod)) {
        throw new Error("Select the transfer type: Zelle, Cash App, Venmo, or Apple Pay.");
      }
      const montoIngresado = round2(rawPaymentParts.reduce((sum, part) => sum + part.amount, 0));
      if (!montoIngresado || montoIngresado <= 0) throw new Error("Invalid amount. Must be greater than 0.");
      if (saldoActualUI <= 0) { setMensaje(`This client has no pending balance. You must return ${montoIngresado.toFixed(2)} to the client.`); return; }
      if (rawPaymentParts.length > 1 && montoIngresado > saldoActualUI + 0.005) {
        throw new Error("A split payment cannot exceed the customer balance. Adjust the sources to the exact amount being paid.");
      }

      const pagoAplicado = round2(Math.min(montoIngresado, saldoActualUI));
      const cambioDevuelto = round2(montoIngresado - pagoAplicado);
      const appliedPaymentParts = rawPaymentParts.length === 1
        ? [{ ...rawPaymentParts[0], amount: pagoAplicado }]
        : rawPaymentParts;
      const splitPaymentParts = terminalPaymentResult
        ? appliedPaymentParts.filter((part) => part.baseMethod !== "Card")
        : appliedPaymentParts;

      const paymentBatchId = paymentBatchRef.current || makeUUID();
      paymentBatchRef.current = paymentBatchId;
      let storeCashSession = null;
      if (storeMode) {
        if (!usuario?.id) throw new Error("A signed-in cashier is required.");
        if (navigator.onLine) {
          storeCashSession = await resolveOpenStoreCashSession(supabase, van.id, usuario.id);
        } else {
          const storedSessionId = getStoredStoreCashSessionIdForDevice(van.id, getStoreDeviceId());
          storeCashSession = storedSessionId ? { id: storedSessionId } : null;
        }
        if (!storeCashSession?.id) {
          throw new Error("Open the Cash Register on this computer before collecting a store payment.");
        }
      }

      // ── MODO OFFLINE: guardar en cola local ───────────────────
      if (!navigator.onLine) {
        const paidAt = new Date().toISOString();
        for (const part of splitPaymentParts) {
          await guardarPagoOffline({
            cliente_id: cliente.id,
            van_id: van.id,
            monto: part.amount,
            metodo_pago: part.method,
            referencia: part.reference,
            fecha_pago: paidAt,
            transaction_id: makeUUID(),
            payment_batch_id: paymentBatchId,
            store_cash_session_id: storeCashSession?.id || null,
            _cliente_nombre: cliente?.nombre || "",
          });
        }
        const saldoDespues = round2(Math.max(0, saldoActualUI - pagoAplicado));
        setSaldoBase(saldoDespues);
        setMonto("");
        setExtraPayments([]);
        setStripeAmountLocked(false);
        paymentBatchRef.current = null;
        setMensaje(`💾 Payment of $${pagoAplicado.toFixed(2)} saved locally — will sync when connected.`);
        setTimeout(() => { if (typeof onClose === "function") onClose(); }, 2000);
        return;
      }

      const paidAt = new Date().toISOString();
      if (terminalPaymentResult) {
        const finalized = await finalizeTerminalArPayment(terminalPaymentResult.sessionId);
        if (finalized?.status !== "reconciled") throw new Error("The approved card payment could not be finalized.");
      }
      const splitPayment = splitPaymentParts.length > 0 ? await supabase.rpc("record_split_ar_payment", {
        p_cliente_id: cliente.id,
        p_location_id: van.id,
        p_session_id: storeCashSession?.id || null,
        p_parts: splitPaymentParts.map((part) => ({
          amount: part.amount,
          method: part.method,
          reference: part.reference,
          transaction_id: makeUUID(),
        })),
        p_transaction_id: paymentBatchId,
        p_paid_at: paidAt,
      }) : { error: null };
      if (splitPayment.error) throw splitPayment.error;

      const saldoDespues = round2(Math.max(0, saldoActualUI - pagoAplicado));
      setSaldoBase(saldoDespues);
// Aplicar pago a cuotas usando helper compartido
      await aplicarCuotasDirect(cliente.id, pagoAplicado);
      // limpiar input
      setMonto("");
      setCheckReference("");
      setExtraPayments([]);
      setApplyCardFee(false);
      setStripeAmountLocked(false);

      // refrescar CxC/tabla + cuotas
      const info = await safeGetCxc(cliente.id);
      if (info && setResumen) setResumen((r) => ({ ...r, balance: info.saldo, cxc: info }));
      if (cargarCuotasRef.current) cargarCuotasRef.current().catch(() => {});
      if (typeof refresh === "function") await refresh();

      // mostrar pantalla de éxito con opciones de recibo
      const payload = {
        clientName: cliente?.nombre || "",
        creditNumber: getCreditNumber(cliente),
        dateStr: new Date().toLocaleString(),
        pointOfSaleName: van?.nombre || van?.alias || `Van ${van?.id || ""}`,
        amount: pagoAplicado,
        prevBalance: saldoActualUI,
        newBalance: saldoDespues,
        creditScore: info?.score,
        creditLimit: info?.limite,
        availableCredit: info?.disponible,
        cambioDevuelto,
        payments: appliedPaymentParts.map((part) => ({ method: part.method, amount: part.amount })),
      };
      setReceiptData(payload);
      setPaymentDone(true);
      paymentBatchRef.current = null;

    } catch (err) {
      setMensaje("❌ Error saving payment: " + (err?.message || "unknown"));
    } finally {
      setGuardando(false);
      submitLockRef.current = false;
    }
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center z-[9999] p-0 sm:p-4">
        <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-md sm:max-w-2xl h-[100dvh] sm:h-auto sm:max-h-[92vh] overflow-hidden flex flex-col">
          <div className="px-5 py-4 bg-gradient-to-r from-emerald-700 to-green-600 text-white sticky top-0 z-20 shadow-lg sm:px-6">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <DollarSign size={22} />
                  <h3 className="truncate text-xl font-black">Record Payment</h3>
                </div>
                <p className="mt-1 truncate text-sm text-emerald-100">{cliente.nombre}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={guardando}
                aria-label="Close payment"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 disabled:opacity-50"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          <form onSubmit={guardarAbono} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              <div className="mb-4 rounded-2xl bg-gradient-to-r from-slate-950 to-slate-800 px-5 py-5 text-white shadow-lg">
                <div className="text-[11px] font-black uppercase tracking-[0.16em] text-slate-300">Outstanding balance</div>
                <div className={`mt-1 text-5xl font-black tracking-tight ${saldoActual > 0 ? "text-white" : "text-emerald-300"}`}>
                  {cargandoSaldo ? "—" : fmtSafe(saldoActual)}
                </div>
                <div className="mt-2 text-sm text-slate-300">
                  Enter the payment received. The remaining balance updates automatically.
                </div>
              </div>

              {mensaje && (
                <div className={`mb-4 rounded-xl border px-4 py-3 text-sm font-bold ${
                  mensaje.includes("Error") || mensaje.startsWith("❌")
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-blue-200 bg-blue-50 text-blue-800"
                }`}>
                  {mensaje}
                </div>
              )}

              <section className="mb-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 bg-slate-50 px-4 py-3">
                  <div className="font-black text-slate-900">Collect payment</div>
                  <div className="text-xs text-slate-500">Choose a method and confirm each amount.</div>
                </div>
                <div className="space-y-3 p-4">
                  {/* Same rebalance as the Ventas.jsx payment row: the method
                      selector rarely changes and only needs a short label,
                      while the amount field is what gets typed into on every
                      payment — give it the larger, flexible column instead
                      of the smaller fixed one. */}
                  <div className="grid gap-3 sm:grid-cols-[minmax(110px,160px)_minmax(0,1fr)]">
                    <div>
                      <label className="mb-1.5 block text-xs font-black uppercase tracking-wide text-slate-500">Payment method</label>
                      <select
                        aria-label="Payment method"
                        className="min-h-14 w-full rounded-xl border-2 border-slate-300 bg-white px-4 font-bold text-slate-800 outline-none transition-all focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                        value={metodo}
                        disabled={stripeAmountLocked || terminalPaymentBusy || Boolean(terminalPaymentResult)}
                        onChange={e => {
                          setMetodo(e.target.value);
                          setSubMetodo(null);
                          setCheckReference("");
                          setApplyCardFee(false);
                          setMensaje("");
                        }}
                      >
                        <option value="Cash">💵 Cash</option>
                        {!isTenantUser && <option value="Card">💳 Card</option>}
                        <option value="Transfer">🏦 Transfer</option>
                        <option value="Check">🧾 Check</option>
                      </select>
                    </div>
                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label className="text-xs font-black uppercase tracking-wide text-slate-500">Amount</label>
                        {stripeAmountLocked || terminalPaymentResult ? (
                          <span className="text-xs font-black text-emerald-700">🔒 Confirmed via Stripe</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setMonto(String(round2(Math.max(0, saldoActual - extraPayments.reduce((sum, part) => sum + Number(part.amount || 0), 0)))));
                              setMensaje("");
                            }}
                            disabled={terminalPaymentBusy}
                            className="text-xs font-black text-emerald-700 hover:text-emerald-900"
                          >
                            Pay full
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg font-black text-slate-400">$</span>
                        <input
                          aria-label="Payment amount"
                          className="min-h-14 w-full rounded-xl border-2 border-slate-300 bg-white py-3 pl-9 pr-4 text-right text-2xl font-black text-slate-950 outline-none transition-all focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-emerald-50 disabled:text-emerald-800 disabled:border-emerald-300"
                          placeholder="0.00"
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={monto}
                          disabled={stripeAmountLocked || terminalPaymentBusy || Boolean(terminalPaymentResult)}
                          onChange={e => {
                            setMonto(e.target.value);
                            setMensaje("");
                          }}
                          required
                        />
                      </div>
                    </div>
                  </div>
                  {metodo === "Transfer" && (
                    <div className="mt-3 pt-3 border-t border-gray-200">
                      <p className="text-[11px] uppercase text-gray-500 font-semibold mb-2 tracking-wide">Via</p>
                      <div className="flex flex-wrap gap-2">
                        {TRANSFER_SUBS.map((s) => {
                          const active = subMetodo === s.key;
                          return (
                            <button key={s.key} type="button" onClick={() => setSubMetodo(active ? null : s.key)}
                              className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 shadow-sm border-2 ${
                                active ? `${s.color} text-white border-transparent shadow-md` : "bg-white text-gray-600 border-gray-300 hover:border-gray-400"
                              }`}>
                              {s.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {metodo === "Check" && (
                    <div className="mt-3 pt-3 border-t border-amber-200">
                      <label className="text-[11px] uppercase text-amber-700 font-bold mb-1 block">
                        Check number / reference
                      </label>
                      <input
                        aria-label="Check number or reference"
                        value={checkReference}
                        onChange={(e) => {
                          setCheckReference(e.target.value);
                          setMensaje("");
                        }}
                        placeholder="Example: 1042 · Bank name"
                        className="w-full border-2 border-amber-200 rounded-xl px-4 py-3 bg-amber-50 focus:border-amber-500 outline-none"
                      />
                    </div>
                  )}
                  {metodo === "Card" && (
                    <div className="mt-3 rounded-xl border border-purple-200 bg-purple-50 p-3">
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input type="checkbox" checked={applyCardFee} disabled={terminalPaymentBusy || Boolean(terminalPaymentResult)} onChange={(e) => setApplyCardFee(e.target.checked)}
                          className="w-5 h-5 text-purple-600 rounded focus:ring-2 focus:ring-purple-500" />
                        <span className="text-gray-700 font-semibold">
                          💳 Apply card fee ({cardFeePercentage}%)
                          {applyCardFee && Number(monto) > 0 && (
                            <span className="ml-2 font-bold text-purple-600 text-lg">→ Total: {fmtSafe(Number(monto) * (1 + cardFeePercentage / 100))}</span>
                          )}
                        </span>
                      </label>
                      {applyCardFee && (
                        <div className="mt-3 flex items-center gap-3 bg-purple-50 rounded-xl p-3 border-2 border-purple-200">
                          <label className="text-sm text-purple-700 font-bold">Fee %:</label>
                          <input type="number" min="0" max="10" step="0.1" value={cardFeePercentage} disabled={terminalPaymentBusy || Boolean(terminalPaymentResult)}
                            onChange={(e) => setCardFeePercentage(Math.max(0, Math.min(10, Number(e.target.value))))}
                            className="w-20 border-2 border-purple-300 rounded-lg px-3 py-2 text-sm font-bold" />
                          <span className="text-sm text-purple-600 font-semibold">(Fee: {fmtSafe(Number(monto) * (cardFeePercentage / 100))})</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleGenerateQR}
                        disabled={!Number(monto) || stripeAmountLocked || terminalPaymentBusy || Boolean(terminalPaymentResult)}
                        className="mt-3 min-h-11 w-full rounded-xl border border-purple-300 bg-white px-4 text-sm font-black text-purple-700 transition-colors hover:bg-purple-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {stripeAmountLocked ? "🔒 Stripe charge confirmed" : "Generate Stripe QR"}
                      </button>
                      <button
                        type="button"
                        onClick={handleCxCTapToPay}
                        disabled={!Number(monto) || terminalPaymentBusy || Boolean(terminalPaymentResult)}
                        className="mt-2 min-h-12 w-full rounded-xl bg-gradient-to-r from-blue-700 to-indigo-700 px-4 text-sm font-black text-white shadow-md transition-all hover:from-blue-800 hover:to-indigo-800 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {terminalPaymentBusy ? "Waiting for secure payment…" : terminalPaymentResult ? "✓ Tap to Pay recorded" : "Tap to Pay balance"}
                      </button>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button type="button" onClick={() => handleCxCManualCard(false)}
                          disabled={!Number(monto) || terminalPaymentBusy || Boolean(terminalPaymentResult)}
                          className="min-h-11 rounded-xl bg-slate-800 px-4 text-sm font-black text-white hover:bg-slate-900 disabled:opacity-40">
                          Enter card securely
                        </button>
                        <button type="button" onClick={() => handleCxCManualCard(true)}
                          disabled={!Number(monto) || terminalPaymentBusy || Boolean(terminalPaymentResult)}
                          className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-black text-slate-700 hover:bg-slate-100 disabled:opacity-40">
                          Send payment link
                        </button>
                      </div>
                      {savedPaymentMethods.length > 0 && (
                        <div className="mt-3 rounded-xl border border-blue-200 bg-white p-3">
                          <div className="text-[11px] font-black uppercase tracking-wide text-slate-500">Cards on file · tap to charge</div>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {savedPaymentMethods.map((method) => (
                              <button type="button" key={method.id} onClick={() => handleCxCSavedCard(method)}
                                disabled={terminalPaymentBusy || Boolean(terminalPaymentResult)}
                                className="rounded-full border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-black text-blue-800 hover:bg-blue-100 disabled:opacity-40">
                                {(method.brand || "Card").toUpperCase()} •••• {method.last4} · Charge
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <p className="mt-2 text-xs text-slate-500">
                        Opens Tools4Care Pay. The customer can optionally authorize saving the card, and an approved payment is recorded to CxC automatically.
                      </p>
                    </div>
                  )}

                  {extraPayments.length > 0 && (
                    <div className="mt-4 space-y-3 border-t-2 border-emerald-100 pt-4">
                      {extraPayments.map((part, index) => (
                        <div key={part.id} className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/60 p-3">
                          <div className="mb-2 flex items-center justify-between gap-3">
                            <span className="text-sm font-black text-emerald-900">Payment source {index + 2}</span>
                            <button
                              type="button"
                              onClick={() => setExtraPayments((current) => current.filter((item) => item.id !== part.id))}
                              className="rounded-lg px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50"
                            >Remove</button>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-[1fr_0.8fr]">
                            <select
                              aria-label={`Payment source ${index + 2} method`}
                              value={part.method}
                              onChange={(event) => {
                                setExtraPayments((current) => current.map((item) => item.id === part.id ? { ...item, method: event.target.value, reference: "", subMethod: null } : item));
                                setMensaje("");
                              }}
                              className="min-h-12 rounded-xl border-2 border-emerald-200 bg-white px-3 font-semibold outline-none focus:border-emerald-500"
                            >
                              <option value="Cash">💵 Cash</option>
                              {!isTenantUser && <option value="Card">💳 Card</option>}
                              <option value="Transfer">🏦 Transfer</option>
                              <option value="Check">🧾 Check</option>
                            </select>
                            <input
                              aria-label={`Payment source ${index + 2} amount`}
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={part.amount}
                              onChange={(event) => {
                                setExtraPayments((current) => current.map((item) => item.id === part.id ? { ...item, amount: event.target.value } : item));
                                setMensaje("");
                              }}
                              placeholder="$0.00"
                              className="min-h-12 rounded-xl border-2 border-emerald-200 bg-white px-3 text-right text-lg font-black outline-none focus:border-emerald-500"
                              required
                            />
                          </div>
                          {part.method === "Check" && (
                            <input
                              aria-label={`Payment source ${index + 2} check number or reference`}
                              value={part.reference || ""}
                              onChange={(event) => {
                                setExtraPayments((current) => current.map((item) => item.id === part.id ? { ...item, reference: event.target.value } : item));
                                setMensaje("");
                              }}
                              placeholder="Check number / bank reference"
                              className="mt-2 min-h-11 w-full rounded-xl border-2 border-amber-200 bg-white px-3 outline-none focus:border-amber-500"
                              required
                            />
                          )}
                          {part.method === "Transfer" && (
                            <select
                              aria-label={`Payment source ${index + 2} transfer service`}
                              value={part.subMethod || ""}
                              onChange={(event) => setExtraPayments((current) => current.map((item) => item.id === part.id ? { ...item, subMethod: event.target.value || null } : item))}
                              className="mt-2 min-h-11 w-full rounded-xl border-2 border-blue-200 bg-white px-3 font-semibold text-blue-800 outline-none focus:border-blue-500"
                            >
                              <option value="">Select transfer service (optional)</option>
                              {TRANSFER_SUBS.map((option) => (
                                <option key={option.key} value={option.key}>{option.label}</option>
                              ))}
                            </select>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="button"
                      disabled={extraPayments.length >= 3}
                      onClick={() => {
                        setExtraPayments((current) => [...current, { id: makeUUID(), method: "Card", amount: "", reference: "" }]);
                        setMensaje("");
                      }}
                      className="min-h-11 rounded-xl border-2 border-emerald-500 bg-white px-4 font-black text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >+ Split payment</button>
                    {extraPayments.length > 0 && (
                      <div className="rounded-xl bg-slate-900 px-4 py-2 text-right text-white">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-slate-300">Combined payment</div>
                        <div className="text-2xl font-black">{fmtSafe(totalPaymentAmount)}</div>
                      </div>
                    )}
                  </div>
                </div>
              </section>

              <section className="mb-3 overflow-hidden rounded-2xl border border-blue-200 bg-blue-50">
                <div className="grid grid-cols-2 divide-x divide-blue-200">
                  <div className="px-4 py-3">
                    <div className="text-[10px] font-black uppercase tracking-wide text-slate-500">Paid now</div>
                    <div className="mt-0.5 text-2xl font-black text-slate-950">{fmtSafe(totalPaymentAmount)}</div>
                  </div>
                  <div className="px-4 py-3 text-right">
                    <div className="text-[10px] font-black uppercase tracking-wide text-slate-500">
                      {excedente > 0 ? "Change to return" : "Remaining balance"}
                    </div>
                    <div className={`mt-0.5 text-2xl font-black ${excedente > 0 ? "text-orange-700" : remainingBalance > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                      {fmtSafe(excedente > 0 ? excedente : remainingBalance)}
                    </div>
                  </div>
                </div>
              </section>

              <button
                type="button"
                onClick={() => setShowCustomerPaymentSummary(true)}
                disabled={totalPaymentAmount <= 0}
                className="mb-3 flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl border-2 border-blue-300 bg-gradient-to-r from-white to-blue-50 px-4 py-3 text-left text-blue-950 shadow-sm transition-all hover:from-blue-50 hover:to-indigo-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-lg text-white">👤</span>
                  <span>
                    <span className="block font-black">Show summary to customer</span>
                    <span className="block text-xs font-normal text-blue-700">Balance, payment sources and remaining amount</span>
                  </span>
                </span>
                <span className="shrink-0 text-xl text-blue-600">→</span>
              </button>

              <details className="mb-3 overflow-hidden rounded-xl border border-slate-200 bg-white">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-black text-slate-700">
                  <span>Account and payment details</span>
                  <span className="text-slate-400">⌄</span>
                </summary>
                <div className="grid grid-cols-3 gap-2 border-t border-slate-100 bg-slate-50 p-3">
                  <div className="rounded-lg bg-white p-3">
                    <div className="text-[9px] font-black uppercase tracking-wide text-slate-400">Balance</div>
                    <div className="mt-1 text-sm font-black text-red-700">{fmtSafe(saldoActual)}</div>
                  </div>
                  <div className="rounded-lg bg-white p-3">
                    <div className="text-[9px] font-black uppercase tracking-wide text-slate-400">Credit limit</div>
                    <div className="mt-1 text-sm font-black text-blue-700">{fmtSafe(limite)}</div>
                  </div>
                  <div className="rounded-lg bg-white p-3">
                    <div className="text-[9px] font-black uppercase tracking-wide text-slate-400">Available</div>
                    <div className={`mt-1 text-sm font-black ${disponible >= 0 ? "text-emerald-700" : "text-red-700"}`}>{fmtSafe(disponible)}</div>
                  </div>
                </div>
              </details>

{/* 🆕 INDICADOR DE COBERTURA DE ACUERDOS */}
{cuotasPendientes.length > 0 && (
  <details className="mb-3 overflow-hidden rounded-xl border border-indigo-200 bg-indigo-50">
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
      <h5 className="font-bold text-indigo-900 flex items-center gap-2 text-sm">
        📋 Payment Agreements
        <span className="bg-indigo-200 text-indigo-800 px-2 py-0.5 rounded-full text-xs font-bold">
          {cuotasPendientes.length} pending
        </span>
      </h5>
      <span className="text-sm font-bold text-indigo-700">
        Total: ${coberturaCuotas.totalPendiente.toFixed(2)}
      </span>
    </summary>
    <div className="border-t border-indigo-200 p-4">

{/* Lista de cuotas — SIEMPRE VISIBLE */}
    <div className="space-y-2">
      {cuotasPendientes.map((cuota, i) => {
        // Buscar cobertura solo si hay monto ingresado
        const cobertura = totalPaymentAmount > 0
          ? coberturaCuotas.cuotas.find(c => c.id === cuota.id)
          : null;

        const pendiente = Math.round((cuota.monto - cuota.monto_pagado) * 100) / 100;
        const vencida = cuota.estado === "vencida";
        const fechaStr = cuota.fecha_vencimiento
          ? new Date(cuota.fecha_vencimiento).toLocaleDateString("en-US", { month: "short", day: "numeric" })
          : "—";
        const status = cobertura?.status || "neutral";

        return (
          <div
            key={cuota.id}
            className={`flex items-center gap-3 p-2.5 rounded-lg border-2 transition-all ${
              status === "pagada"
                ? "bg-green-50 border-green-300"
                : status === "parcial"
                ? "bg-yellow-50 border-yellow-300"
                : vencida
                ? "bg-red-50 border-red-200"
                : "bg-white border-gray-200"
            }`}
          >
            {/* Icono */}
            <div className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold ${
              status === "pagada" ? "bg-green-500"
                : status === "parcial" ? "bg-yellow-500"
                : vencida ? "bg-red-400"
                : "bg-indigo-400"
            }`}>
              {status === "pagada" ? "✓" : status === "parcial" ? "½" : (i + 1)}
            </div>

            {/* Info */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-gray-900">#{cuota.numero_cuota}</span>
                {vencida && (
                  <span className="text-[10px] bg-red-500 text-white px-1.5 py-0.5 rounded font-bold">OVERDUE</span>
                )}
                <span className="text-xs text-gray-500">{fechaStr}</span>
              </div>
              {/* Barra progreso — solo si hay cobertura calculada */}
              {cobertura && status !== "sin_cubrir" && (
                <div className="mt-1 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      status === "pagada" ? "bg-green-500" : "bg-yellow-500"
                    }`}
                    style={{ width: `${Math.min(100, (cobertura.aplicado / pendiente) * 100)}%` }}
                  />
                </div>
              )}
            </div>

            {/* Monto */}
            <div className="text-right shrink-0">
              {status === "pagada" ? (
                <span className="text-sm font-bold text-green-700">${pendiente.toFixed(2)} ✅</span>
              ) : status === "parcial" ? (
                <div>
                  <span className="text-sm font-bold text-yellow-700">${cobertura.aplicado.toFixed(2)}</span>
                  <span className="text-xs text-gray-500"> / ${pendiente.toFixed(2)}</span>
                </div>
              ) : (
                <span className={`text-sm font-semibold ${vencida ? "text-red-600" : "text-gray-700"}`}>
                  ${pendiente.toFixed(2)}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>

    {/* Hint cuando no hay monto ingresado */}
    {totalPaymentAmount === 0 && (
      <div className="mt-3 text-center text-xs text-indigo-500 font-semibold py-2 border-t border-indigo-100">
        💡 Enter an amount above to see payment coverage
      </div>
    )}

    {/* Resumen + sugerencia */}
    {totalPaymentAmount > 0 && (
      <div className={`mt-3 p-3 rounded-lg border-2 ${
        coberturaCuotas.cuotas.every(c => c.status === "pagada")
          ? "bg-green-100 border-green-400 text-green-900"
          : coberturaCuotas.cuotas.some(c => c.status !== "sin_cubrir")
          ? "bg-yellow-100 border-yellow-400 text-yellow-900"
          : "bg-gray-100 border-gray-300 text-gray-700"
      }`}>
        <p className="text-sm font-bold">
          {(() => {
            const pagadas = coberturaCuotas.cuotas.filter(c => c.status === "pagada").length;
            const parciales = coberturaCuotas.cuotas.filter(c => c.status === "parcial").length;
            const total = cuotasPendientes.length;
            const montoNum = totalPaymentAmount;

            if (montoNum >= coberturaCuotas.totalPendiente) {
              return `🎉 Covers ALL ${total} installments! Agreement fully paid.`;
            }
            if (pagadas > 0 && parciales > 0) {
              const parcialC = coberturaCuotas.cuotas.find(c => c.status === "parcial");
              return `✅ Covers ${pagadas} installment${pagadas > 1 ? "s" : ""} + partial on #${parcialC?.numero_cuota}`;
            }
            if (pagadas > 0) {
              return `✅ Covers ${pagadas} of ${total} installment${total > 1 ? "s" : ""} fully.`;
            }
            if (parciales > 0) {
              const parcialC = coberturaCuotas.cuotas.find(c => c.status === "parcial");
              return `⚠️ Partial on #${parcialC?.numero_cuota} — $${parcialC?.quedaPendiente.toFixed(2)} still needed`;
            }
            return "";
          })()}
        </p>

        {/* Botón sugerencia: completar siguiente cuota */}
        {(() => {
          const parcial = coberturaCuotas.cuotas.find(c => c.status === "parcial");
          const sinCubrir = coberturaCuotas.cuotas.find(c => c.status === "sin_cubrir");
          const siguiente = parcial || sinCubrir;
          if (!siguiente) return null;

          const faltante = parcial ? parcial.quedaPendiente : siguiente.pendiente;
          const sugerido = Math.round((totalPaymentAmount + faltante) * 100) / 100;

          return (
            <button
              type="button"
              onClick={() => setMonto(String(Math.round((Number(monto || 0) + faltante) * 100) / 100))}
              className="mt-2 text-xs underline font-semibold hover:opacity-80"
            >
              💡 Add ${faltante.toFixed(2)} to complete next → ${sugerido.toFixed(2)}
            </button>
          );
        })()}
      </div>
    )}
  </div>
  </details>
)}
              <div className="h-2" />
            </div>

            <div className="shrink-0 border-t border-slate-200 bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-[0_-8px_24px_rgba(15,23,42,0.08)] sm:p-4">
              <div className="flex gap-3">
                <button
                  type="button"
                  className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 font-black text-slate-700 transition-colors hover:bg-slate-50"
                  onClick={onClose}
                  disabled={guardando}
                >
                  <X size={20} />
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={guardando || cargandoSaldo || saldoActual <= 0 || totalPaymentAmount <= 0}
                  className="flex min-h-14 flex-[2] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-green-600 px-5 text-base font-black text-white shadow-lg transition-all hover:from-emerald-700 hover:to-green-700 disabled:cursor-not-allowed disabled:from-slate-300 disabled:to-slate-400"
                >
                  {terminalPaymentResult && extraPayments.length === 0 ? (
                    <><Check size={20} />Record Payment</>
                  ) : terminalPaymentResult ? (
                    <><Check size={20} />Record additional payment</>
                  ) : guardando ? (
                    <><div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>Processing...</>
                  ) : (
                    <><Check size={20} />Record Payment</>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {showCustomerPaymentSummary && (
        <div className="fixed inset-0 z-[99998] flex flex-col overflow-hidden bg-gradient-to-b from-slate-950 via-blue-950 to-slate-900 text-white">
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-white/10 bg-slate-950/90 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-200">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              Customer payment summary
            </div>
            <button
              type="button"
              onClick={() => setShowCustomerPaymentSummary(false)}
              className="rounded-lg bg-white/10 px-4 py-2 text-sm font-black text-white hover:bg-white/20"
            >
              Close
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 sm:p-8">
            <div className="mx-auto max-w-3xl space-y-4">
              <div className="py-4 text-center">
                <div className="text-xs font-black uppercase tracking-[0.24em] text-blue-300">Account payment</div>
                <div className="mt-2 text-3xl font-black sm:text-4xl">{cliente.nombre}</div>
                <div className="mt-1 text-sm text-slate-400">{new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</div>
              </div>

              <div className="rounded-3xl border border-white/10 bg-white/10 p-5 text-center shadow-2xl backdrop-blur sm:p-7">
                <div className="text-xs font-black uppercase tracking-[0.18em] text-slate-300">Balance after payment</div>
                <div className={`mt-2 text-6xl font-black tracking-tight sm:text-7xl ${remainingBalance > 0 ? "text-amber-300" : "text-emerald-300"}`}>
                  {fmtSafe(remainingBalance)}
                </div>
                <div className="mx-auto mt-5 grid max-w-xl grid-cols-2 divide-x divide-white/10 rounded-2xl bg-black/20">
                  <div className="p-4">
                    <div className="text-[10px] font-black uppercase tracking-wide text-slate-400">Previous balance</div>
                    <div className="mt-1 text-2xl font-black text-white">{fmtSafe(saldoActual)}</div>
                  </div>
                  <div className="p-4">
                    <div className="text-[10px] font-black uppercase tracking-wide text-slate-400">Payment today</div>
                    <div className="mt-1 text-2xl font-black text-emerald-300">− {fmtSafe(Math.min(totalPaymentAmount, saldoActual))}</div>
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/10">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                  <span className="font-black">Payment breakdown</span>
                  <span className="text-sm font-bold text-blue-200">{paymentPreviewParts.length} {paymentPreviewParts.length === 1 ? "source" : "sources"}</span>
                </div>
                <div className="divide-y divide-white/10">
                  {paymentPreviewParts.map((part, index) => (
                    <div key={`${part.method}-${index}`} className="flex items-center justify-between gap-4 px-4 py-4">
                      <span className="font-bold text-slate-200">{part.method}</span>
                      <span className="text-xl font-black text-white">{fmtSafe(part.amount)}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between bg-black/20 px-4 py-4">
                  <span className="font-black text-slate-300">Total received</span>
                  <span className="text-2xl font-black text-emerald-300">{fmtSafe(totalPaymentAmount)}</span>
                </div>
              </div>

              {excedente > 0 && (
                <div className="rounded-2xl border-2 border-orange-400 bg-orange-500/20 p-5 text-center">
                  <div className="text-xs font-black uppercase tracking-wide text-orange-200">Change to return</div>
                  <div className="mt-1 text-4xl font-black text-orange-300">{fmtSafe(excedente)}</div>
                </div>
              )}

              <div className="pb-5 pt-2 text-center text-xs text-slate-400">
                Please review the amounts before the payment is recorded.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pantalla de éxito con opciones de recibo */}
      {paymentDone && receiptData && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center z-[99999] p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="p-6 bg-gradient-to-r from-green-500 to-emerald-500 text-white text-center">
              <div className="text-5xl mb-2">✅</div>
              <h3 className="text-2xl font-black">Payment Recorded!</h3>
              <p className="text-green-100 mt-1">{receiptData.clientName}</p>
            </div>
            <div className="p-6 space-y-3">
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div className="bg-gray-50 rounded-xl p-4 text-center border-2 border-gray-200">
                  <div className="text-xs text-gray-500 uppercase font-bold">Paid</div>
                  <div className="text-2xl font-black text-green-600">${receiptData.amount.toFixed(2)}</div>
                </div>
                <div className={`rounded-xl p-4 text-center border-2 ${receiptData.newBalance > 0 ? "bg-red-50 border-red-200" : "bg-green-50 border-green-200"}`}>
                  <div className="text-xs text-gray-500 uppercase font-bold">New Balance</div>
                  <div className={`text-2xl font-black ${receiptData.newBalance > 0 ? "text-red-600" : "text-green-600"}`}>
                    ${receiptData.newBalance.toFixed(2)}
                  </div>
                </div>
              </div>
              {Number.isFinite(Number(receiptData.creditScore)) && (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-blue-100 bg-blue-50 p-3 text-center">
                  <div><div className="text-[10px] font-bold uppercase text-blue-500">Score</div><div className="font-black text-blue-900">{receiptData.creditScore}</div></div>
                  <div><div className="text-[10px] font-bold uppercase text-blue-500">Limit</div><div className="font-black text-blue-900">{fmtCurrency(receiptData.creditLimit)}</div></div>
                  <div><div className="text-[10px] font-bold uppercase text-blue-500">Available</div><div className="font-black text-emerald-700">{fmtCurrency(receiptData.availableCredit)}</div></div>
                </div>
              )}
              {receiptData.cambioDevuelto > 0 && (
                <div className="bg-orange-50 border-2 border-orange-300 rounded-xl p-3 text-center">
                  <span className="font-bold text-orange-700">⚠️ Return ${receiptData.cambioDevuelto.toFixed(2)} to customer</span>
                </div>
              )}
              {receiptData.payments?.length > 1 && (
                <div className="rounded-xl border-2 border-blue-100 bg-blue-50 p-3">
                  <div className="mb-2 text-xs font-black uppercase tracking-wide text-blue-800">Payment breakdown</div>
                  <div className="space-y-1">
                    {receiptData.payments.map((payment, index) => (
                      <div key={`${payment.method}-${index}`} className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-semibold text-slate-700">{payment.method}</span>
                        <span className="font-black text-slate-950">{fmtSafe(payment.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-center text-sm text-gray-500 font-semibold pt-1">Send receipt to client?</p>
              <div className="grid grid-cols-2 gap-3">
                {cliente?.telefono && (
                  <button
                    onClick={async () => {
                      const brand = isTenantUser ? await resolveTenantBrand(usuario.tenant_id) : null;
                      const text = composePaymentMessageEN({
                        ...receiptData,
                        storeUrl: !isTenantUser ? "https://tools4care.com/store" : null,
                        companyName: brand?.nombre || null,
                      });
                      const res = await sendSmsIfPossible({ phone: cliente.telefono, text });
                      if (res?.copied) toast.info("Text copied — open Messages and paste.");
                      else toast.success("SMS sent!");
                      onClose();
                    }}
                    className="bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-bold py-4 rounded-xl flex items-center justify-center gap-2 shadow-lg transition-all"
                  >
                    💬 Send SMS
                  </button>
                )}
                {cliente?.email && (
                  <button
                    onClick={async () => {
                      const brand = isTenantUser ? await resolveTenantBrand(usuario.tenant_id) : null;
                      const brandName = brand?.nombre || COMPANY_NAME;
                      const subject = `${brandName} — Payment ${new Date().toLocaleDateString()}`;
                      const text = composePaymentMessageEN({
                        ...receiptData,
                        storeUrl: !isTenantUser ? "https://tools4care.com/store" : null,
                        companyName: brand?.nombre || null,
                      });
                      const res = await sendEmailSmart({ to: cliente.email, subject, html: text, text, from: brand?.email || null, company: brandName });
                      if (res?.via === "mailto-copy") toast.info("Email copied — open your email app and paste.");
                      else toast.success("Email sent!");
                      onClose();
                    }}
                    className="bg-gradient-to-r from-purple-500 to-purple-600 hover:from-purple-600 hover:to-purple-700 text-white font-bold py-4 rounded-xl flex items-center justify-center gap-2 shadow-lg transition-all"
                  >
                    ✉️ Send Email
                  </button>
                )}
                {!cliente?.telefono && !cliente?.email && (
                  <p className="col-span-2 text-center text-gray-400 text-sm">No phone or email on file.</p>
                )}
              </div>
              <button
                onClick={onClose}
                className="w-full mt-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold py-3 rounded-xl transition-all"
              >
                Done without sending
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🆕 MODAL QR */}
      {showQRModal && (
        <div className="fixed inset-0 z-[99999] bg-black/90 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-gradient-to-r from-purple-600 to-indigo-600 text-white p-5 flex items-center justify-between">
              <h3 className="font-bold text-xl flex items-center gap-2">
                💳 Card Payment - Stripe
              </h3>
              <button
                className="text-white hover:bg-white/20 w-10 h-10 rounded-full transition-colors flex items-center justify-center"
                onClick={handleCloseQRModal}
              >
                ✖️
              </button>
            </div>

            <div className="p-6 text-center space-y-5">
              {applyCardFee ? (
                <div className="space-y-3 bg-gradient-to-br from-purple-50 to-indigo-50 rounded-xl p-4 border-2 border-purple-200">
                  <div className="text-sm text-gray-600 font-semibold">Base Amount</div>
                  <div className="text-2xl font-bold text-gray-900">{fmtSafe(monto)}</div>
                  
                  <div className="text-sm text-purple-700 font-bold">+ Card Fee ({cardFeePercentage}%)</div>
                  <div className="text-xl font-bold text-purple-700">{fmtSafe(Number(monto) * (cardFeePercentage / 100))}</div>
                  
                  <div className="border-t-2 border-purple-300 pt-3 mt-3">
                    <div className="text-sm text-gray-600 font-semibold">Total to Charge</div>
                    <div className="text-4xl font-bold text-gray-900 mt-1">{fmtSafe(qrAmount)}</div>
                  </div>
                </div>
              ) : (
                <div className="text-3xl font-bold text-gray-900 bg-gradient-to-br from-blue-50 to-indigo-50 rounded-xl p-5 border-2 border-blue-200">
                  Amount to Pay: {fmtSafe(qrAmount)}
                </div>
              )}

              {qrCodeData && (
                <div className="bg-white p-5 rounded-2xl border-4 border-purple-300 inline-block shadow-xl">
                  <img 
                    src={qrCodeData} 
                    alt="QR Code de pago" 
                    className="w-72 h-72"
                  />
                </div>
              )}

              <div className="space-y-3 bg-blue-50 rounded-xl p-4 border-2 border-blue-200">
                <p className="text-gray-900 font-bold text-lg">
                  📱 Scan the QR code with your phone
                </p>
                <p className="text-gray-700">
                  The client can pay securely with their card
                </p>
                {applyCardFee && (
                  <p className="text-purple-700 font-bold text-sm">
                    ⚠️ Amount includes {cardFeePercentage}% processing fee
                  </p>
                )}
              </div>

              {qrPollingActive && (
                <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border-2 border-blue-300 rounded-xl p-4 shadow-inner">
                  <div className="flex items-center justify-center gap-3 text-blue-800">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-800"></div>
                    <span className="font-bold">Waiting for payment confirmation...</span>
                  </div>
                </div>
              )}

              <div className="pt-4">
                <button
                  onClick={handleCloseQRModal}
                  className="w-full bg-gradient-to-r from-gray-600 to-gray-700 hover:from-gray-700 hover:to-gray-800 text-white px-6 py-4 rounded-xl font-bold transition-all shadow-lg"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
