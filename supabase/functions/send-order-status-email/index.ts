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

// Only customer-meaningful transitions get an email. Internal workflow
// states (processing/preparing) would just be noise for the buyer.
const STATUS_COPY: Record<string, { subject: (orderId: string) => string; heading: string; emoji: string; color: string; body: (ctx: any) => string }> = {
  ready: {
    subject: (orderId) => `Order #${orderId} is ready for pickup — Tools4Care`,
    heading: "Your order is ready for pickup!",
    emoji: "📦",
    color: "#1d4ed8",
    body: (ctx) => `Come by <b>${esc(ctx.storeName)}</b> at <b>${esc(ctx.storeAddress)}</b> to pick up order #${ctx.orderId} whenever works for you.`,
  },
  shipped: {
    subject: (orderId) => `Order #${orderId} has shipped — Tools4Care`,
    heading: "Your order is on its way!",
    emoji: "🚚",
    color: "#1d4ed8",
    body: (ctx) =>
      `Order #${ctx.orderId} has shipped${ctx.trackingNumber ? ` with tracking number <b>${esc(ctx.trackingNumber)}</b>` : ""} and is headed to:<br/>${formatAddress(ctx.address) || "your delivery address"}`,
  },
  delivered: {
    subject: (orderId) => `Order #${orderId} was delivered — Tools4Care`,
    heading: "Your order was delivered",
    emoji: "✅",
    color: "#047857",
    body: (ctx) => `Order #${ctx.orderId} has been delivered. Thanks for shopping with us!`,
  },
  canceled: {
    subject: (orderId) => `Order #${orderId} was canceled — Tools4Care`,
    heading: "Your order was canceled",
    emoji: "⚠️",
    color: "#b91c1c",
    body: (ctx) => `Order #${ctx.orderId} has been canceled. If you have questions, just reply to this email.`,
  },
  refunded: {
    subject: (orderId) => `Order #${orderId} was refunded — Tools4Care`,
    heading: "Your order was refunded",
    emoji: "💳",
    color: "#374151",
    body: (ctx) => `Order #${ctx.orderId} ($${fmt(ctx.amountTotal)}) has been refunded.`,
  },
};

function buildStatusEmailHtml(opts: {
  orderId: number | string;
  heading: string;
  emoji: string;
  color: string;
  bodyHtml: string;
  customerName: string;
  storeUrl: string;
}) {
  return `<!doctype html>
<html>
<head><meta charset="UTF-8" /></head>
<body style="margin:0;background:#f6f7f9;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:24px 12px;">
    <tr><td align="center">
      <table width="560" style="max-width:560px;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td style="padding:24px 28px;background:${opts.color};color:#fff;font-family:sans-serif;">
          <div style="font-size:28px;line-height:1;margin-bottom:8px;">${opts.emoji}</div>
          <div style="font-size:19px;font-weight:700;">${esc(opts.heading)}</div>
        </td></tr>
        <tr><td style="padding:24px 28px;font-family:Arial,Helvetica,sans-serif;">
          <p style="margin:0 0 14px;color:#374151;font-size:14px;">Hi <b>${esc(opts.customerName || "there")}</b>,</p>
          <p style="margin:0 0 22px;color:#374151;font-size:14px;line-height:1.6;">${opts.bodyHtml}</p>
          <div style="text-align:center;">
            <a href="${opts.storeUrl}" style="display:inline-block;background:${opts.color};color:#fff;text-decoration:none;font-weight:bold;font-size:14px;padding:12px 24px;border-radius:8px;">
              Visit the store
            </a>
          </div>
        </td></tr>
        <tr><td style="padding:16px 28px;background:#f9fafb;border-top:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;">
          <p style="margin:0;font-size:12px;color:#9ca3af;text-align:center;">Tools4Care · 108 Lafayette St, Salem, MA 01970</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    if (!serviceKey || !supabaseUrl) return json({ error: "Server is not configured" }, 500);

    // This endpoint reads order PII and emails real customers, so it must
    // only ever be triggered by our own DB trigger (service role), never by
    // an anon/authenticated caller guessing order ids.
    const authHeader = req.headers.get("authorization") || "";
    if (authHeader !== `Bearer ${serviceKey}`) return json({ error: "Forbidden" }, 403);

    const body = await req.json();
    const orderId = body?.order_id;
    const status = String(body?.status || "");
    const copy = STATUS_COPY[status];
    if (!orderId || !copy) return json({ ok: true, skipped: true });

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: order } = await admin
      .from("orders")
      .select("id,name,email,amount_total,address_json,shipping_method,tracking_number")
      .eq("id", orderId)
      .maybeSingle();
    if (!order?.email) return json({ ok: true, skipped: "no buyer email on file" });

    const { data: biz } = await admin.from("business_info").select("data").eq("id", "default").maybeSingle();
    const storeData = biz?.data || {};
    const storeName = String(storeData.name || "Tools4Care");
    const storeAddress = String(storeData.address || "");

    const bodyHtml = copy.body({
      orderId,
      storeName,
      storeAddress,
      address: order.address_json,
      trackingNumber: order.tracking_number,
      amountTotal: order.amount_total,
    });
    const siteUrl = (Deno.env.get("PUBLIC_APP_URL") || "https://tools4care.com").replace(/\/$/, "");
    const html = buildStatusEmailHtml({
      orderId,
      heading: copy.heading,
      emoji: copy.emoji,
      color: copy.color,
      bodyHtml,
      customerName: order.name,
      storeUrl: `${siteUrl}/store`,
    });

    const { error } = await admin.functions.invoke("send-order-email", {
      body: { to: order.email, subject: copy.subject(String(orderId)), html },
    });
    if (error) {
      console.error("send-order-status-email: send failed", { orderId, status, error });
      return json({ error: "Email send failed" }, 500);
    }

    return json({ ok: true });
  } catch (error: any) {
    console.error("send-order-status-email", error);
    return json({ error: error?.message || "Could not send status email" }, 500);
  }
});
