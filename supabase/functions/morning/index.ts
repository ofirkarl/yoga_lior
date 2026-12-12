// Edge Function: תשלום מקוון דרך מורנינג.
//
//   1. מהאפליקציה (משתמש מחובר, עם Authorization):
//      { "action": "checkout", "product_id": "<uuid>" } → פותח הזמנה ומחזיר { url } של דף התשלום
//      { "action": "test" }                              → הזמנת בדיקה של 1 ₪, למנהלת בלבד
//      { "action": "receipt", "order_id": "<uuid>" }    → קישור ל-PDF של הקבלה
//      { "action": "receipt", "order_id": "<uuid>", "send": true, "email"?: "..." } → שליחת הקבלה למייל
//      (לבעל ההזמנה או למנהלת בלבד)
//   2. ממורנינג, אחרי תשלום: POST לכתובת ?token=<סוד> עם פרטי המסמך שהופק.
//      ההזמנה נסגרת רק אחרי שהמסמך נבדק מול מורנינג (קיים, הסכום תואם).
//
// verify_jwt כבוי כי מורנינג לא שולחת JWT. קריאות מהאפליקציה מאומתות כאן בטוקן של המשתמש.
// מפתחות מורנינג נשמרים רק כסודות של הפונקציה: MORNING_API_ID, MORNING_API_SECRET, ו-MORNING_ENV (לא חובה).

import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  API_BASE, AUTH_BASE, buildFormBody, parseWebhook, readDocument, readDownloadLink, readFormResponse, readPluginId,
  readToken, validEmail, type MorningEnv,
} from "./logic.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// כתובות האפליקציה (APP_ORIGIN, מופרדות בפסיקים). הראשונה היא הראשית; השאר מאפשרות מעבר בין דומיינים.
const APP_ORIGINS = (Deno.env.get("APP_ORIGIN") ?? "https://yoga-lior.vercel.app")
  .split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
const APP_ORIGIN = APP_ORIGINS[0];
const allowedOrigin = (o: string | null): string | null => (o && APP_ORIGINS.includes(o) ? o : null);
const API_ID = Deno.env.get("MORNING_API_ID") ?? "";
const API_SECRET = Deno.env.get("MORNING_API_SECRET") ?? "";
const ENV: MorningEnv = Deno.env.get("MORNING_ENV") === "sandbox" ? "sandbox" : "production";
const PLUGIN_OVERRIDE = Deno.env.get("MORNING_PLUGIN_ID") ?? "";

const cors = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------- מורנינג ----------

let cached: { token: string; until: number } | null = null;

async function morningToken(): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  // הפורמט החדש של מורנינג, ואם הוא לא עובד, הפורמט הוותיק
  const attempts: [string, unknown][] = [
    [`${AUTH_BASE[ENV]}/idp/v1/oauth/token`, { grant_type: "client_credentials", client_id: API_ID, client_secret: API_SECRET }],
    [`${API_BASE[ENV]}/account/token`, { id: API_ID, secret: API_SECRET }],
  ];
  for (const [url, body] of attempts) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const token = readToken(await res.json().catch(() => null));
      if (res.ok && token) {
        cached = { token, until: Date.now() + 20 * 60_000 };
        return token;
      }
      console.error("morning token failed", url, res.status);
    } catch (e) {
      console.error("morning token error", url, String(e));
    }
  }
  throw new Error("morning_auth_failed");
}

