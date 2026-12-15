// supabase/functions/create_payment_intent/index.ts
// Edge Function (Deno) para crear un PaymentIntent en Stripe.
//
// El monto NUNCA se toma del cliente: se recalcula aquí mismo a partir del
// cart_id (precios reales, stock, promo code y tax por estado), igual que
// lo hace Checkout.jsx en el navegador, para que nadie pueda manipular la
// petición y pagar menos de lo que su carrito realmente cuesta.

import Stripe from "https://esm.sh/stripe@16.6.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// =================== CONFIGURACIÓN CORS ===================
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*", // ⚠️ En producción limita a tu dominio
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-ev-anon, x-anon-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Content-Type": "application/json",
};

// =================== TIPADO OPCIONAL ===================
type ShippingInput = {
  name?: string;
  phone?: string;
  address?: {
    line1?: string;
    line2?: string;
    city?: string;
    state?: string;
    postal_code?: string;
    country?: string;
  };
};

// =================== REGLAS DE PRECIO (deben calzar con Checkout.jsx) ===================
const DEFAULT_SHIPPING_SETTINGS = {
  origin_lat: 42.5195, origin_lng: -70.8967, free_delivery_radius_miles: 30,
  local_delivery_fee: 0, zone_30_50_fee: 9.99, zone_50_100_fee: 14.99,
  outside_zone_fee: 19.99, standard_fee: 6.99, standard_free_threshold: 75,
  local_delivery_free_threshold: 75, express_fee: 14.99,
};

function normalizeShippingSettings(row: any) {
  const out: any = { ...DEFAULT_SHIPPING_SETTINGS };
  for (const key of Object.keys(DEFAULT_SHIPPING_SETTINGS)) {
    const value = Number(row?.[key]);
    if (Number.isFinite(value) && value >= 0) out[key] = value;
  }
  return out;
}

function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = (v: number) => (v * Math.PI) / 180;
  const a = r(lat1), b = r(lng1), c = r(lat2), d = r(lng2);
  const h = Math.sin((c - a) / 2) ** 2 + Math.cos(a) * Math.cos(c) * Math.sin((d - b) / 2) ** 2;
  return 3958.7613 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

async function distanceFromZip(zip: string, settings: any) {
  const normalized = String(zip || "").match(/^\d{5}/)?.[0];
  if (!normalized) return null;
  try {
    const response = await fetch(`https://api.zippopotam.us/us/${normalized}`);
    if (!response.ok) return null;
    const data = await response.json();
    const place = data?.places?.[0];
    const lat = Number(place?.latitude), lng = Number(place?.longitude);
    return Number.isFinite(lat) && Number.isFinite(lng) ? haversineMiles(settings.origin_lat, settings.origin_lng, lat, lng) : null;
  } catch { return null; }
}

