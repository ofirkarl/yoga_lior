// לוגיקה טהורה לחיבור עם מורנינג (חשבונית ירוקה), בלי רשת, כדי שאפשר יהיה לבדוק אותה בנפרד.
//
// מקורות: ה-API של מורנינג (developers.morning.co). חלק מהשדות מתועדים רק בחיבורים
// לא רשמיים, ולכן כל תשובה ממורנינג נבדקת כאן בזהירות, והבדיקה הראשונה היא תשלום של 1 ₪.

export type MorningEnv = "production" | "sandbox";

export const API_BASE: Record<MorningEnv, string> = {
  production: "https://api.greeninvoice.co.il/api/v1",
  sandbox: "https://sandbox.d.greeninvoice.co.il/api/v1",
};
export const AUTH_BASE: Record<MorningEnv, string> = {
  production: "https://api.morning.co",
  sandbox: "https://api.sandbox.morning.dev",
};

export interface FormInput {
  orderId: string;
  title: string;
  amount: number;
  docType: 320 | 400;
  pluginId: string;
  client: { name: string; email: string | null; phone: string | null };
  appOrigin: string;
  notifyUrl: string;
}

/** גוף הבקשה לדף תשלום. המחיר כולל מע"מ; לעוסק פטור (קבלה בלבד) אין מע"מ. */
export function buildFormBody(i: FormInput): Record<string, unknown> {
  const vatType = i.docType === 400 ? 2 : 1;
  const name = i.client.name.trim() || "מתאמן";
  return {
    description: i.title,
    type: i.docType,
    lang: "he",
    currency: "ILS",
    vatType,
    amount: i.amount,
    maxPayments: 1,
    pluginId: i.pluginId,
    client: {
      name,
      emails: i.client.email ? [i.client.email] : [],
      ...(i.client.phone ? { phone: i.client.phone } : {}),
      add: true,
    },
    income: [{ description: i.title, quantity: 1, price: i.amount, currency: "ILS", vatType }],
    successUrl: `${i.appOrigin}/?tab=card&paid=${i.orderId}`,
    failureUrl: `${i.appOrigin}/?tab=card&payfail=${i.orderId}`,
    notifyUrl: i.notifyUrl,
    custom: i.orderId,
  };
}

/** כתובת התשלום מתוך התשובה, או קוד השגיאה של מורנינג */
export function readFormResponse(data: unknown): { url: string } | { error: string } {
  const d = (data ?? {}) as Record<string, unknown>;
  const url = typeof d.url === "string" ? d.url : "";
  const failed = d.success === false || (d.errorCode !== undefined && d.errorCode !== null && Number(d.errorCode) !== 0);
  if (!failed && /^https:\/\//.test(url)) return { url };
  const msg = d.errorMessage ?? d.errorDescription ?? d.message ?? "no_url";
  return { error: `${d.errorCode ?? "?"}: ${String(msg)}` };
}

/** מזהה הסליקה מתוך /documents/info */
export function readPluginId(data: unknown): string | null {
  const plugins = (data as { paymentPlugins?: { id?: unknown }[] } | null)?.paymentPlugins;
  const id = Array.isArray(plugins) ? plugins.find((p) => typeof p?.id === "string")?.id : undefined;
  return typeof id === "string" ? id : null;
}

/** טוקן הגישה: בפורמט החדש (accessToken) או הישן (token) */
export function readToken(data: unknown): string | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const t = d.accessToken ?? d.access_token ?? d.token;
  return typeof t === "string" && t.length > 0 ? t : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ההודעה שמורנינג שולחת אחרי תשלום (form-urlencoded או JSON) */
export function parseWebhook(raw: Record<string, unknown>): { documentId: string; orderId: string; transactionId: string | null } | null {
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = raw[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return null;
  };
  const documentId = pick("id", "documentId");
  const orderId = pick("external_data", "externalData", "custom");
  if (!documentId || !orderId || !UUID.test(orderId)) return null;
  return { documentId, orderId, transactionId: pick("transaction_id", "transactionId") };
}

/** הסכום והסוג של המסמך שמורנינג הפיקה, כפי שחוזרים מ-GET /documents/{id} */
export function readDocument(data: unknown): { amount: number; type: number } | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const amount = Number(d.amount ?? d.total);
  const type = Number(d.type ?? d.documentType);
  if (!Number.isFinite(amount) || !Number.isFinite(type)) return null;
  return { amount, type };
}

/** קישור ל-PDF של המסמך מתוך /documents/{id}/download/links (עדיפות לעברית) */
export function readDownloadLink(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  for (const k of ["he", "origin", "en"]) {
    const v = d[k];
    if (typeof v === "string" && /^https:\/\//.test(v)) return v;
  }
  for (const v of Object.values(d)) if (typeof v === "string" && /^https:\/\//.test(v)) return v;
  return null;
}

export function validEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}
