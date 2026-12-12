// Edge Function: שולחת התראות Push. למנהלות (הרשמה חדשה) ולתלמידים ולתלמידות (מקום שהתפנה ברשימת ההמתנה).
//
// שתי דרכים לקרוא לה:
//   1. מהטריגרים בבסיס הנתונים (pg_net), עם הכותרת x-notify-secret.
//      { "event": "new_signup", "user_id": "<uuid>" }
//      { "event": "waitlist_offer", "booking_id": "<uuid>" }
//      { "event": "new_order", "order_id": "<uuid>" }
//      { "event": "order_paid", "order_id": "<uuid>" }  → תשלום מקוון שאושר
//      { "event": "class_auto_cancelled", "session_id": "<uuid>", "booked": 2 }  → למנהלות
//      { "event": "class_cancelled_members", "session_id": "<uuid>" }            → למי שהיו רשומים
//      { "event": "class_cancelled_admin", "session_id": "<uuid>", "user_ids": [...] } → ליאור ביטלה: למי שהיו רשומים
//      { "event": "class_moved", "session_id": "<uuid>", "old_starts_at": "...", "user_ids": [...] } → שינוי מועד
//      { "event": "waitlist_auto_booked", "booking_id": "<uuid>" } → נרשמה אוטומטית מרשימת ההמתנה
//      { "event": "workshop_cancelled", "booking_id": "<uuid>" } → ביטול השתתפות בסדנה: לליאור
//      { "event": "workshop_refunded", "booking_id": "<uuid>" } → ההחזר בוצע: לתלמיד
//      { "event": "workshop_published", "workshop_id": "<uuid>" } → סדנה חדשה: לכל התלמידים הפעילים
//      { "event": "duplicate_payment", "order_id": "<uuid>", "amount": 375 } → תשלום שני לאותה הזמנה, צריך זיכוי
//      { "event": "order_needs_attention", "order_id": "<uuid>" }  → התשלום עבר אבל הכרטיסייה לא נפתחה
//   שתי ההתראות האחרונות יוצאות תמיד, גם אם ליאור כיבתה התראות תשלום.
//   ליאור בוחרת בהגדרות אילו סוגים יוצאים (settings.notify_prefs, מפתח שחסר = פעיל).
//   2. מהאפליקציה, כמשתמשת מחוברת, כדי לבדוק שההתראות מגיעות למכשיר שלה:
//      { "event": "test" }  → נשלחת התראה רק למכשירים של מי שביקשה.
//
// verify_jwt כבוי כי הטריגר לא שולח JWT. כל קריאה מאומתת כאן: או בסוד, או בטוקן של המשתמשת.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { sendPush, type Vapid } from "./webpush.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// כתובות האפליקציה (APP_ORIGIN, מופרדות בפסיקים). הראשונה היא הראשית; השאר מאפשרות מעבר בין דומיינים.
const APP_ORIGINS = (Deno.env.get("APP_ORIGIN") ?? "https://yoga-lior.vercel.app")
  .split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
const APP_ORIGIN = APP_ORIGINS[0];
const allowedOrigin = (o: string | null): string | null => (o && APP_ORIGINS.includes(o) ? o : null);

