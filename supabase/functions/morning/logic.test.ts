import { describe, expect, test } from "bun:test";
import { buildFormBody, parseWebhook, readDocument, readDownloadLink, readFormResponse, readPluginId, readToken, validEmail } from "./logic.ts";

const ORDER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const base = {
  orderId: ORDER, title: "כרטיסייה 10 כניסות", amount: 650, docType: 320 as const, pluginId: "plug-1",
  client: { name: "דנה כהן", email: "dana@example.com", phone: "0501234567" },
  appOrigin: "https://yoga-lior.vercel.app", notifyUrl: "https://x.supabase.co/functions/v1/morning?token=abc",
};

describe("buildFormBody", () => {
  test("עוסק מורשה: חשבונית מס/קבלה, מחיר כולל מע\"מ, ומזהה ההזמנה חוזר בהודעה", () => {
    const b = buildFormBody(base);
    expect(b.type).toBe(320);
    expect(b.vatType).toBe(1);
    expect(b.amount).toBe(650);
    expect(b.custom).toBe(ORDER);
    expect(b.income).toEqual([{ description: "כרטיסייה 10 כניסות", quantity: 1, price: 650, currency: "ILS", vatType: 1 }]);
    expect(b.successUrl).toBe(`https://yoga-lior.vercel.app/?tab=card&paid=${ORDER}`);
    expect((b.client as { emails: string[] }).emails).toEqual(["dana@example.com"]);
  });
  test("עוסק פטור: קבלה בלי מע\"מ", () => {
    const b = buildFormBody({ ...base, docType: 400 });
    expect(b.type).toBe(400);
    expect(b.vatType).toBe(2);
  });
  test("בלי אימייל ובלי שם", () => {
    const b = buildFormBody({ ...base, client: { name: " ", email: null, phone: null } });
    expect(b.client).toEqual({ name: "מתאמן", emails: [], add: true });
  });
});

describe("תשובות ממורנינג", () => {
  test("כתובת תשלום", () => {
    expect(readFormResponse({ url: "https://meshulam.co.il/s/abc", errorCode: 0 })).toEqual({ url: "https://meshulam.co.il/s/abc" });
    expect("error" in readFormResponse({ success: false, errorCode: 2403, errorDescription: "bad" })).toBe(true);
    expect("error" in readFormResponse({ url: "http://not-secure" })).toBe(true);
  });
  test("מזהה סליקה וטוקן", () => {
    expect(readPluginId({ paymentPlugins: [{ id: "p-1" }] })).toBe("p-1");
    expect(readPluginId({ paymentPlugins: [] })).toBeNull();
    expect(readToken({ accessToken: "a" })).toBe("a");
    expect(readToken({ token: "b" })).toBe("b");
    expect(readToken({})).toBeNull();
  });
  test("מסמך", () => {
    expect(readDocument({ amount: 650, type: 320 })).toEqual({ amount: 650, type: 320 });
    expect(readDocument({})).toBeNull();
  });
});

describe("parseWebhook", () => {
  test("גוף form-urlencoded של מורנינג", () => {
    const raw = Object.fromEntries(new URLSearchParams(`id=doc-uuid&external_data=${ORDER}&transaction_id=777&type=320`));
    expect(parseWebhook(raw)).toEqual({ documentId: "doc-uuid", orderId: ORDER, transactionId: "777" });
  });
  test("בלי מזהה הזמנה תקין: מתעלמים", () => {
    expect(parseWebhook({ id: "doc", external_data: "not-a-uuid" })).toBeNull();
    expect(parseWebhook({ external_data: ORDER })).toBeNull();
  });
});

describe("קבלות", () => {
  test("קישור להורדה, עדיפות לעברית", () => {
    expect(readDownloadLink({ en: "https://x/en.pdf", he: "https://x/he.pdf" })).toBe("https://x/he.pdf");
    expect(readDownloadLink({ origin: "https://x/o.pdf" })).toBe("https://x/o.pdf");
    expect(readDownloadLink({ he: "http://insecure" })).toBeNull();
    expect(readDownloadLink(null)).toBeNull();
  });
  test("בדיקת אימייל", () => {
    expect(validEmail(" Dana@Example.com ")).toBe("dana@example.com");
    expect(validEmail("not-an-email")).toBeNull();
    expect(validEmail(undefined)).toBeNull();
  });
});
