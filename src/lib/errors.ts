// הודעות שגיאה בעברית. לא מאשימות את המשתמשת, ותמיד אומרות מה אפשר לעשות.
const MESSAGES: Record<string, string> = {
  not_allowed: "אין הרשאה לפעולה הזו. אם זה נראה לך לא נכון, כדאי לפנות לליאור.",
  health_declaration_required: "לפני ההרשמה הראשונה צריך למלא הצהרת בריאות.",
  cannot_delete_self: "אי אפשר למחוק את החשבון שלך.",
  cannot_delete_admin: "אי אפשר למחוק חשבון של מנהלת.",
  member_not_found: "המתאמן לא נמצא. אולי הוא כבר נמחק.",
  delete_failed: "המחיקה לא הושלמה. כדאי לנסות שוב בעוד רגע.",
  health_not_found: "עוד אין הצהרת בריאות לעריכה. אפשר לבקש מהמתאמן למלא אותה.",
  online_payments_off: "התשלום באפליקציה עוד לא הופעל. אפשר להזמין ולתאם תשלום מול ליאור.",
  payments_not_configured: "התשלום המקוון עוד לא מחובר. חסרים מפתחות מורנינג בשרת.",
  payments_auth_failed: "מורנינג לא אישרה את מפתחות ה-API. כדאי לבדוק את המזהה והמפתח הסודי.",
  no_payment_plugin: "במורנינג לא נמצאה סליקה מחוברת. צריך לחבר את Grow בחשבון מורנינג.",
  payment_page_failed: "לא הצלחנו לפתוח את דף התשלום. כדאי לנסות שוב בעוד רגע.",
  receipt_not_ready: "לקבלה הזו אין עדיין מסמך במורנינג. קבלה נוצרת רק בתשלום באפליקציה.",
  email_required: "אין כתובת מייל בחשבון. אפשר להוסיף כתובת ולשלוח שוב.",
  bad_email: "כתובת המייל לא תקינה. כדאי לבדוק ולנסות שוב.",
  receipt_send_failed: "מורנינג לא שלחה את הקבלה. כדאי לנסות שוב בעוד רגע.",
  receipt_link_failed: "לא הצלחנו לפתוח את הקבלה. כדאי לנסות שוב בעוד רגע.",
  product_in_use: "את המוצר הזה כבר קנו, ולכן אי אפשר למחוק אותו. אפשר להסתיר אותו מהמדף.",
  session_in_use: "בשיעור הזה כבר יש הרשמות או כרטיסים שנמכרו, ולכן אי אפשר למחוק אותו. אפשר לבטל אותו.",
  session_is_recurring: "זה מופע של שיעור קבוע. אפשר לבטל אותו, או לשנות את השיעור הקבוע.",
  max_below_booked: "כבר רשומים לשיעור יותר אנשים ממספר המקומות שנבחר.",
  workshop_ticket_required: "לשיעור הזה נכנסים עם כרטיס מיוחד. אפשר לרכוש אותו בלשונית הכרטיסייה.",
  workshop_full: "אין מקום פנוי באחד מימי הסדנה. ניתן לבחור כרטיס ליום אחר, או להירשם לרשימת ההמתנה דרך לוח השיעורים.",
  workshop_cancel_via_lior: "ביטול השתתפות בסדנה נעשה דרך ליאור, בהתאם לתנאי הביטול.",
  order_failed: "לא הצלחנו לפתוח הזמנה. כדאי לנסות שוב.",
  entitlement_not_found: "הכרטיסייה לא נמצאה, או שכבר בוטלה.",
  invalid_input: "אחד הערכים לא תקין. כדאי לבדוק ולנסות שוב.",
  session_unavailable: "השיעור הזה כבר לא פתוח להרשמה.",
  session_started: "השיעור כבר התחיל.",
  too_early: "ההרשמה לשיעור הזה עוד לא נפתחה. אפשר להירשם עד חודש מראש.",
  zoom_unavailable: "בשיעור הזה אין השתתפות בזום.",
  already_booked: "ההרשמה לשיעור הזה כבר קיימת.",
  once_per_user: "שיעור הניסיון כבר נוצל. אפשר לבחור כרטיסייה או שיעור בודד.",
  product_unavailable: "המוצר הזה כבר לא זמין. כדאי לרענן ולבחור מחדש.",
  card_still_active: "יש כבר כרטיסייה פעילה. אפשר לחדש כשנשארת בה כניסה אחת, או כשהיא נגמרת.",
  too_many_pending_orders: "יש כבר כמה הזמנות שממתינות לתשלום. אפשר לבטל אחת מהן או לסיים את התשלום שלה.",
  order_not_pending: "ההזמנה כבר טופלה.",
  offer_expired: "הזמן להירשם למקום הזה עבר, והוא הועבר לבאה בתור.",
  spot_taken: "המקום כבר נתפס. ההרשמה לרשימת ההמתנה נשארת בתוקף.",
  no_entitlement: "אין כרגע כרטיסייה בתוקף שמתאימה לשיעור הזה. אפשר לרכוש אצל ליאור.",
  cannot_cancel: "את ההרשמה הזו כבר אי אפשר לבטל.",
  invalid_login: "שם המשתמש או הסיסמה לא תואמים. אפשר לנסות שוב, או לבקש מליאור לאפס את הסיסמה.",
  weak_password: "הסיסמה צריכה להיות באורך 8 תווים לפחות.",
  same_password: "הסיסמה החדשה צריכה להיות שונה מהזמנית.",
  network: "אין חיבור כרגע. כדאי לבדוק את האינטרנט ולנסות שוב.",
  admin_only: "הפעולה הזו פתוחה רק לליאור.",
  product_once_per_user: "שיעור ניסיון אפשר לקבל פעם אחת בלבד, והוא כבר נוצל.",
  reason_required: "צריך לכתוב בקצרה למה מתקנים, כדי שיישאר תיעוד.",
  username_taken: "שם המשתמש הזה כבר תפוס. אפשר להוסיף אות או ספרה.",
  bad_username: "שם משתמש: 3–30 אותיות באנגלית, ספרות, נקודה או מקף.",
  bad_name: "צריך שם מלא, לפחות 2 אותיות.",
  bad_phone: "מספר הטלפון לא נראה שלם.",
  not_username_account: "למשתמשת הזו אין סיסמה אצלנו. היא נכנסת עם גוגל.",
  function_unavailable: "השרת לא זמין כרגע. כדאי לנסות שוב בעוד רגע.",
  balance_already_claimed: "היתרה הזו כבר שויכה.",
  bad_rows: "לא נמצאו שורות תקינות להעברה.",
  booking_not_found: "ההרשמה הזו כבר לא פעילה.",
};

export const GENERIC_ERROR = "משהו השתבש. אפשר לנסות שוב בעוד רגע.";

/** מחלץ קוד שגיאה מוכר מתוך שגיאה של Supabase או מהדפדפן */
export function errorCode(err: unknown): string | null {
  const text =
    typeof err === "string"
      ? err
      : err && typeof err === "object" && "message" in err
        ? String((err as { message: unknown }).message)
        : "";
  if (/Failed to send a request|FunctionsFetchError|FunctionsRelayError/i.test(text)) return "function_unavailable";
  if (/Failed to fetch|NetworkError|network/i.test(text)) return "network";
  if (/Invalid login credentials/i.test(text)) return "invalid_login";
  if (/should be different/i.test(text)) return "same_password";
  if (/at least \d+ characters|weak/i.test(text)) return "weak_password";
  const code = Object.keys(MESSAGES).find((k) => text.includes(k));
  return code ?? null;
}

export function errorMessage(err: unknown): string {
  const code = errorCode(err);
  return (code && MESSAGES[code]) || GENERIC_ERROR;
}