// Must stay in sync with the same table in src/storefront/Checkout.jsx.
// Average combined state + local sales tax rate per state (approximate).
const STATE_TAX: Record<string, number> = {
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

const LOCAL_CODES: Record<string, { type: "percent" | "amount" | "free_shipping"; value: number; expiresAt?: string }> = {
  SAVE10: { type: "percent", value: 10 },
  WELCOME5: { type: "amount", value: 5 },
  // Launch-week promo — free shipping for the store's first week (launched
  // 2026-12-15). Remove the expiresAt once Edwin decides whether to keep it.
  FREESHIP: { type: "free_shipping", value: 0, expiresAt: "2026-12-22T23:59:59-05:00" },
};

const MIN_PAYMENT_CENTS = 50;

// =================== HELPERS ===================
function sanitizeShipping(s: any): ShippingInput | undefined {
  if (!s || typeof s !== "object") return undefined;
  const a = s.address || {};
  return {
    name: s.name || undefined,
    phone: s.phone || undefined,
    address: {
      line1: a.line1 || undefined,
      line2: a.line2 || undefined,
      city: a.city || undefined,
      state: a.state || undefined,
      postal_code: a.postal_code || undefined,
      country: a.country || undefined,
    },
  };
}

async function resolvePromoServer(admin: any, codeInput: string) {
  const code = String(codeInput || "").trim().toUpperCase();
  if (!code) return null;

  const { data, error } = await admin
    .from("discount_codes")
    .select("code, percent, active, expires_at, max_uses, times_used")
    .ilike("code", code)
    .maybeSingle();

  if (!error && data) {
    const now = new Date();
    const expired = data.expires_at ? new Date(data.expires_at) < now : false;
    const overUsed =
      typeof data.max_uses === "number" &&
      typeof data.times_used === "number" &&
      data.max_uses > 0 &&
      data.times_used >= data.max_uses;
    const pct = Number(data.percent || 0);
    if (data.active === false || expired || overUsed || pct <= 0) return null;
    return { code: String(data.code).toUpperCase(), type: "percent" as const, value: pct, freeShipping: false };
  }

  const local = LOCAL_CODES[code];
  if (!local) return null;
  if (local.expiresAt && new Date(local.expiresAt).getTime() < Date.now()) return null;
  return { code, type: local.type, value: Number(local.value || 0), freeShipping: local.type === "free_shipping" };
}

function computeDiscount(subtotal: number, promo: { type: string; value: number } | null) {
  const sub = Math.max(0, subtotal);
  if (!promo) return 0;
  if (promo.type === "percent") return Math.min(sub, (sub * Math.max(0, promo.value)) / 100);
  if (promo.type === "amount") return Math.min(sub, Math.max(0, promo.value));
  return 0;
}

// =================== MAIN HANDLER ===================
Deno.serve(async (req) => {
  // ✅ 1. Preflight CORS
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }

  // ✅ 2. Solo acepta POST
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: CORS_HEADERS,
    });
  }

  try {
    // ✅ 3. Leer body seguro
    const raw = await req.text();
    const body = raw ? JSON.parse(raw) : {};

    const metadataIn = typeof body?.metadata === "object" ? body.metadata : {};
    const cartId = String(body?.cart_id || metadataIn.cart_id || "").trim();
    if (!cartId) {
      return new Response(JSON.stringify({ error: "Missing cart_id" }), { status: 400, headers: CORS_HEADERS });
    }

    const shippingIn = sanitizeShipping(body?.shipping);
    const stateCode = String(shippingIn?.address?.state || "").toUpperCase();
    if (stateCode !== "MA") {
      return new Response(
        JSON.stringify({ error: "We currently ship within Massachusetts only." }),
        { status: 400, headers: CORS_HEADERS },
      );
    }
    const shippingMethodKey = String(body?.shipping?.carrier || "standard");
    const promoCodeInput = String(metadataIn.promo_code || "");
    const freeShippingOverrideRequested = String(metadataIn.free_shipping_override || "") === "1";

    // ✅ 4. Validar clave de Stripe antes de tocar la base de datos
    const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY");
    if (!STRIPE_SECRET_KEY) {
      return new Response(JSON.stringify({ error: "Missing STRIPE_SECRET_KEY" }), {
        status: 500,
        headers: CORS_HEADERS,
      });
    }

    // ✅ 5. Cliente con service role: recalculamos con datos reales, sin fiarnos del navegador
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: shippingSettingsRow } = await admin.from("online_shipping_settings").select("*").eq("id", true).maybeSingle();
    const shippingSettings = normalizeShippingSettings(shippingSettingsRow);

    // The service-role client bypasses RLS, so enforce cart ownership here
    // before reading its items. Anonymous storefront carts use x-ev-anon;
    // signed-in carts use the authenticated user's id.
    const authHeader = req.headers.get("Authorization");
    let userId: string | null = null;
    if (authHeader && Deno.env.get("SUPABASE_ANON_KEY")) {
      const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user } } = await userClient.auth.getUser();
      userId = user?.id || null;
    }
    const { data: cartOwner, error: ownerError } = await admin
      .from("carts")
      .select("user_id, anon_id")
      .eq("id", cartId)
      .maybeSingle();
    if (ownerError || !cartOwner) {
      return new Response(JSON.stringify({ error: "Cart not found" }), { status: 404, headers: CORS_HEADERS });
    }
    const anonId = req.headers.get("x-ev-anon") || "";
    const ownsCart = (userId && cartOwner.user_id === userId) || (anonId && cartOwner.anon_id === anonId);
    if (!ownsCart) {
      return new Response(JSON.stringify({ error: "Cart access denied" }), { status: 403, headers: CORS_HEADERS });
    }

    const { data: cartItems, error: ciErr } = await admin
      .from("cart_items")
      .select("producto_id, qty")
      .eq("cart_id", cartId);
    if (ciErr) throw ciErr;
    if (!cartItems || cartItems.length === 0) {
      return new Response(JSON.stringify({ error: "Cart is empty" }), { status: 400, headers: CORS_HEADERS });
    }

    const productIds = cartItems.map((i: any) => i.producto_id);
    const { data: products, error: pErr } = await admin
      .from("online_products_v")
      .select("id, price_base, price_online, stock")
      .in("id", productIds);
    if (pErr) throw pErr;
    const productMap = new Map((products || []).map((p: any) => [p.id, p]));

    let subtotal = 0;
    const stockIssues: string[] = [];
    for (const item of cartItems) {
      const p = productMap.get(item.producto_id);
      if (!p) continue;
      const qty = Number(item.qty || 0);
      const stock = Number(p.stock ?? 0);
      if (stock > 0 && qty > stock) stockIssues.push(String(item.producto_id));
      const unit = Number(p.price_online ?? p.price_base ?? 0);
      subtotal += qty * unit;
    }
    if (stockIssues.length > 0) {
      return new Response(
        JSON.stringify({ error: "Some items exceed available stock", stockIssues }),
        { status: 409, headers: CORS_HEADERS },
      );
    }

    const promo = promoCodeInput ? await resolvePromoServer(admin, promoCodeInput) : null;
    const discount = computeDiscount(subtotal, promo);
    const subAfterDiscount = Math.max(0, subtotal - discount);
    const freeShippingOverride = freeShippingOverrideRequested && promo?.freeShipping === true;

    const distanceMiles = shippingMethodKey === "local" ? await distanceFromZip(String(shippingIn?.address?.postal_code || ""), shippingSettings) : null;
    let shippingCost = shippingSettings.standard_fee;
    if (shippingMethodKey === "pickup") shippingCost = 0;
    else if (shippingMethodKey === "express") shippingCost = shippingSettings.express_fee;
    else if (shippingMethodKey === "standard") shippingCost = subAfterDiscount >= shippingSettings.standard_free_threshold ? 0 : shippingSettings.standard_fee;
    else if (shippingMethodKey === "local") {
      if (subAfterDiscount >= shippingSettings.local_delivery_free_threshold) shippingCost = 0;
      else if (distanceMiles == null) shippingCost = shippingSettings.zone_30_50_fee;
      else if (distanceMiles <= shippingSettings.free_delivery_radius_miles) shippingCost = shippingSettings.local_delivery_fee;
      else if (distanceMiles <= 50) shippingCost = shippingSettings.zone_30_50_fee;
      else if (distanceMiles <= 100) shippingCost = shippingSettings.zone_50_100_fee;
      else shippingCost = shippingSettings.outside_zone_fee;
    }
    if (freeShippingOverride) shippingCost = 0;

    const taxRate = STATE_TAX[stateCode] || 0;
    const taxes = subAfterDiscount * taxRate;

    const total = Math.max(0, subAfterDiscount + shippingCost + taxes);
    const amount = Math.round(total * 100);

    if (!Number.isFinite(amount) || amount < MIN_PAYMENT_CENTS) {
      return new Response(JSON.stringify({ error: "Computed amount is too low" }), {
        status: 400,
        headers: CORS_HEADERS,
      });
    }

    const metadata = {
      cart_id: cartId,
      subtotal_cents: Math.round(subtotal * 100),
      discount_cents: Math.round(discount * 100),
      subtotal_after_discount_cents: Math.round(subAfterDiscount * 100),
      shipping_cents: Math.round(shippingCost * 100),
      taxes_cents: Math.round(taxes * 100),
      free_shipping_override: freeShippingOverride ? "1" : "0",
      promo_code: promo?.code || "",
      shipping_method: shippingMethodKey,
      delivery_distance_miles: distanceMiles == null ? "" : distanceMiles.toFixed(2),
    };

    const currency = (body?.currency ?? "usd").toLowerCase();

    // ✅ 6. Inicializar Stripe
    const stripe = new Stripe(STRIPE_SECRET_KEY, {
      apiVersion: "2024-06-20",
      httpClient: Stripe.createFetchHttpClient(),
    });

    // ✅ 7. Crear PaymentIntent con el monto calculado en el servidor
    const intent = await stripe.paymentIntents.create({
      amount,
      currency,
      automatic_payment_methods: { enabled: true },
      metadata,
      shipping: shippingIn,
    });

    // ✅ 8. Respuesta con headers CORS
    return new Response(
      JSON.stringify({
        clientSecret: intent.client_secret,
        paymentIntentId: intent.id,
        status: intent.status,
      }),
      { status: 200, headers: CORS_HEADERS },
    );
  } catch (e) {
    console.error("❌ create_payment_intent error:", e);
    return new Response(JSON.stringify({ error: e?.message || "Internal error" }), {
      status: 500,
      headers: CORS_HEADERS,
    });
  }
});