async function morning(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: unknown }> {
  const token = await morningToken();
  const res = await fetch(`${API_BASE[ENV]}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401) cached = null;
  return { status: res.status, data: await res.json().catch(() => null) };
}

async function pluginId(docType: number): Promise<string> {
  if (PLUGIN_OVERRIDE) return PLUGIN_OVERRIDE;
  const { data } = await morning(`/documents/info?type=${docType}`);
  const id = readPluginId(data);
  if (!id) throw new Error("no_payment_plugin");
  return id;
}

/** שולח את המסמך למייל דרך מורנינג */
async function emailDocument(docId: string, email: string): Promise<boolean> {
  const { status, data } = await morning(`/documents/${encodeURIComponent(docId)}/email`, {
    method: "POST",
    body: { emails: [email] },
  });
  const d = (data ?? {}) as Record<string, unknown>;
  const failed = status >= 300 || d.success === false || (d.errorCode !== undefined && d.errorCode !== null && Number(d.errorCode) !== 0);
  if (failed) console.error("morning email failed", status, d.errorCode ?? "");
  return !failed;
}

// ---------- השרת ----------

Deno.serve(async (req) => {
  // הכותרת נקבעת לפי המקור של הבקשה, כדי ששתי הכתובות יעבדו בזמן מעבר דומיין
  const res = await handle(req);
  res.headers.set("Access-Control-Allow-Origin", allowedOrigin(req.headers.get("Origin")) ?? APP_ORIGIN);
  return res;
});

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: cfg, error: cfgErr } = await admin.rpc("get_morning_config");
  if (cfgErr || !cfg?.webhook_token) return reply(500, { error: "not_configured" });

  const url = new URL(req.url);
  const hookToken = url.searchParams.get("token");

  // ----- אישור תשלום ממורנינג -----
  if (hookToken !== null) {
    if (!safeEqual(hookToken, String(cfg.webhook_token))) return reply(401, { error: "bad_token" });
    const type = req.headers.get("content-type") ?? "";
    let raw: Record<string, unknown> = {};
    try {
      raw = type.includes("application/json")
        ? await req.json()
        : Object.fromEntries(new URLSearchParams(await req.text()));
    } catch {
      return reply(400, { error: "bad_body" });
    }
    const hook = parseWebhook(raw);
    if (!hook) {
      console.error("morning webhook: unrecognized body keys", Object.keys(raw).join(","));
      return reply(200, { ok: false, skipped: "unrecognized" });
    }
    try {
      // לא סומכים על ההודעה עצמה: בודקים מול מורנינג שהמסמך קיים ומה הסכום שלו
      const { status, data } = await morning(`/documents/${encodeURIComponent(hook.documentId)}`);
      const doc = status < 300 ? readDocument(data) : null;
      if (!doc) {
        console.error("morning webhook: document not verified", status);
        return reply(502, { error: "document_not_verified" }); // מורנינג תנסה שוב
      }
      if (![320, 400].includes(doc.type)) return reply(200, { ok: false, skipped: "wrong_doc_type" });
      const { error } = await admin.rpc("complete_online_order", {
        p_order: hook.orderId, p_doc_id: hook.documentId, p_txn: hook.transactionId, p_amount: doc.amount,
      });
      if (error) {
        console.error("complete_online_order failed", error.message);
        const final = ["order_not_found", "amount_mismatch", "order_not_pending", "doc_already_used"].some((c) => error.message.includes(c));
        return reply(final ? 200 : 500, { ok: false, error: final ? error.message : "retry" });
      }
      // הקבלה למייל של המתאמן, פעם אחת בלבד. כישלון כאן לא מבטל את התשלום.
      try {
        // תופסים את השליחה לפני שליחה, כדי ששתי הודעות במקביל ממורנינג לא ישלחו שתי קבלות
        const { data: o } = await admin.from("orders").update({ receipt_sent_at: new Date().toISOString() })
          .eq("id", hook.orderId).is("receipt_sent_at", null).select("user_id").maybeSingle();
        if (o) {
          const { data: prof } = await admin.from("profiles").select("email").eq("id", o.user_id).maybeSingle();
          const email = validEmail(prof?.email);
          if (!email || !(await emailDocument(hook.documentId, email))) {
            // לא נשלח: משחררים, כדי שאפשר יהיה לשלוח ידנית מהאפליקציה
            await admin.from("orders").update({ receipt_sent_at: null }).eq("id", hook.orderId);
          }
        }
      } catch (e) {
        console.error("auto receipt email failed", String(e));
      }
      return reply(200, { ok: true });
    } catch (e) {
      console.error("morning webhook error", String(e));
      return reply(500, { error: "retry" });
    }
  }

  // ----- פתיחת תשלום מהאפליקציה -----
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return reply(401, { error: "not_signed_in" });
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: who } = await asCaller.auth.getUser();
  if (!who?.user) return reply(401, { error: "not_signed_in" });
  if (!API_ID || !API_SECRET) return reply(503, { error: "payments_not_configured" });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "bad_json" });
  }

  // ----- קבלה: קישור או שליחה למייל -----
  if (body.action === "receipt" && typeof body.order_id === "string") {
    // דרך הטוקן של המשתמש: מתאמן רואה רק את ההזמנות שלו, מנהלת את כולן
    const { data: o } = await asCaller.from("orders").select("id, user_id, status, provider_ref").eq("id", body.order_id).maybeSingle();
    if (!o) return reply(404, { error: "order_not_found" });
    if (o.status !== "paid" || !o.provider_ref) return reply(400, { error: "receipt_not_ready" });
    try {
      if (body.send === true) {
        // כתובת חופשית רק למנהלת. מתאמן שולח רק לכתובת שבחשבון שלו.
        const custom = body.email !== undefined && body.email !== null && body.email !== "";
        if (custom) {
          const { data: isAdmin } = await asCaller.rpc("is_admin");
          if (isAdmin !== true) return reply(403, { error: "admin_only" });
        }
        let email = validEmail(body.email);
        if (body.email !== undefined && body.email !== null && body.email !== "" && !email) return reply(400, { error: "bad_email" });
        if (!email) {
          const { data: prof } = await admin.from("profiles").select("email").eq("id", o.user_id).maybeSingle();
          email = validEmail(prof?.email);
        }
        if (!email) return reply(400, { error: "email_required" });
        if (!(await emailDocument(o.provider_ref, email))) return reply(502, { error: "receipt_send_failed" });
        await admin.from("orders").update({ receipt_sent_at: new Date().toISOString() }).eq("id", o.id);
        return reply(200, { sent: true, email });
      }
      const { status, data } = await morning(`/documents/${encodeURIComponent(o.provider_ref)}/download/links`);
      const link = status < 300 ? readDownloadLink(data) : null;
      if (!link) return reply(502, { error: "receipt_link_failed" });
      return reply(200, { url: link });
    } catch (e) {
      console.error("receipt error", String(e));
      return reply(502, { error: "receipt_link_failed" });
    }
  }

  let order: { id: string; title: string; amount_ils: number | string; payment_url?: string | null; checkout_started_at?: string | null } | null = null;
  if (body.action === "test") {
    const { data, error } = await asCaller.rpc("admin_create_test_order");
    if (error) return reply(403, { error: error.message.includes("admin_only") ? "admin_only" : "order_failed" });
    order = data;
  } else if (body.action === "checkout" && typeof body.product_id === "string") {
    if (!cfg.online_payments) return reply(400, { error: "online_payments_off" });
    const { data, error } = await asCaller.rpc("create_order", { p_product: body.product_id });
    if (error) {
      const code = ["product_unavailable", "once_per_user", "too_many_pending_orders", "card_still_active", "not_allowed"].find((c) => error.message.includes(c));
      return reply(400, { error: code ?? "order_failed" });
    }
    order = data;
  } else {
    return reply(400, { error: "unknown_action" });
  }
  if (!order) return reply(500, { error: "order_failed" });

  // דף תשלום שנפתח בחצי השעה האחרונה לאותה הזמנה: מחזירים אותו, כדי שלחיצה כפולה
  // או חזרה לאחור לא ייצרו דף תשלום שני (ואפשרות לשלם פעמיים).
  if (body.action === "checkout" && order.payment_url && order.checkout_started_at &&
      Date.now() - new Date(order.checkout_started_at).getTime() < 30 * 60_000) {
    return reply(200, { url: order.payment_url, order_id: order.id, reused: true });
  }

  const { data: p } = await admin.from("profiles").select("full_name, email, phone").eq("id", who.user.id).maybeSingle();
  const docType = Number(cfg.doc_type) === 400 ? 400 : 320;

  try {
    const form = buildFormBody({
      orderId: order.id,
      title: order.title,
      amount: Number(order.amount_ils),
      docType,
      pluginId: await pluginId(docType),
      client: { name: p?.full_name ?? "", email: p?.email ?? null, phone: p?.phone ?? null },
      appOrigin: allowedOrigin(req.headers.get("Origin")) ?? APP_ORIGIN,
      notifyUrl: `${SUPABASE_URL}/functions/v1/morning?token=${cfg.webhook_token}`,
    });
    const { data } = await morning("/payments/form", { method: "POST", body: form });
    const r = readFormResponse(data);
    if ("error" in r) {
      console.error("morning payments/form failed", r.error);
      return reply(502, { error: "payment_page_failed" });
    }
    await admin.from("orders").update({ payment_url: r.url, checkout_started_at: new Date().toISOString() }).eq("id", order.id);
    return reply(200, { url: r.url, order_id: order.id });
  } catch (e) {
    const msg = String(e);
    console.error("checkout error", msg);
    if (msg.includes("morning_auth_failed")) return reply(502, { error: "payments_auth_failed" });
    if (msg.includes("no_payment_plugin")) return reply(502, { error: "no_payment_plugin" });
    return reply(502, { error: "payment_page_failed" });
  }
}