const cors = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const TZ = "Asia/Jerusalem";
function timeText(iso: string): string {
  return new Intl.DateTimeFormat("he-IL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}
/** "היום ב-18:30", "מחר ב-07:30" או "יום ראשון ב-18:30" */
function whenText(iso: string): string {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
  const d = new Date(iso);
  const today = day(new Date());
  const tomorrow = day(new Date(Date.now() + 86_400_000));
  const label = day(d) === today ? "היום" : day(d) === tomorrow ? "מחר"
    : new Intl.DateTimeFormat("he-IL", { timeZone: TZ, weekday: "long" }).format(d);
  return `${label} ב-${timeText(iso)}`;
}

interface Sub { id: string; user_id: string; endpoint: string; p256dh: string; auth: string }

Deno.serve(async (req) => {
  // הכותרת נקבעת לפי המקור של הבקשה, כדי ששתי הכתובות יעבדו בזמן מעבר דומיין
  const res = await handle(req);
  res.headers.set("Access-Control-Allow-Origin", allowedOrigin(req.headers.get("Origin")) ?? APP_ORIGIN);
  return res;
});

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "bad_json" });
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: cfg, error: cfgErr } = await admin.rpc("get_push_config");
  if (cfgErr || !cfg?.vapid || !cfg?.notify_secret) return reply(500, { error: "not_configured" });
  const vapid = cfg.vapid as Vapid;

  // מי קורא?
  const secret = req.headers.get("x-notify-secret");
  let targetUsers: string[];
  let payload: { title: string; body: string; url: string; tag: string };

  if (secret !== null) {
    if (!safeEqual(secret, String(cfg.notify_secret))) return reply(401, { error: "bad_secret" });

    // סוג התראה שליאור כיבתה לא יוצא
    const PREF: Record<string, string> = {
      new_signup: "signup", new_order: "order", order_paid: "paid", class_auto_cancelled: "auto_cancel",
      waitlist_offer: "waitlist", waitlist_auto_booked: "waitlist", class_cancelled_members: "cancelled", class_cancelled_admin: "cancelled", class_moved: "moved",
    };
    const prefKey = PREF[String(body.event)];
    if (prefKey) {
      const { data: st } = await admin.from("settings").select("notify_prefs").maybeSingle();
      const prefs = (st?.notify_prefs ?? {}) as Record<string, unknown>;
      if (prefs[prefKey] === false) return reply(200, { sent: 0, skipped: "turned_off" });
    }

    if (body.event === "new_signup" && typeof body.user_id === "string") {
      const { data: p } = await admin.from("profiles").select("full_name, email, status").eq("id", body.user_id).maybeSingle();
      if (!p || p.status !== "pending") return reply(200, { sent: 0, skipped: "not_pending" });
      const who = (p.full_name || "").trim() || p.email || "משתמש חדש";
      payload = {
        title: "בקשת הצטרפות חדשה",
        body: `${who}. הבקשה ממתינה לאישורך.`,
        url: "/?tab=members",
        tag: `signup-${body.user_id}`,
      };
      const { data: admins } = await admin.from("profiles").select("id").eq("role", "admin").eq("status", "active");
      targetUsers = (admins ?? []).map((a) => a.id);
    } else if (body.event === "waitlist_offer" && typeof body.booking_id === "string") {
      // הצעה ממקום שהתפנה: הודעה רק למתאמנת שקיבלה אותה
      const { data: b } = await admin
        .from("bookings")
        .select("user_id, status, offer_expires_at, offer_open, session:class_sessions!inner(title, starts_at)")
        .eq("id", body.booking_id)
        .maybeSingle();
      const s = b?.session as unknown as { title: string; starts_at: string } | undefined;
      if (!b || !s || b.status !== "waitlist" || !b.offer_expires_at || new Date(b.offer_expires_at) <= new Date()) {
        return reply(200, { sent: 0, skipped: "no_offer" });
      }
      const when = whenText(s.starts_at);
      payload = b.offer_open
        ? {
          title: "התפנה מקום בשיעור",
          body: `${s.title}, ${when}. המקום יינתן לפי סדר האישור.`,
          url: "/?tab=mine",
          tag: `offer-${body.booking_id}`,
        }
        : {
          title: "התפנה עבורך מקום בשיעור",
          body: `${s.title}, ${when}. המקום שמור עבורך עד ${timeText(b.offer_expires_at)}.`,
          url: "/?tab=mine",
          tag: `offer-${body.booking_id}`,
        };
      targetUsers = [b.user_id];
    } else if (body.event === "waitlist_auto_booked" && typeof body.booking_id === "string") {
      const { data: b } = await admin
        .from("bookings")
        .select("user_id, status, session:class_sessions!inner(title, starts_at, status)")
        .eq("id", body.booking_id)
        .maybeSingle();
      const s = b?.session as unknown as { title: string; starts_at: string; status: string } | undefined;
      if (!b || !s || b.status !== "booked" || s.status !== "scheduled") return reply(200, { sent: 0, skipped: "not_booked" });
      payload = {
        title: "ההרשמה לשיעור הושלמה",
        body: `${s.title}, ${whenText(s.starts_at)}. התפנה מקום, וההרשמה מרשימת ההמתנה הושלמה אוטומטית. הכניסה נוכתה מהכרטיסייה.`,
        url: "/?tab=mine",
        tag: `autobook-${body.booking_id}`,
      };
      targetUsers = [b.user_id];
    } else if (body.event === "order_paid" && typeof body.order_id === "string") {
      // תשלום מקוון שאושר: ליאור לא צריכה לעשות כלום, רק לדעת
      const { data: o } = await admin
        .from("orders")
        .select("title, amount_ils, status, buyer:profiles!inner(full_name)")
        .eq("id", body.order_id)
        .maybeSingle();
      if (!o || o.status !== "paid") return reply(200, { sent: 0, skipped: "not_paid" });
      const buyer = (o.buyer as unknown as { full_name: string } | null)?.full_name || "לקוח";
      payload = {
        title: "תשלום התקבל",
        body: `${buyer}: ${o.title}, ${Number(o.amount_ils).toLocaleString("he-IL")} ₪. הכרטיסייה נפתחה.`,
        url: "/?tab=room",
        tag: `paid-${body.order_id}`,
      };
      const { data: admins } = await admin.from("profiles").select("id").eq("role", "admin").eq("status", "active");
      targetUsers = (admins ?? []).map((a) => a.id);
    } else if ((body.event === "duplicate_payment" || body.event === "order_needs_attention") && typeof body.order_id === "string") {
      const { data: o } = await admin
        .from("orders")
        .select("title, amount_ils, buyer:profiles!inner(full_name)")
        .eq("id", body.order_id)
        .maybeSingle();
      if (!o) return reply(200, { sent: 0, skipped: "no_order" });
      const buyer = (o.buyer as unknown as { full_name: string } | null)?.full_name || "מתאמן";
      const amount = Number(body.event === "duplicate_payment" ? body.amount : o.amount_ils) || 0;
      payload = body.event === "duplicate_payment"
        ? {
          title: "תשלום כפול",
          body: `${buyer} שילם פעמיים על ${o.title} (${amount.toLocaleString("he-IL")} ₪). כדאי להפיק זיכוי במורנינג.`,
          url: "/?tab=room",
          tag: `dup-${body.order_id}`,
        }
        : {
          title: "תשלום שדורש טיפול",
          body: `${buyer} שילם על ${o.title}, אבל הכרטיסייה לא נפתחה אוטומטית. הפרטים בחדר הבקרה.`,
          url: "/?tab=room",
          tag: `attention-${body.order_id}`,
        };
      const { data: admins } = await admin.from("profiles").select("id").eq("role", "admin").eq("status", "active");
      targetUsers = (admins ?? []).map((a) => a.id);
    } else if (body.event === "new_order" && typeof body.order_id === "string") {
      const { data: o } = await admin
        .from("orders")
        .select("title, amount_ils, status, buyer:profiles!inner(full_name)")
        .eq("id", body.order_id)
        .maybeSingle();
      if (!o || o.status !== "pending") return reply(200, { sent: 0, skipped: "not_pending" });
      const buyer = (o.buyer as unknown as { full_name: string } | null)?.full_name || "לקוח";
      payload = {
        title: "הזמנה חדשה",
        body: `${buyer}: ${o.title}, ${Number(o.amount_ils).toLocaleString("he-IL")} ₪. ממתינה לתשלום.`,
        url: "/?tab=room",
        tag: `order-${body.order_id}`,
      };
      const { data: admins } = await admin.from("profiles").select("id").eq("role", "admin").eq("status", "active");
      targetUsers = (admins ?? []).map((a) => a.id);
    } else if ((body.event === "class_auto_cancelled" || body.event === "class_cancelled_members") && typeof body.session_id === "string") {
      // שיעור שבוטל אוטומטית כי לא הגיע למינימום: הודעה למנהלות, והודעה נפרדת למי שהיו רשומים
      const { data: s } = await admin.from("class_sessions").select("title, starts_at, status").eq("id", body.session_id).maybeSingle();
      if (!s || s.status !== "cancelled") return reply(200, { sent: 0, skipped: "not_cancelled" });
      const when = whenText(s.starts_at);
      if (body.event === "class_auto_cancelled") {
        const booked = Number(body.booked) || 0;
        payload = {
          title: "שיעור בוטל אוטומטית",
          body: `${s.title}, ${when}. ${booked === 0 ? "לא היו נרשמים." : booked === 1 ? "היה נרשם אחד, והכניסה הוחזרה לכרטיסייה." : `היו ${booked} נרשמים, והכניסות הוחזרו לכרטיסיות.`}`,
          url: "/?tab=classes",
          tag: `cancel-${body.session_id}`,
        };
        const { data: admins } = await admin.from("profiles").select("id").eq("role", "admin").eq("status", "active");
        targetUsers = (admins ?? []).map((a) => a.id);
      } else {
        const since = new Date(Date.now() - 15 * 60_000).toISOString();
        const { data: bs } = await admin.from("bookings").select("user_id")
          .eq("session_id", body.session_id).eq("status", "cancelled").gte("updated_at", since);
        payload = {
          title: "השיעור בוטל",
          body: `${s.title}, ${when}. לא נרשמו מספיק משתתפים. אם נוצלה כניסה, היא הוחזרה לכרטיסייה.`,
          url: "/?tab=mine",
          tag: `cancel-${body.session_id}`,
        };
        targetUsers = [...new Set((bs ?? []).map((x) => x.user_id))];
      }
    } else if ((body.event === "class_cancelled_admin" || body.event === "class_moved") && typeof body.session_id === "string") {
      const ids = Array.isArray(body.user_ids) ? (body.user_ids as unknown[]).filter((x): x is string => typeof x === "string") : [];
      const { data: s } = await admin.from("class_sessions").select("title, starts_at, status, cancel_reason").eq("id", body.session_id).maybeSingle();
      if (!s) return reply(200, { sent: 0, skipped: "no_session" });
      if (body.event === "class_cancelled_admin") {
        if (s.status !== "cancelled") return reply(200, { sent: 0, skipped: "not_cancelled" });
        const reason = (s.cancel_reason ?? "").trim();
        payload = {
          title: "השיעור בוטל",
          body: `${s.title}, ${whenText(s.starts_at)}.${reason ? ` ${reason}.` : ""} אם נוצלה כניסה, היא הוחזרה לכרטיסייה.`,
          url: "/?tab=mine",
          tag: `cancel-${body.session_id}`,
        };
      } else {
        if (s.status !== "scheduled") return reply(200, { sent: 0, skipped: "not_scheduled" });
        const old = typeof body.old_starts_at === "string" ? body.old_starts_at : null;
        payload = {
          title: "שינוי מועד לשיעור",
          body: `${s.title} הועבר ל${whenText(s.starts_at)}${old ? ` (במקום ${whenText(old)})` : ""}. ההרשמה שלך נשמרת. אם המועד החדש אינו מתאים, ניתן לבטל באפליקציה.`,
          url: "/?tab=mine",
          tag: `moved-${body.session_id}`,
        };
      }
      // רק מי שבאמת קשורה לשיעור
      const { data: bs } = await admin.from("bookings").select("user_id").eq("session_id", body.session_id).in("user_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
      targetUsers = [...new Set((bs ?? []).map((x) => x.user_id))];
    } else if ((body.event === "workshop_cancelled" || body.event === "workshop_refunded") && typeof body.booking_id === "string") {
      // ביטול השתתפות בסדנה: ליאור מקבלת התראה, ואחרי שההחזר בוצע התלמיד מקבל הודעה
      const { data: b } = await admin
        .from("bookings")
        .select("user_id, status, cancel_refund, refund_done_at, session:class_sessions!inner(title, starts_at), profile:profiles!inner(full_name)")
        .eq("id", body.booking_id)
        .maybeSingle();
      const s = b?.session as unknown as { title: string; starts_at: string } | undefined;
      if (!b || !s || b.status !== "cancelled") return reply(200, { sent: 0, skipped: "not_cancelled" });
      if (body.event === "workshop_cancelled") {
        const who = (b.profile as unknown as { full_name: string } | null)?.full_name || "משתתף";
        payload = {
          title: "ביטול השתתפות בסדנה",
          body: `${who}: ${s.title}, ${whenText(s.starts_at)}. ${b.cancel_refund
            ? "הביטול נעשה עד 7 ימים לפני הסדנה ומגיע החזר. הפרטים בחדר הבקרה."
            : "הביטול נעשה בתוך 7 הימים שלפני הסדנה, ללא החזר."}`,
          url: "/?tab=room",
          tag: `wcancel-${body.booking_id}`,
        };
        const { data: admins } = await admin.from("profiles").select("id").eq("role", "admin").eq("status", "active");
        targetUsers = (admins ?? []).map((a) => a.id);
      } else {
        if (!b.refund_done_at) return reply(200, { sent: 0, skipped: "not_refunded" });
        payload = {
          title: "ההחזר בוצע",
          body: `ההחזר על ביטול ההשתתפות ב${s.title} בוצע.`,
          url: "/?tab=mine",
          tag: `wrefund-${body.booking_id}`,
        };
        targetUsers = [b.user_id];
      }
    } else if (body.event === "workshop_published" && typeof body.workshop_id === "string") {
      // סדנה חדשה: הודעה לכל התלמידים הפעילים (ליאור בחרה לשלוח, פעם אחת לכל סדנה)
      const { data: w } = await admin.from("workshops").select("title").eq("id", body.workshop_id).maybeSingle();
      const { data: days } = await admin.from("class_sessions").select("starts_at")
        .eq("workshop_id", body.workshop_id).eq("status", "scheduled").order("starts_at");
      if (!w || !days?.length || new Date(days[0].starts_at) <= new Date()) return reply(200, { sent: 0, skipped: "not_open" });
      const dayFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
      const when = days.map((d) => `${dayFmt.format(new Date(d.starts_at))} ב-${timeText(d.starts_at)}`).join(" ו");
      payload = {
        title: `סדנה חדשה: ${w.title}`,
        body: `${when}. מספר המקומות מוגבל. פרטים והרשמה בלוח השיעורים.`,
        url: "/?tab=schedule",
        tag: `workshop-${body.workshop_id}`,
      };
      const { data: members } = await admin.from("profiles").select("id").eq("role", "trainee").eq("status", "active");
      targetUsers = (members ?? []).map((m) => m.id);
    } else {
      return reply(400, { error: "unknown_event" });
    }
  } else {
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) return reply(401, { error: "not_signed_in" });
    const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    });
    const { data: who } = await asCaller.auth.getUser();
    if (!who?.user) return reply(401, { error: "not_signed_in" });
    if (body.event !== "test") return reply(400, { error: "unknown_event" });
    payload = {
      title: "ההתראות פועלות",
      body: "מעתה יגיעו לכאן הודעות מהסטודיו.",
      url: "/",
      tag: "test",
    };
    targetUsers = [who.user.id];
  }

  if (targetUsers.length === 0) return reply(200, { sent: 0 });
  const { data: subs } = await admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .in("user_id", targetUsers);
  if (!subs?.length) return reply(200, { sent: 0, devices: 0 });

  const results = await Promise.allSettled((subs as Sub[]).map((s) => sendPush(s, payload, vapid)));
  const gone: string[] = [];
  const ok: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value.gone) gone.push(subs[i].id);
    else if (r.status === "fulfilled" && r.value.status < 300) ok.push(subs[i].id);
    else console.error("push failed", r.status === "fulfilled" ? r.value.status : String(r.reason));
  });
  if (gone.length) await admin.from("push_subscriptions").delete().in("id", gone);
  if (ok.length) await admin.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).in("id", ok);

  return reply(200, { sent: ok.length, removed: gone.length, devices: subs.length });
}
