import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

const RESEND_BATCH_SIZE = 100;

function buildAnnouncementHtml(name: string, storeUrl: string, unsubscribeUrl: string) {
  const greetingName = name?.trim() ? esc(name.trim().split(" ")[0]) : "there";
  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1f2937;">
      <h1 style="color:#1d4ed8;margin:0 0 16px;">Tools4Care is now online!</h1>
      <p style="font-size:15px;line-height:1.6;">Hi ${greetingName},</p>
      <p style="font-size:15px;line-height:1.6;">
        Great news — you can now shop Tools4Care products from your phone or computer, any time.
        Browse the full catalog, grab weekly deals, and pick pickup or delivery at checkout.
      </p>
      <div style="text-align:center;margin:28px 0;">
        <a href="${storeUrl}" style="display:inline-block;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:bold;padding:14px 28px;border-radius:8px;">
          Visit the store
        </a>
      </div>
      <p style="font-size:14px;line-height:1.6;color:#4b5563;">
        Thanks for being a Tools4Care customer — we hope you enjoy shopping online.
      </p>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:28px 0 16px;" />
      <p style="font-size:12px;color:#9ca3af;text-align:center;">
        Tools4Care · 108 Lafayette St, Salem, MA 01970<br/>
        <a href="${unsubscribeUrl}" style="color:#9ca3af;">Unsubscribe from marketing emails</a>
      </p>
    </div>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!resendKey || !supabaseUrl || !serviceKey) return json({ error: "Server is not configured" }, 500);

    // Only our own service-role call can trigger a blast to every client —
    // this is a one-time manual campaign, never exposed to anon/authenticated.
    const authHeader = req.headers.get("authorization") || "";
    if (authHeader !== `Bearer ${serviceKey}`) return json({ error: "Forbidden" }, 403);

    const body = await req.json().catch(() => ({}));
    const dryRun = Boolean(body?.dry_run);
    const fromAddress = String(body?.from || "Tools4Care <store@tools4care.com>");
    const siteUrl = (Deno.env.get("PUBLIC_APP_URL") || "https://tools4care.com").replace(/\/$/, "");

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: clientes, error } = await admin
      .from("clientes")
      .select("id,nombre,email")
      .not("email", "is", null)
      .neq("email", "")
      .eq("email_opt_out", false);
    if (error) throw error;

    const recipients = (clientes || []).filter((c: any) => /\S+@\S+\.\S+/.test(c.email));

    if (dryRun) {
      return json({ ok: true, dry_run: true, recipient_count: recipients.length });
    }

    const batches: any[][] = [];
    for (let i = 0; i < recipients.length; i += RESEND_BATCH_SIZE) {
      batches.push(recipients.slice(i, i + RESEND_BATCH_SIZE));
    }

    let sent = 0;
    const failures: any[] = [];

    for (const batch of batches) {
      const payload = batch.map((c: any) => ({
        from: fromAddress,
        to: [c.email],
        subject: "Tools4Care is now online — shop anytime",
        html: buildAnnouncementHtml(
          c.nombre,
          `${siteUrl}/store`,
          `${siteUrl}/unsubscribe?id=${c.id}`
        ),
      }));

      const res = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        sent += batch.length;
      } else {
        const text = await res.text().catch(() => "");
        console.error("send-launch-announcement: batch failed", { status: res.status, text });
        failures.push({ status: res.status, count: batch.length });
      }
    }

    return json({ ok: true, total: recipients.length, sent, failures });
  } catch (error: any) {
    console.error("send-launch-announcement", error);
    return json({ error: error?.message || "Could not send the announcement" }, 500);
  }
});
