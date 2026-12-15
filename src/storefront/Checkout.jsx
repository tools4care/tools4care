import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { loadStripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  PaymentRequestButtonElement,
  useStripe,
  useElements,
} from "@stripe/react-stripe-js";
import { supabase, supabaseUrl, supabaseAnonKey } from "../supabaseClient";
import { getAnonId } from "../utils/anon";
import { DEFAULT_SHIPPING_SETTINGS, geocodeUsZip, haversineMiles, localDeliveryQuote, normalizeShippingSettings } from "../lib/onlineShipping";

const stripePromise = loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY);
const FN_URL = `${supabaseUrl}/functions/v1/create_payment_intent`;
const MIN_PAYMENT_CENTS = 50;

async function sendOrderEmail({ to, subject, html }) {
  const url = `${supabaseUrl}/functions/v1/send-order-email`;
  const payload = { to, subject, html };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify(payload),
    });
    if (res.ok) return { ok: true, data: await res.json() };
  } catch {}
  try {
    const { data, error } = await supabase.functions.invoke("send-order-email", {
      body: payload,
    });
    if (error) return { ok: false, error };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e };
  }
}

const escapeHtml = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const fmt = (n) =>
  (Number(n) || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function buildOrderEmail({ orderId, amounts, items, shipping, paymentIntent }) {
  const name = escapeHtml(shipping?.name || "Customer");
  const when = new Date().toLocaleString("en-US", { hour12: true });
  const addr = [
    shipping?.address1,
    shipping?.address2,
    [shipping?.city, shipping?.state, shipping?.zip].filter(Boolean).join(", "),
    shipping?.country || "US",
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join("<br>");
  const itemRows = (items || [])
    .map((it, idx) => {
      const title = escapeHtml(it.producto?.nombre || it.nombre || `#${it.producto_id}`);
      const brand = escapeHtml(it.producto?.marca || it.marca || "");
      const code = escapeHtml(it.producto?.codigo || it.codigo || "");
      const meta = [brand, code].filter(Boolean).join(" • ");
      const qty = Number(it.qty || 0);
      const unit = Number(it.producto?.precio ?? it.precio_unit ?? 0);
      const line = qty * unit;
      const zebra = idx % 2 === 1 ? "background:#fafafa;" : "";
      return `
        <tr style="${zebra}">
          <td style="padding:10px 8px;vertical-align:top">
            <div style="font-weight:600">${title}</div>
            ${meta ? `<div style="color:#6b7280;font-size:12px;margin-top:2px">${meta}</div>` : ""}
          </td>
          <td align="right" style="padding:10px 8px;white-space:nowrap;vertical-align:top">${qty}</td>
          <td align="right" style="padding:10px 8px;white-space:nowrap;vertical-align:top">$${fmt(unit)}</td>
          <td align="right" style="padding:10px 8px;white-space:nowrap;vertical-align:top"><b>$${fmt(line)}</b></td>
        </tr>`;
    })
    .join("");
  const html = `<!doctype html>
<html>
<head><meta charset="UTF-8" /></head>
<body style="margin:0;background:#f6f7f9;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:24px 12px;">
    <tr><td align="center">
      <table width="600" style="max-width:600px;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td style="padding:20px 24px;background:#111827;color:#fff;font-family:sans-serif;font-size:18px;font-weight:700;">Tools4care</td></tr>
        <tr><td style="padding:24px;font-family:sans-serif;color:#111827;">
          <h1 style="margin:0 0 8px;font-size:22px;">Order #${orderId} confirmed 🎉</h1>
          <p style="margin:0 0 16px;color:#374151;font-size:14px;">Thanks, <b>${name}</b>. We received your order.</p>
          <table width="100%" style="font-size:14px;color:#111827;">
            <tr><td style="padding:8px 0;color:#6b7280;">Date</td><td align="right">${escapeHtml(when)}</td></tr>
            <tr><td style="padding:8px 0;color:#6b7280;">Payment ID</td><td align="right">${escapeHtml(paymentIntent?.id || "-")}</td></tr>
          </table>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0;" />
          <h3 style="margin:0 0 8px;font-size:16px;">Items</h3>
          <table width="100%" style="border-collapse:collapse;font-size:14px;border:1px solid #e5e7eb;border-radius:8px;">
            <thead><tr style="background:#f3f4f6"><th align="left" style="padding:10px 8px;color:#6b7280;">Item</th><th align="right" style="padding:10px 8px;color:#6b7280;">Qty</th><th align="right" style="padding:10px 8px;color:#6b7280;">Unit</th><th align="right" style="padding:10px 8px;color:#6b7280;">Total</th></tr></thead>
            <tbody>${itemRows}</tbody>
          </table>
          <table width="100%" style="font-size:14px;margin-top:12px;">
            <tr><td>Subtotal</td><td align="right">$${fmt(amounts.subtotal)}</td></tr>
            ${amounts.discount ? `<tr><td style="color:#b91c1c;">Discount</td><td align="right" style="color:#b91c1c;">- $${fmt(amounts.discount)}</td></tr>` : ""}
            <tr><td>Shipping</td><td align="right">$${fmt(amounts.shipping)}</td></tr>
            <tr><td>Taxes</td><td align="right">$${fmt(amounts.taxes)}</td></tr>
            <tr><td style="border-top:1px solid #e5e7eb;"><b>Total</b></td><td align="right" style="border-top:1px solid #e5e7eb;"><b>$${fmt(amounts.total)}</b></td></tr>
          </table>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0;" />
          <h3 style="margin:0 0 8px;font-size:16px;">Shipping address</h3>
          <div style="color:#374151;font-size:14px;line-height:1.5;">${addr || "—"}</div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { html };
}
function buildAdminNotificationEmail({ orderId, amounts, items, shipping, paymentIntent }) {
  const when = new Date().toLocaleString("en-US", { hour12: true });
  const name = escapeHtml(shipping?.name || "Customer");
  const email = escapeHtml(shipping?.email || "—");
  const phone = escapeHtml(shipping?.phone || "—");
  const addr = [
    shipping?.address1,
    shipping?.address2,
    [shipping?.city, shipping?.state, shipping?.zip].filter(Boolean).join(", "),
    shipping?.country || "US",
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join("<br>");
  const itemsList = (items || [])
    .map((it) => {
      const title = escapeHtml(it.producto?.nombre || it.nombre || `#${it.producto_id}`);
      const qty = Number(it.qty || 0);
      const unit = Number(it.producto?.precio ?? it.precio_unit ?? 0);
      const line = qty * unit;
      return `<li><b>${qty}x</b> ${title} — $${fmt(unit)} = <b>$${fmt(line)}</b></li>`;
    })
    .join("");
  const html = `<!doctype html>
<html>
<head><meta charset="UTF-8" /></head>
<body style="margin:0;background:#f6f7f9;font-family:sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:24px 12px;">
    <tr><td align="center">
      <table width="600" style="max-width:600px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;">
        <tr><td style="padding:20px 24px;background:#059669;color:#fff;font-size:20px;font-weight:700;">New Order</td></tr>
        <tr><td style="padding:24px;color:#111827;">
          <h1 style="margin:0 0 8px;font-size:22px;color:#059669;">Order #${orderId}</h1>
          <p style="margin:0 0 16px;color:#6b7280;font-size:14px;">${escapeHtml(when)}</p>
          <table width="100%" style="font-size:14px;margin-bottom:20px;">
            <tr><td style="padding:8px 0;color:#6b7280;width:140px;">Payment ID</td><td style="padding:8px 0;"><code style="background:#f3f4f6;padding:2px 6px;border-radius:4px;font-size:12px;">${escapeHtml(paymentIntent?.id || "-")}</code></td></tr>
            <tr><td style="padding:8px 0;color:#6b7280;">Customer</td><td style="padding:8px 0;"><b>${name}</b></td></tr>
            <tr><td style="padding:8px 0;color:#6b7280;">Email</td><td style="padding:8px 0;">${email}</td></tr>
            <tr><td style="padding:8px 0;color:#6b7280;">Phone</td><td style="padding:8px 0;">${phone}</td></tr>
            <tr><td style="padding:8px 0;color:#6b7280;vertical-align:top;">Address</td><td style="padding:8px 0;line-height:1.5;">${addr || "—"}</td></tr>
          </table>
          <h3 style="margin:0 0 12px;font-size:16px;">Items</h3>
          <ul style="list-style:none;padding:0;margin:0 0 20px;font-size:14px;">${itemsList || "<li>No items</li>"}</ul>
          <table width="100%" style="font-size:14px;background:#f9fafb;padding:12px;border-radius:8px;">
            <tr><td style="padding:6px 0;">Subtotal</td><td align="right" style="padding:6px 0;">$${fmt(amounts.subtotal)}</td></tr>
            ${amounts.discount ? `<tr><td style="padding:6px 0;color:#b91c1c;">Discount</td><td align="right" style="padding:6px 0;color:#b91c1c;">- $${fmt(amounts.discount)}</td></tr>` : ""}
            <tr><td style="padding:6px 0;">Shipping</td><td align="right" style="padding:6px 0;">$${fmt(amounts.shipping)}</td></tr>
            <tr><td style="padding:6px 0;">Taxes</td><td align="right" style="padding:6px 0;">$${fmt(amounts.taxes)}</td></tr>
            <tr><td style="padding:8px 0;border-top:2px solid #059669;font-weight:700;">TOTAL</td><td align="right" style="padding:8px 0;border-top:2px solid #059669;font-weight:700;color:#059669;">$${fmt(amounts.total)}</td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { html };
}

const isValidEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim());
const isValidPhone = (s) => String(s || "").replace(/[^\d]/g, "").length >= 7;
const phoneDigits = (s) => String(s || "").replace(/\D/g, "");
function formatPhoneUS(s) {
  const d = phoneDigits(s).slice(0, 10);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
async function ensureCart() {
  const { data: session } = await supabase.auth.getSession();
  const userId = session?.session?.user?.id ?? null;
  const col = userId ? "user_id" : "anon_id";
  const val = userId ?? getAnonId();
  const { data: found, error: selErr } = await supabase.from("carts").select("id").eq(col, val).maybeSingle();
  if (selErr && selErr.code !== "PGRST116") throw selErr;
  if (found?.id) return found.id;
  const { data: inserted, error: insErr } = await supabase.from("carts").insert({ [col]: val }).select("id").single();
  if (insErr && String(insErr.code) === "23505") {
    const { data: again } = await supabase.from("carts").select("id").eq(col, val).maybeSingle();
    if (again?.id) return again.id;
  }
  if (insErr) throw insErr;
  return inserted.id;
}

async function fetchCartItems(cartId) {
  const { data: items, error: itErr } = await supabase.from("cart_items").select("producto_id, qty").eq("cart_id", cartId);
  if (itErr) throw itErr;
  const ids = (items || []).map((i) => i.producto_id);
  if (!ids.length) return [];

  const [{ data: prods, error: pErr }, { data: covers }] = await Promise.all([
    supabase.from("online_products_v").select("id, codigo, nombre, marca, price_base, price_online, stock").in("id", ids),
    supabase.from("product_main_image_v").select("producto_id, main_image_url").in("producto_id", ids),
  ]);
  if (pErr) throw pErr;

  const idx = new Map((prods || []).map((p) => [p.id, p]));
  const coverMap = new Map((covers || []).map((c) => [c.producto_id, c.main_image_url]));
  const result = [];
  for (const i of items || []) {
    const p = idx.get(i.producto_id);
    if (!p) continue;
    const unit = Number(p.price_online ?? p.price_base ?? 0);
    const stock = Number(p.stock ?? 0);
    const originalQty = Number(i.qty || 0);
    let qty = Number.isFinite(originalQty) && originalQty > 0 ? originalQty : 1;
    qty = Math.max(1, Math.min(qty, 999, stock > 0 ? stock : qty));
    if (qty !== originalQty) {
      try {
        await supabase.from("cart_items").update({ qty }).eq("cart_id", cartId).eq("producto_id", i.producto_id);
      } catch {}
    }
    result.push({
      producto_id: i.producto_id,
      qty,
      main_image_url: coverMap.get(i.producto_id) || null,
      producto: { id: p.id, codigo: p.codigo, nombre: p.nombre, marca: p.marca, precio: unit, stock },
    });
  }
  return result;
}

// Average combined state + local sales tax rate per state (approximate —
// actual rate varies by city/county). Covers all 50 states + DC + PR so
// checkout never silently charges $0 tax outside a handful of states.
// Must stay in sync with the same table in
// supabase/functions/create_payment_intent/index.ts, which is the
// authoritative copy used to compute the real charge.
const STATE_TAX = {
  AL: 0.0924, AK: 0.0176, AZ: 0.0838, AR: 0.0944, CA: 0.0882,
  CO: 0.0777, CT: 0.0635, DE: 0.0000, FL: 0.0702, GA: 0.0738,
  HI: 0.0444, ID: 0.0602, IL: 0.0882, IN: 0.0700, IA: 0.0694,
  KS: 0.0870, KY: 0.0600, LA: 0.0956, ME: 0.0550, MD: 0.0600,
  MA: 0.0625, MI: 0.0600, MN: 0.0749, MS: 0.0707, MO: 0.0829,
  MT: 0.0000, NE: 0.0694, NV: 0.0823, NH: 0.0000, NJ: 0.0660,
  NM: 0.0772, NY: 0.0853, NC: 0.0698, ND: 0.0696, OH: 0.0724,
  OK: 0.0895, OR: 0.0000, PA: 0.0634, RI: 0.0700, SC: 0.0746,
  SD: 0.0611, TN: 0.0955, TX: 0.0820, UT: 0.0719, VT: 0.0624,
  VA: 0.0575, WA: 0.0886, WV: 0.0650, WI: 0.0543, WY: 0.0544,
  DC: 0.0600, PR: 0.1050,
};

function calcShipping(methodKey, subtotal, freeShippingOverride = false, settings = DEFAULT_SHIPPING_SETTINGS, distanceMiles = null) {
  if (freeShippingOverride) return 0;
  if (methodKey === "pickup") return 0;
  if (methodKey === "express") return Number(settings.express_fee || 0);
  if (methodKey === "local") {
    if (subtotal >= Number(settings.local_delivery_free_threshold || 0)) return 0;
    return localDeliveryQuote(distanceMiles, settings).fee ?? Number(settings.zone_30_50_fee || 0);
  }
  return subtotal >= Number(settings.standard_free_threshold) ? 0 : Number(settings.standard_fee || 0);
}

function calcTax(taxableSubtotal, stateCode) {
  const rate = STATE_TAX[(stateCode || "").toUpperCase()] || 0;
  return taxableSubtotal * rate;
}

const LOCAL_CODES = [
  { code: "SAVE10", type: "percent", value: 10, active: true },
  { code: "WELCOME5", type: "amount", value: 5, active: true },
  // Launch-week promo — free shipping for the store's first week (launched
  // 2026-12-15). Remove expiresAt once Edwin decides whether to keep it.
  { code: "FREESHIP", type: "free_shipping", value: 0, active: true, expiresAt: "2026-12-22T23:59:59-05:00" },
];

async function resolvePromo(codeInput) {
  const code = String(codeInput || "").trim().toUpperCase();
  if (!code) return null;
  try {
    const { data, error } = await supabase.from("discount_codes").select("code, percent, active, expires_at, max_uses, times_used").ilike("code", code).maybeSingle();
    if (!error && data) {
      const now = new Date();
      const expired = data.expires_at ? new Date(data.expires_at) < now : false;
      const overUsed = typeof data.max_uses === "number" && typeof data.times_used === "number" && data.max_uses > 0 && data.times_used >= data.max_uses;
      if (data.active === false) throw new Error("This code is not active.");
      if (expired) throw new Error("This code is expired.");
      if (overUsed) throw new Error("This code has reached its limit.");
      const pct = Number(data.percent || 0);
      if (pct <= 0) throw new Error("Invalid promo code.");
      return { code: data.code.toUpperCase(), type: "percent", value: pct, freeShipping: false };
    }
  } catch {}
  const local = LOCAL_CODES.find((c) => c.code === code && c.active);
  if (!local) throw new Error("Invalid or inactive promo code.");
  if (local.expiresAt && new Date(local.expiresAt).getTime() < Date.now()) throw new Error("This code is expired.");
  return { code: local.code, type: local.type, value: Number(local.value || 0), freeShipping: local.type === "free_shipping" };
}

function computeDiscount(subtotal, promo) {
  const sub = Math.max(0, Number(subtotal) || 0);
  if (!promo) return 0;
  if (promo.type === "percent") {
    const pct = Math.max(0, Number(promo.value || 0));
    return Math.min(sub, (sub * pct) / 100);
  }
  if (promo.type === "amount") {
    const amt = Math.max(0, Number(promo.value || 0));
    return Math.min(sub, amt);
  }
  return 0;
}

export default function Checkout() {
  const { state } = useLocation();
  const cidFromNav = state?.cid ?? null;
  const [phase, setPhase] = useState("checkout");
  const [success, setSuccess] = useState(null);
  const [cartId, setCartId] = useState(null);
  const [items, setItems] = useState([]);
  const [shipping, setShipping] = useState({ name: "", email: "", phone: "", address1: "", address2: "", city: "", state: "MA", zip: "", country: "US", method: "standard" });
  const [shippingSettings, setShippingSettings] = useState(DEFAULT_SHIPPING_SETTINGS);
  const [distanceMiles, setDistanceMiles] = useState(null);
  const [zipLookupLoading, setZipLookupLoading] = useState(false);
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState(null);
  const [promoError, setPromoError] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [paymentIntentId, setPaymentIntentId] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: settingsError } = await supabase.from("online_shipping_settings").select("*").eq("id", true).maybeSingle();
      if (!cancelled && !settingsError && data) {
        setShippingSettings(normalizeShippingSettings(data));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const zip = String(shipping.zip || "").trim();
    if (!/^\d{5}/.test(zip)) { setDistanceMiles(null); return undefined; }
    setZipLookupLoading(true);
    const timer = setTimeout(async () => {
      const point = await geocodeUsZip(zip);
      if (!cancelled) {
        setDistanceMiles(point ? haversineMiles(shippingSettings.origin_lat, shippingSettings.origin_lng, point.lat, point.lng) : null);
        setZipLookupLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [shipping.zip, shippingSettings.origin_lat, shippingSettings.origin_lng]);

  useEffect(() => {
    if (shipping.method === "local" && !shippingSettings.local_delivery_enabled) {
      setShipping((current) => ({ ...current, method: "standard" }));
    }
    if (shipping.method === "pickup" && !shippingSettings.pickup_enabled) {
      setShipping((current) => ({ ...current, method: "standard" }));
    }
  }, [shipping.method, shippingSettings.local_delivery_enabled, shippingSettings.pickup_enabled]);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const user = data?.session?.user;
        if (!user) return;
        const meta = user.user_metadata || {};
        const fullName =
          meta.full_name ||
          meta.name ||
          [meta.first_name || meta.given_name, meta.last_name || meta.family_name].filter(Boolean).join(" ") ||
          (user.email ? user.email.split("@")[0].replace(/[._-]/g, " ") : "");
        setShipping((s) => ({ ...s, name: s.name || fullName || "", email: s.email || user.email || "", phone: s.phone || meta.phone || s.phone || "" }));
      } catch {}
    })();
  }, []);

  const requiredOk = useMemo(() => {
    return String(shipping.name || "").trim().length > 1 && isValidEmail(shipping.email) && isValidPhone(shipping.phone);
  }, [shipping.name, shipping.email, shipping.phone]);

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        setLoading(true);
        setError("");
        const cid = cidFromNav || (await ensureCart());
        if (cancel) return;
        setCartId(cid);
        const list = await fetchCartItems(cid);
        if (cancel) return;
        setItems(list);
      } catch (e) {
        if (!cancel) setError(e.message || "Failed to load the cart.");
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => (cancel = true);
  }, [cidFromNav]);

  const subtotal = useMemo(() => items.reduce((s, it) => s + Number(it.qty) * Number(it.producto?.precio || 0), 0), [items]);
  const discount = useMemo(() => computeDiscount(subtotal, promo), [subtotal, promo]);
  const subAfterDiscount = useMemo(() => Math.max(0, subtotal - discount), [subtotal, discount]);
  const freeShippingOverride = promo?.freeShipping === true;
  const shippingCost = useMemo(
    () => (items.length ? calcShipping(shipping.method, subAfterDiscount, freeShippingOverride, shippingSettings, distanceMiles) : 0),
    [items.length, shipping.method, subAfterDiscount, freeShippingOverride, shippingSettings, distanceMiles]
  );
  const taxes = useMemo(() => calcTax(subAfterDiscount, shipping.state), [subAfterDiscount, shipping.state]);
  const total = useMemo(() => Math.max(0, subAfterDiscount + shippingCost + taxes), [subAfterDiscount, shippingCost, taxes]);
  const stockIssues = useMemo(() => items.filter((it) => Number(it.qty) > Number(it.producto?.stock ?? Infinity)), [items]);
  const hasStockIssues = stockIssues.length > 0;

  const extractPiId = (secret) => {
    if (!secret) return "";
    const m = String(secret).match(/^(pi_[^_]+)/);
    return m ? m[1] : "";
  };

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        if (!items.length || hasStockIssues || String(shipping.state || "").toUpperCase() !== "MA") {
          setClientSecret("");
          setPaymentIntentId("");
          return;
        }
        const amountCents = Math.round(total * 100);
        if (!Number.isFinite(amountCents) || amountCents < MIN_PAYMENT_CENTS) {
          setClientSecret("");
          setPaymentIntentId("");
          return;
        }
        setCreating(true);
        setError("");
        const payload = {
          amount: amountCents,
          metadata: {
            subtotal_cents: Math.round(subtotal * 100),
            discount_cents: Math.round(discount * 100),
            subtotal_after_discount_cents: Math.round(subAfterDiscount * 100),
            shipping_cents: Math.round(shippingCost * 100),
            taxes_cents: Math.round(taxes * 100),
            free_shipping_override: freeShippingOverride ? "1" : "0",
            promo_code: promo?.code || "",
            cart_id: cartId || "",
          },
          shipping: {
            name: shipping.name || "Guest",
            phone: phoneDigits(shipping.phone) || undefined,
            address: {
              line1: shipping.address1 || "N/A",
              line2: shipping.address2 || undefined,
              city: shipping.city || "N/A",
              state: shipping.state || "N/A",
              postal_code: shipping.zip || "00000",
              country: shipping.country || "US",
            },
            carrier: shipping.method,
          },
        };
        // Use the signed-in session token when available. Sending the public
        // anon key here makes the server see an authenticated cart as anonymous
        // and correctly reject it with "Cart access denied".
        const { data: sessionData } = await supabase.auth.getSession();
        const authToken = sessionData?.session?.access_token || supabaseAnonKey;
        const res = await fetch(FN_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${authToken}`,
            "x-ev-anon": getAnonId() || "",
          },
          body: JSON.stringify({ amount: payload.amount, currency: "usd", metadata: payload.metadata, shipping: payload.shipping }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(errText || `Edge Function error (${res.status})`);
        }
        const data = await res.json();
        if (cancel) return;
        if (!data?.clientSecret) throw new Error("Could not create the payment.");
        setClientSecret(data.clientSecret);
        setPaymentIntentId(extractPiId(data.clientSecret));
      } catch (e) {
        if (!cancel) setError(e.message || "Failed to prepare the payment.");
      } finally {
        if (!cancel) setCreating(false);
      }
    })();
    return () => (cancel = true);
  }, [
    items,
    subtotal,
    discount,
    subAfterDiscount,
    shippingCost,
    taxes,
    total,
    cartId,
    shipping.name,
    shipping.phone,
    shipping.address1,
    shipping.address2,
    shipping.city,
    shipping.state,
    shipping.zip,
    shipping.country,
    shipping.method,
    freeShippingOverride,
    promo?.code,
    hasStockIssues,
  ]);

  async function updateCheckoutQty(productoId, newQty) {
    if (!cartId) return;
    if (newQty <= 0) {
      setItems((prev) => prev.filter((it) => it.producto_id !== productoId));
      try { await supabase.from("cart_items").delete().eq("cart_id", cartId).eq("producto_id", productoId); } catch {}
      return;
    }
    setItems((prev) =>
      prev.map((it) => {
        if (it.producto_id !== productoId) return it;
        const stock = Number(it.producto?.stock ?? 0);
        const clamped = stock > 0 ? Math.min(newQty, stock) : Math.min(newQty, 999);
        return { ...it, qty: clamped };
      })
    );
    try {
      const item = items.find((it) => it.producto_id === productoId);
      const stock = Number(item?.producto?.stock ?? 0);
      const clamped = stock > 0 ? Math.min(newQty, stock) : Math.min(newQty, 999);
      await supabase.from("cart_items").update({ qty: clamped }).eq("cart_id", cartId).eq("producto_id", productoId);
    } catch {}
  }

  async function removeCheckoutItem(productoId) {
    setItems((prev) => prev.filter((it) => it.producto_id !== productoId));
    try { await supabase.from("cart_items").delete().eq("cart_id", cartId).eq("producto_id", productoId); } catch {}
  }

  async function handlePaid(paymentIntent) {
    try {
      const cid = cartId || (await ensureCart());
      const list = await fetchCartItems(cid);
      const meta = paymentIntent?.metadata || {};
      const amounts = {
        subtotal: Number(meta.subtotal_cents ?? 0) / 100 || subtotal,
        discount: Number(meta.discount_cents ?? 0) / 100 || discount,
        sub_after_discount: Number(meta.subtotal_after_discount_cents ?? 0) / 100 || subAfterDiscount,
        shipping: Number(meta.shipping_cents ?? 0) / 100 || shippingCost,
        taxes: Number(meta.taxes_cents ?? 0) / 100 || taxes,
      };
      amounts.total = Number((amounts.sub_after_discount + amounts.shipping + amounts.taxes).toFixed(2));
      const addressJson = {
        line1: shipping.address1 || null,
        line2: shipping.address2 || null,
        city: shipping.city || null,
        state: shipping.state || null,
        postal_code: shipping.zip || null,
        country: shipping.country || "US",
      };
      const finalizeAndEmail = async (oid) => {
        try {
          await supabase.from("cart_items").delete().eq("cart_id", cid);
        } catch {}
        if (shipping.email) {
          const subject = `Order #${oid} confirmed`;
          const { html } = buildOrderEmail({ orderId: oid, amounts, items: list, shipping, paymentIntent });
          try {
            await sendOrderEmail({ to: String(shipping.email).trim(), subject, html });
          } catch {}
        }
        const adminEmail = import.meta.env.VITE_ADMIN_EMAIL;
        if (adminEmail) {
          const adminSubject = `New Order #${oid} - $${fmt(amounts.total)}`;
          const { html: adminHtml } = buildAdminNotificationEmail({ orderId: oid, amounts, items: list, shipping, paymentIntent });
          try {
            await sendOrderEmail({ to: String(adminEmail).trim(), subject: adminSubject, html: adminHtml });
          } catch {}
        }
        setSuccess({ paymentIntent, orderId: oid, amounts });
        setPhase("success");
      };
      const { data: finalized, error: finalizeError } = await supabase.functions.invoke("finalize-storefront-order", {
        body: {
          payment_intent_id: paymentIntent.id,
          cart_id: cid,
          shipping: {
            name: shipping.name || null,
            email: shipping.email || null,
            phone: phoneDigits(shipping.phone) || null,
            address_json: addressJson,
          },
        },
      });
      if (finalizeError) throw finalizeError;
      if (!finalized?.order_id) throw new Error(finalized?.error || "Could not finalize the approved order.");
      const orderId = finalized.order_id;
      await finalizeAndEmail(orderId);
    } catch (e) {
      setError(e.message || "Payment was approved, but we couldn't finalize the order.");
    }
  }

  async function applyPromo() {
    setPromoError("");
    try {
      const details = await resolvePromo(promoInput);
      setPromo(details);
    } catch (e) {
      setPromo(null);
      setPromoError(e.message || "Invalid promo code.");
    }
  }
  function clearPromo() {
    setPromo(null);
    setPromoInput("");
    setPromoError("");
  }

  if (phase === "success") {
    const { paymentIntent: pi, amounts } = success;
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white w-full max-w-2xl rounded-2xl shadow-sm p-6 space-y-3">
          <h1 className="text-2xl font-bold text-emerald-700">Thanks for your purchase!</h1>
          <div className="text-gray-700">
            We received your payment for <b>${fmt(amounts.total)}</b>.
          </div>
          <div className="text-sm text-gray-600">
            Payment ID: <code className="bg-gray-100 px-2 py-0.5 rounded">{pi?.id}</code>
          </div>
          {success.orderId && (
            <div className="text-sm text-gray-600">
              Order #: <code className="bg-gray-100 px-2 py-0.5 rounded">{success.orderId}</code>
            </div>
          )}
          <div className="mt-4">
            <div className="border rounded-lg p-3 text-sm space-y-1">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <b>${fmt(amounts.subtotal)}</b>
              </div>
              {amounts.discount ? (
                <div className="flex justify-between text-rose-700">
                  <span>Discount{promo?.code ? ` (${promo.code})` : ""}</span>
                  <b>- ${fmt(amounts.discount)}</b>
                </div>
              ) : null}
              <div className="flex justify-between">
                <span>Shipping</span>
                <b>${fmt(amounts.shipping)}</b>
              </div>
              <div className="flex justify-between">
                <span>Taxes</span>
                <b>${fmt(amounts.taxes)}</b>
              </div>
              <div className="flex justify-between border-t pt-2">
                <span>Total</span>
                <b>${fmt(amounts.total)}</b>
              </div>
            </div>
          </div>
          <div className="pt-2">
            <Link to="/store" className="text-blue-600 hover:underline">
              Back to store →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-gray-50 w-full overflow-x-hidden">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <h1 className="text-xl font-bold">Checkout</h1>
          <Link to="/store" className="text-sm text-emerald-600 hover:underline font-medium">
            ← Keep shopping
          </Link>
        </div>
      </header>
      <main className="w-full max-w-4xl mx-auto px-3 sm:px-6 py-4 flex flex-col lg:grid lg:grid-cols-2 gap-4 pb-8">
        <section className="w-full min-w-0 bg-white rounded-2xl shadow-sm p-4 space-y-3 order-1 lg:order-1">
          <h2 className="font-semibold">Shipping</h2>
          <div className="grid grid-cols-1 gap-3">
            <input className="border rounded-lg px-3 py-3 text-base" placeholder="Full name" value={shipping.name} onChange={(e) => setShipping({ ...shipping, name: e.target.value })} required />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input className="border rounded-lg px-3 py-3 text-base sm:col-span-2" placeholder="Email (required)" value={shipping.email} onChange={(e) => setShipping({ ...shipping, email: e.target.value })} required type="email" />
              <input className="border rounded-lg px-3 py-3 text-base" placeholder="Phone (required)" value={shipping.phone} onChange={(e) => setShipping({ ...shipping, phone: formatPhoneUS(e.target.value) })} required type="tel" inputMode="numeric" pattern="\d*" />
            </div>
            <input className="border rounded-lg px-3 py-3 text-base" placeholder="Address line 1" value={shipping.address1} onChange={(e) => setShipping({ ...shipping, address1: e.target.value })} />
            <input className="border rounded-lg px-3 py-3 text-base" placeholder="Address line 2 (optional)" value={shipping.address2} onChange={(e) => setShipping({ ...shipping, address2: e.target.value })} />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <input className="border rounded-lg px-3 py-3 text-base col-span-2" placeholder="City" value={shipping.city} onChange={(e) => setShipping({ ...shipping, city: e.target.value })} />
              <select className="border rounded-lg px-3 py-3 text-base" value="MA" disabled>
                <option value="MA">MA</option>
              </select>
              <input className="border rounded-lg px-3 py-3 text-base" placeholder="ZIP" value={shipping.zip} onChange={(e) => setShipping({ ...shipping, zip: e.target.value })} />
            </div>
            <p className="text-xs text-slate-500">We currently ship within Massachusetts only.</p>
            <div className="space-y-2">
              <div className="font-medium text-sm">Shipping method</div>
              <div className="grid gap-2">
                {[
                  ...(shippingSettings.pickup_enabled ? [{ key: "pickup", label: "Pickup in store", note: "Free" }] : []),
                  { key: "standard", label: "Standard (3–7 days)", note: `Free over $${fmt(shippingSettings.standard_free_threshold)}` },
                  ...(shippingSettings.local_delivery_enabled ? [{ key: "local", label: "Local delivery", note: subAfterDiscount >= Number(shippingSettings.local_delivery_free_threshold || 0) ? `Free over $${fmt(shippingSettings.local_delivery_free_threshold)}` : distanceMiles == null ? (zipLookupLoading ? "Checking ZIP…" : "Enter ZIP for distance") : `${distanceMiles.toFixed(1)} mi from ${shippingSettings.origin_name}` }] : []),
                  { key: "express", label: "Express (1–2 days)", note: null },
                ].map((m) => {
                  const localUnavailable = m.key === "local" && distanceMiles == null;
                  const amount = calcShipping(m.key, subAfterDiscount, freeShippingOverride, shippingSettings, distanceMiles);
                  return (
                  <label key={m.key} className={`flex items-center justify-between border rounded-lg px-3 py-2 ${localUnavailable ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} ${shipping.method === m.key ? "ring-2 ring-blue-500 border-blue-300" : ""}`}>
                    <div className="flex items-center gap-2">
                      <input type="radio" name="shipmethod" checked={shipping.method === m.key} disabled={localUnavailable} onChange={() => setShipping({ ...shipping, method: m.key })} />
                      <span>{m.label}</span>
                      {m.note && <span className="text-xs text-emerald-700">({m.note})</span>}
                    </div>
                    <b>${fmt(amount)}</b>
                  </label>
                  );
                })}
              </div>
              {shipping.method === "local" && distanceMiles != null && <div className="text-xs text-slate-500">Delivery zone: {localDeliveryQuote(distanceMiles, shippingSettings).zone}</div>}
            </div>
            <div className="mt-2">
              <div className="font-medium text-sm mb-1">Promo code</div>
              <div className="flex gap-2">
                <input className="border rounded-lg px-3 py-2 flex-1" placeholder="Enter code (e.g. SAVE10)" value={promoInput} onChange={(e) => setPromoInput(e.target.value)} />
                {!promo ? (
                  <button onClick={applyPromo} className="rounded-lg bg-gray-900 text-white px-4 py-2 hover:bg-black/80">
                    Apply
                  </button>
                ) : (
                  <button onClick={clearPromo} className="rounded-lg border px-4 py-2 hover:bg-gray-50">
                    Remove
                  </button>
                )}
              </div>
              {promoError && <div className="text-sm text-rose-700 mt-1">{promoError}</div>}
              {promo && (
                <div className="text-sm text-emerald-700 mt-1">
                  Applied <b>{promo.code}</b>
                  {promo.type === "percent" && ` (${promo.value}% off)`}
                  {promo.type === "amount" && ` ($${fmt(promo.value)} off)`}
                  {promo.type === "free_shipping" && ` (Free shipping)`}
                </div>
              )}
              {!requiredOk && <div className="mt-2 text-[13px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">Please complete <b>name</b>, a valid <b>email</b> and <b>phone</b>.</div>}
            </div>
          </div>
        </section>
        <section className="w-full min-w-0 space-y-4 order-2 lg:order-2">
          {items.length > 0 && (
            <div className="bg-white rounded-2xl shadow-sm p-4">
              <h2 className="font-semibold mb-3 flex items-center justify-between">
                <span>Items in cart</span>
                <span className="bg-blue-100 text-blue-800 text-sm px-2 py-1 rounded-full">{items.length}</span>
              </h2>
              <div className="space-y-3 max-h-60 lg:max-h-96 overflow-y-auto pr-1">
                {items.map((item) => {
                  const producto = item.producto || {};
                  const nombre = producto.nombre || `Product #${item.producto_id}`;
                  const marca = producto.marca || "";
                  const codigo = producto.codigo || "";
                  const qty = Number(item.qty || 0);
                  const unit = Number(producto.precio || 0);
                  const line = qty * unit;
                  const stock = Number(producto.stock ?? 0);
                  const exceedsStock = stock > 0 && qty > stock;
                  const atMax = stock > 0 && qty >= stock;
                  const isLowStock = stock > 0 && stock < 5 && !exceedsStock;
                  return (
                    <div
                      key={item.producto_id}
                      className={`flex gap-3 pb-3 border-b last:border-b-0 ${exceedsStock ? "bg-red-50 p-2 rounded-lg" : ""}`}
                    >
                      {/* Imagen */}
                      <div className="w-16 h-16 bg-gray-50 rounded-lg border flex items-center justify-center flex-shrink-0 overflow-hidden">
                        {item.main_image_url ? (
                          <img
                            src={item.main_image_url}
                            alt={nombre}
                            className="w-full h-full object-contain p-1"
                            loading="lazy"
                            onError={(e) => (e.currentTarget.style.display = "none")}
                          />
                        ) : (
                          <svg width="24" height="24" viewBox="0 0 24 24" className="text-gray-300">
                            <path fill="currentColor" d="M20 6h-2.18c.07-.44.18-.88.18-1.36C18 2.99 16.21 1 14 1c-1.8 0-2.96 1.08-3.96 2.09L10 3.16l-.04-.07C9.04 2.08 7.8 1 6 1 3.79 1 2 2.99 2 4.64c0 .48.11.92.18 1.36H0l1 14h22l1-14h-4zm-6-3c1.1 0 2 .9 2 2 0 .48-.18.92-.5 1.27L13 8.74l-1.13-1.27A1.99 1.99 0 0 1 11 6c0-1.1.9-2 2-2z"/>
                          </svg>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-sm truncate">{nombre}</div>
                        {(marca || codigo) && (
                          <div className="text-xs text-gray-400 mt-0.5">
                            {[marca, codigo].filter(Boolean).join(" · ")}
                          </div>
                        )}

                        {/* Qty controls */}
                        <div className="flex items-center gap-1.5 mt-2">
                          <button
                            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-gray-50 text-gray-600 font-medium"
                            onClick={() => updateCheckoutQty(item.producto_id, qty - 1)}
                            title="Decrease"
                          >−</button>
                          <span className="w-7 text-center text-sm font-medium">{qty}</span>
                          <button
                            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-gray-50 text-gray-600 font-medium disabled:opacity-40"
                            onClick={() => updateCheckoutQty(item.producto_id, qty + 1)}
                            disabled={atMax}
                            title={atMax ? "Max stock reached" : "Increase"}
                          >+</button>
                          <button
                            className="ml-1 text-xs text-rose-600 hover:underline"
                            onClick={() => removeCheckoutItem(item.producto_id)}
                          >
                            Remove
                          </button>
                        </div>

                        {exceedsStock && (
                          <div className="text-xs text-red-700 font-semibold mt-1">
                            ⚠ Only {stock} in stock
                          </div>
                        )}
                        {isLowStock && (
                          <div className="text-xs text-amber-700 mt-1">Only {stock} left</div>
                        )}
                      </div>

                      <div className="text-right flex-shrink-0 min-w-[56px]">
                        <div className="font-bold text-sm">${fmt(line)}</div>
                        {qty > 1 && <div className="text-xs text-gray-400">${fmt(unit)} c/u</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="bg-white rounded-2xl shadow-sm p-4">
            <h2 className="font-semibold mb-2">Order summary</h2>
            <div className="space-y-1 text-sm">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <b>${fmt(subtotal)}</b>
              </div>
              {discount > 0 && (
                <div className="flex justify-between text-rose-700">
                  <span>Discount{promo?.code ? ` (${promo.code})` : ""}</span>
                  <b>- ${fmt(discount)}</b>
                </div>
              )}
              <div className="flex justify-between">
                <span>Shipping{freeShippingOverride ? " (overridden by promo)" : ""}</span>
                <b>${fmt(shippingCost)}</b>
              </div>
              <div className="flex justify-between">
                <span>Taxes</span>
                <b>${fmt(taxes)}</b>
              </div>
              <div className="flex justify-between border-t pt-2 text-base">
                <span>Total</span>
                <b>${fmt(total)}</b>
              </div>
            </div>
            {items.length === 0 && <div className="mt-2 text-sm text-amber-700">Your cart is empty. Add items to cart to pay.</div>}
          </div>
          {error && <div className="mb-3 p-3 bg-red-50 text-red-700 rounded">{error}</div>}
    {hasStockIssues ? (
  <div className="bg-white rounded-2xl shadow-sm p-4">
    <div className="p-3 bg-amber-50 border border-amber-200 rounded text-amber-900 text-sm">
      Some items exceed available stock. Please reduce quantities:
      <ul className="list-disc ml-5 mt-1">
        {stockIssues.map((it) => (
          <li key={it.producto_id}>
            {it.producto?.nombre || it.producto_id}: requested {it.qty}, in stock {it.producto?.stock ?? 0}
          </li>
        ))}
      </ul>
    </div>
  </div>
) : clientSecret ? (
  <Elements
    key={clientSecret}
    options={{ clientSecret, locale: "en" }}
    stripe={stripePromise}
  >
    <PaymentBlock
      onPaid={handlePaid}
      total={total}
      clientSecret={clientSecret}
    />
  </Elements>
) : (
  <div className="bg-white rounded-2xl p-6 shadow-sm">
    {loading || creating ? (
      <div className="flex flex-col items-center gap-3 py-4">
        <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-gray-500 font-medium">Preparing your payment…</p>
      </div>
    ) : items.length === 0 ? (
      <p className="text-gray-500 text-sm">Add items to cart to pay.</p>
    ) : (
      <p className="text-gray-500 text-sm">Complete shipping details above to enable payment.</p>
    )}
  </div>
)}
        </section>
      </main>
    </div>
  );
}

function ReturnHandler({ onPaid, clientSecret: csFromProps }) {
  const stripe = useStripe();
  const { search } = useLocation();

  useEffect(() => {
    if (!stripe) return;

    const params = new URLSearchParams(search);
    const cs = csFromProps || params.get("payment_intent_client_secret");
    if (!cs) return;

    (async () => {
      const { paymentIntent, error } = await stripe.retrievePaymentIntent(cs);
      if (!error && (paymentIntent?.status === "succeeded" || paymentIntent?.status === "processing")) {
        await onPaid(paymentIntent);

        const url = new URL(window.location.href);
        url.searchParams.delete("payment_intent_client_secret");
        url.searchParams.delete("payment_intent");
        url.searchParams.delete("redirect_status");
        window.history.replaceState({}, "", url.toString());
      }
    })();
  }, [stripe, search, csFromProps, onPaid]);

  return null;
}


function PaymentBlock({ onPaid, total, clientSecret }) {
  const [walletAvailable, setWalletAvailable] = useState(false);
  return (
    <div className="bg-white rounded-2xl shadow-sm p-4 space-y-3 w-full min-w-0 overflow-hidden">
      <h3 className="text-sm font-bold text-gray-800">Payment method</h3>
      <AppleGooglePayButton
        total={total}
        onPaid={onPaid}
        clientSecret={clientSecret}
        onAvailabilityChange={setWalletAvailable}
      />
      {walletAvailable && (
        <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
          <div className="h-px flex-1 bg-gray-200" />
          Or pay with card
          <div className="h-px flex-1 bg-gray-200" />
        </div>
      )}
      <ReturnHandler onPaid={onPaid} clientSecret={clientSecret} />
      <PaymentForm onPaid={onPaid} />
    </div>
  );
}




function AppleGooglePayButton({ total, onPaid, clientSecret, onAvailabilityChange }) {
  const stripe = useStripe();
  const [pr, setPr] = useState(null);

  useEffect(() => {
    if (!stripe) return;
    if (!Number.isFinite(total)) return;
    if (!clientSecret) return;

    const paymentRequest = stripe.paymentRequest({
      country: "US",
      currency: "usd",
      total: { label: "Tools4Care", amount: Math.round(Number(total) * 100) },
      requestPayerName: true,
      requestPayerEmail: true,
      requestShipping: false,
    });

    paymentRequest.on("paymentmethod", async (ev) => {
      try {
       const { paymentIntent, error: confirmError } = await stripe.confirmCardPayment(
  clientSecret,
  { payment_method: ev.paymentMethod.id },
          { handleActions: false }
        );

        if (confirmError) {
          ev.complete("fail");
          console.error("[Apple/Google Pay] Error:", confirmError);
          return;
        }

        if (paymentIntent?.status === "succeeded" || paymentIntent?.status === "processing") {
          ev.complete("success");
          await onPaid(paymentIntent);
        } else if (paymentIntent?.status === "requires_action") {
          const { error: actionError, paymentIntent: afterAction } = await stripe.confirmCardPayment(
            clientSecret
          );
          if (actionError) {
            ev.complete("fail");
            console.error("[Apple/Google Pay] Action error:", actionError);
          } else {
            ev.complete("success");
            await onPaid(afterAction);
          }
        } else {
          ev.complete("fail");
          console.error("[Apple/Google Pay] Unexpected status:", paymentIntent?.status);
        }
      } catch (err) {
        ev.complete("fail");
        console.error("[Apple/Google Pay] Exception:", err);
      }
    });

    paymentRequest.canMakePayment().then((result) => {
      if (result) setPr(paymentRequest);
      else setPr(null);
      onAvailabilityChange?.(!!result);
    });

    return () => paymentRequest.off("paymentmethod");
  }, [stripe, total, clientSecret, onPaid, onAvailabilityChange]);

  if (!pr) return null;

  return (
    <div className="w-full min-w-0 overflow-hidden">
      <PaymentRequestButtonElement
        options={{
          paymentRequest: pr,
          style: { paymentRequestButton: { type: "buy", theme: "dark", height: "44px" } },
        }}
      />
      <div className="mt-2 text-xs text-gray-500">
        Pay instantly with your saved card — no need to type it in.
      </div>
    </div>
  );
}

function PaymentForm({ onPaid }) {
  const stripe = useStripe();
  const elements = useElements();
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    const pe = elements.getElement(PaymentElement);
    if (!pe) {
      setError("Payment form not available. Verify your Stripe keys belong to the same account & mode.");
      return;
    }
    setLoading(true);
    setError("");
    const { error: err, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}/checkout` },
      redirect: "if_required",
    });
    if (err) {
      setError(err.message || "Payment failed. Please try another method.");
      setLoading(false);
      return;
    }
    if (paymentIntent?.status === "succeeded" || paymentIntent?.status === "processing") {
      await onPaid(paymentIntent);
    } else {
      setError("The payment did not complete. Please try again.");
    }
    setLoading(false);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3 w-full min-w-0 overflow-hidden">
      {/* Spinner visible mientras Stripe carga */}
      {!ready && (
        <div className="flex flex-col items-center justify-center py-8 gap-3">
          <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-gray-500">Loading secure payment form…</p>
        </div>
      )}
      {/* PaymentElement siempre presente pero oculto hasta que esté listo */}
      <div className={ready ? "" : "hidden"}>
        <PaymentElement onReady={() => setReady(true)} />
      </div>
      {error && <div className="p-2 bg-red-50 text-red-700 rounded text-sm">{error}</div>}
      {ready && (
        <button
          disabled={!stripe || loading}
          className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 text-white py-3 font-semibold text-base transition-colors"
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Processing…
            </span>
          ) : "Pay now 🔒"}
        </button>
      )}
    </form>
  );
}
