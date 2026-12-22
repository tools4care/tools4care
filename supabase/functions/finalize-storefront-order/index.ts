import Stripe from "https://esm.sh/stripe@16.6.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

const fmt = (n: number) => Number(n || 0).toFixed(2);
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

function formatAddress(addr: any): string {
  if (!addr) return "";
  const lines = [
    [addr.line1, addr.line2].filter(Boolean).join(" "),
    [addr.city, addr.state, addr.postal_code].filter(Boolean).join(", "),
    addr.country || "US",
  ].filter(Boolean);
  return lines.join("<br/>");
}

function buildItemsRows(items: any[]): string {
  return items
    .map(
      (it) =>
        `<tr><td style="padding:6px 0;">${esc(it.nombre)} ${it.codigo ? `<span style="color:#9ca3af;">(${esc(it.codigo)})</span>` : ""} × ${Number(it.qty || 0)}</td><td align="right" style="padding:6px 0;">$${fmt(Number(it.qty || 0) * Number(it.precio_unit || 0))}</td></tr>`
    )
    .join("");
}

function buildCustomerEmailHtml(opts: {
  orderId: number | string;
  order: Record<string, any>;
  items: any[];
  isPickup: boolean;
  storeName: string;
  storeAddress: string;
  storeEmail: string;
  storePhone: string;
}) {
  const { orderId, order, items, isPickup, storeName, storeAddress, storeEmail, storePhone } = opts;
  const fulfillmentHtml = isPickup
    ? `<h3 style="margin:16px 0 8px;font-size:16px;">Pickup</h3><p style="margin:0;color:#374151;font-size:14px;">${esc(storeName)}<br/>${esc(storeAddress)}</p>`
    : `<h3 style="margin:16px 0 8px;font-size:16px;">Shipping address</h3><p style="margin:0;color:#374151;font-size:14px;">${formatAddress(order.address_json)}</p>`;
  const date = new Date().toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "long",
    timeStyle: "short",
  });
  const contactParts = [storeEmail, storePhone].filter(Boolean).map(esc).join(" · ");
  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;">
      <h2 style="margin:0 0 4px;color:#047857;">Order #${orderId} confirmed</h2>
      <p style="margin:0 0 4px;color:#374151;font-size:14px;">Thanks, <b>${esc(order.name || "Customer")}</b>. We received your order.</p>
      <p style="margin:0 0 16px;color:#9ca3af;font-size:12px;">${esc(date)} ET</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        ${buildItemsRows(items)}
        <tr><td style="padding-top:10px;border-top:1px solid #e5e7eb;">Subtotal</td><td align="right" style="padding-top:10px;border-top:1px solid #e5e7eb;">$${fmt(order.amount_subtotal)}</td></tr>
        <tr><td>Shipping</td><td align="right">$${fmt(order.amount_shipping)}</td></tr>
        <tr><td>Taxes</td><td align="right">$${fmt(order.amount_taxes)}</td></tr>
        <tr><td style="font-weight:bold;padding-top:6px;">Total paid</td><td align="right" style="font-weight:bold;padding-top:6px;">$${fmt(order.amount_total)}</td></tr>
      </table>
      ${fulfillmentHtml}
      ${contactParts ? `<p style="margin:20px 0 0;color:#9ca3af;font-size:12px;">Questions about your order? Contact us at ${contactParts}.</p>` : ""}
    </div>`;
}

function buildSellerEmailHtml(opts: {
  orderId: number | string;
  order: Record<string, any>;
  items: any[];
  isPickup: boolean;
  adminLink: string;
}) {
  const { orderId, order, items, isPickup, adminLink } = opts;
  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;">
      <h2 style="margin:0 0 12px;">New Order #${orderId} — $${fmt(order.amount_total)}</h2>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
        <tr><td style="padding:6px 0;color:#6b7280;">Customer</td><td style="padding:6px 0;"><b>${esc(order.name || "Guest")}</b></td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Email</td><td style="padding:6px 0;">${esc(order.email || "—")}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Phone</td><td style="padding:6px 0;">${esc(order.phone || "—")}</td></tr>
        <tr><td style="padding:6px 0;color:#6b7280;">Fulfillment</td><td style="padding:6px 0;">${isPickup ? "Pickup" : `Delivery — ${formatAddress(order.address_json)}`}</td></tr>
      </table>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        ${buildItemsRows(items)}
        <tr><td style="font-weight:bold;padding-top:6px;border-top:1px solid #e5e7eb;">Total paid</td><td align="right" style="font-weight:bold;padding-top:6px;border-top:1px solid #e5e7eb;">$${fmt(order.amount_total)}</td></tr>
      </table>
      <p style="margin-top:16px;"><a href="${adminLink}" style="color:#2563eb;">View order in admin →</a></p>
    </div>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!stripeKey || !supabaseUrl || !serviceKey) return json({ error: "Server is not configured" }, 500);

    const body = await req.json();
    const paymentIntentId = String(body?.payment_intent_id || "").trim();
    const cartId = String(body?.cart_id || "").trim();
    if (!paymentIntentId || !cartId) return json({ error: "Payment and cart are required" }, 400);

    const stripe = new Stripe(stripeKey, {
      apiVersion: "2024-06-20",
      httpClient: Stripe.createFetchHttpClient(),
    });
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ["latest_charge"],
    });
    if (intent.status !== "succeeded") return json({ error: "Payment is not approved" }, 409);
    if (String(intent.metadata?.cart_id || "") !== cartId) return json({ error: "Payment does not match this cart" }, 403);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: existing } = await admin.from("orders").select("id").eq("payment_intent_id", paymentIntentId).maybeSingle();
    if (existing?.id) return json({ ok: true, order_id: existing.id, already_finalized: true });

    const { data: cartItems, error: cartError } = await admin
      .from("cart_items").select("producto_id,qty").eq("cart_id", cartId);
    if (cartError) throw cartError;
    if (!cartItems?.length) return json({ error: "Cart is empty" }, 409);

    const productIds = cartItems.map((item: any) => item.producto_id);
    const [{ data: products, error: productError }, { data: prices, error: priceError }] = await Promise.all([
      admin.from("productos").select("id,nombre,marca,codigo").in("id", productIds),
      admin.from("online_products_v").select("id,price_base,price_online").in("id", productIds),
    ]);
    if (productError) throw productError;
    if (priceError) throw priceError;
    const productMap = new Map((products || []).map((product: any) => [product.id, product]));
    const priceMap = new Map((prices || []).map((price: any) => [price.id, price]));
    const items = cartItems.map((item: any) => {
      const product: any = productMap.get(item.producto_id);
      const price: any = priceMap.get(item.producto_id);
      if (!product) throw new Error(`Product ${item.producto_id} is unavailable`);
      return {
        producto_id: item.producto_id,
        nombre: product.nombre,
        qty: Number(item.qty || 0),
        precio_unit: Number(price?.price_online ?? price?.price_base ?? 0),
        marca: product.marca,
        codigo: product.codigo,
        taxable: true,
      };
    });

    // Buyer info: prefer what the checkout form actually collected, then fall
    // back to whatever Stripe captured for this PaymentIntent/charge (Apple
    // Pay and other wallets provide billing details even when the checkout
    // form itself was skipped). A paid order should only end up with no
    // name/email/phone if genuinely none of these sources had anything.
    const shipping = body?.shipping || {};
    const charge: any = (intent as any).latest_charge || null;
    const billing = charge?.billing_details || {};
    const metadata = intent.metadata || {};
    const cents = (key: string) => Number(metadata[key] || 0) / 100;

    const pickFirst = (...vals: Array<string | null | undefined>) => {
      for (const v of vals) {
        const t = String(v || "").trim();
        if (t) return t;
      }
      return null;
    };

    const name = pickFirst(shipping.name, intent.shipping?.name, billing.name);
    const email = pickFirst(shipping.email, intent.receipt_email, billing.email);
    const phone = pickFirst(shipping.phone, intent.shipping?.phone, billing.phone)?.replace(/\D/g, "") || null;
    const shippingMethod = pickFirst(shipping.method, metadata.shipping_method);
    const isPickup = shippingMethod === "pickup";
    const addressSource = !isPickup
      ? shipping.address_json || intent.shipping?.address || billing.address || null
      : null;

    const order = {
      payment_intent_id: intent.id,
      amount_total: Number(intent.amount_received || intent.amount || 0) / 100,
      amount_subtotal: cents("subtotal_cents"),
      amount_shipping: cents("shipping_cents"),
      amount_taxes: cents("taxes_cents"),
      amount_discount: cents("discount_cents"),
      currency: intent.currency || "usd",
      email,
      phone,
      name,
      address_json: addressSource,
      promo_code: metadata.promo_code || null,
      shipping_method: shippingMethod,
    };

    const { data: orderId, error: finalizeError } = await admin.rpc("finalize_storefront_order", {
      p_order: order,
      p_items: items,
    });
    if (finalizeError) throw finalizeError;

    await admin.from("cart_items").delete().eq("cart_id", cartId);

    // Send both notification emails server-side so they fire regardless of
    // whether the buyer's browser tab is still open. A failure here must
    // never fail the order — it's already paid and finalized above.
    try {
      const { data: biz } = await admin.from("business_info").select("data").eq("id", "default").maybeSingle();
      const storeData = biz?.data || {};
      const storeEmail = String(storeData.email || "").trim();
      const storeName = String(storeData.name || "Tools4Care");
      const storeAddress = String(storeData.address || "");
      const storePhone = String(storeData.contacts?.[0]?.phone || "").trim();
      const siteUrl = (Deno.env.get("PUBLIC_APP_URL") || Deno.env.get("SITE_URL") || "https://tools4care.vercel.app").replace(/\/$/, "");
      const adminLink = `${siteUrl}/online/orders?order=${orderId}`;
      const sendEmail = (to: string, subject: string, html: string) =>
        admin.functions.invoke("send-order-email", { body: { to, subject, html } });

      const emailJobs: Promise<any>[] = [];
      if (order.email) {
        emailJobs.push(
          sendEmail(
            order.email,
            `Order #${orderId} confirmed — Tools4Care`,
            buildCustomerEmailHtml({ orderId, order, items, isPickup, storeName, storeAddress, storeEmail, storePhone })
          )
        );
      } else {
        console.error("finalize-storefront-order: no buyer email available, skipping customer email", { orderId });
      }
      if (storeEmail) {
        emailJobs.push(
          sendEmail(
            storeEmail,
            `New Order #${orderId} — $${fmt(order.amount_total)}`,
            buildSellerEmailHtml({ orderId, order, items, isPickup, adminLink })
          )
        );
      }
      const results = await Promise.allSettled(emailJobs);
      results.forEach((r) => {
        if (r.status === "rejected") {
          console.error("finalize-storefront-order: email send failed", { orderId, reason: r.reason });
        } else if (r.value?.error) {
          console.error("finalize-storefront-order: email send returned an error", { orderId, error: r.value.error });
        }
      });
    } catch (emailError) {
      console.error("finalize-storefront-order: email step failed", { orderId, emailError });
    }

    return json({ ok: true, order_id: orderId });
  } catch (error: any) {
    console.error("finalize-storefront-order", error);
    return json({ error: error?.message || "Could not finalize order" }, 500);
  }
});
