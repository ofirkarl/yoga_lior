// הודעות שגיאה בעברית. לא מאשימות את המשתמשת, ותמיד אומרות מה אפשר לעשות.
const MESSAGES: Record<string, string> = {
  not_allowed: "אין הרשאה לפעולה זו. אם נראה שמדובר בטעות, ניתן לפנות לליאור.",
  health_declaration_required: "לפני ההרשמה הראשונה יש למלא הצהרת בריאות.",
  cannot_delete_self: "לא ניתן למחוק את החשבון שלך.",
  cannot_delete_admin: "לא ניתן למחוק חשבון מנהלת.",
  member_not_found: "הלקוח לא נמצא. ייתכן שכבר נמחק.",
  delete_failed: "המחיקה לא הושלמה. מומלץ לנסות שוב בעוד מספר רגעים.",
  health_not_found: "טרם מולאה הצהרת בריאות לעריכה. ניתן לשלוח בקשה למלא אותה.",
  online_payments_off: "התשלום באפליקציה טרם הופעל. ניתן להזמין ולתאם את התשלום מול ליאור.",
  payments_not_configured: "התשלום המקוון טרם חובר. חסרים מפתחות מורנינג בשרת.",
  payments_auth_failed: "מורנינג לא אישרה את מפתחות ה-API. מומלץ לבדוק את המזהה ואת המפתח הסודי.",
  no_payment_plugin: "לא נמצאה סליקה מחוברת במורנינג. יש לחבר את Grow בחשבון מורנינג.",
  payment_page_failed: "לא ניתן היה לפתוח את דף התשלום. מומלץ לנסות שוב בעוד מספר רגעים.",
  receipt_not_ready: "לקבלה זו טרם הופק מסמך במורנינג. קבלה מופקת רק בתשלום באפליקציה.",
  email_required: "לחשבון לא הוזנה כתובת מייל. ניתן להוסיף כתובת ולשלוח שוב.",
  bad_email: "כתובת המייל אינה תקינה. מומלץ לבדוק ולנסות שוב.",
  receipt_send_failed: "מורנינג לא שלחה את הקבלה. מומלץ לנסות שוב בעוד מספר רגעים.",
  receipt_link_failed: "לא ניתן היה לפתוח את הקבלה. מומלץ לנסות שוב בעוד מספר רגעים.",
  product_in_use: "מוצר זה כבר נרכש, ולכן לא ניתן למחוק אותו. ניתן להסתיר אותו מהמדף.",
  session_in_use: "בשיעור זה כבר יש הרשמות או כרטיסים שנמכרו, ולכן לא ניתן למחוק אותו. ניתן לבטל אותו.",
  session_is_recurring: "זהו מופע של שיעור קבוע. ניתן לבטל אותו, או לשנות את השיעור הקבוע.",
  max_below_booked: "מספר הנרשמים לשיעור גבוה ממספר המקומות שנבחר.",
  workshop_ticket_required: "הכניסה לשיעור זה בכרטיס ייעודי. ניתן לרכוש אותו בלשונית \"הכרטיסייה\".",
  workshop_full: "אין מקום פנוי באחד מימי הסדנה. ניתן לבחור כרטיס ליום אחר, או להירשם לרשימת ההמתנה דרך לוח השיעורים.",
  workshop_cancel_via_lior: "ביטול השתתפות בסדנה נעשה מתוך ״השיעורים שלי״.",
  request_not_found: "הבקשה כבר טופלה.",
  order_failed: "לא ניתן היה ליצור הזמנה. מומלץ לנסות שוב.",
  entitlement_not_found: "הכרטיסייה לא נמצאה, או שכבר בוטלה.",
  invalid_input: "אחד הערכים אינו תקין. מומלץ לבדוק ולנסות שוב.",
  session_unavailable: "שיעור זה אינו פתוח עוד להרשמה.",
  session_started: "השיעור כבר התחיל.",
  too_early: "ההרשמה לשיעור זה טרם נפתחה. ניתן להירשם עד חודש מראש.",
  zoom_unavailable: "שיעור זה אינו כולל השתתפות בזום.",
  already_booked: "ההרשמה לשיעור זה כבר קיימת.",
  once_per_user: "שיעור הניסיון כבר נוצל. ניתן לבחור כרטיסייה או שיעור בודד.",
  product_unavailable: "מוצר זה אינו זמין עוד. מומלץ לרענן את הדף ולבחור מחדש.",
  card_still_active: "כבר קיימת כרטיסייה פעילה. ניתן לחדש אותה כשנותרת בה כניסה אחת, או כשהיא מסתיימת.",
  too_many_pending_orders: "קיימות כבר כמה הזמנות הממתינות לתשלום. ניתן לבטל אחת מהן או להשלים את התשלום עבורה.",
  order_not_pending: "ההזמנה כבר טופלה.",
  offer_expired: "הזמן להרשמה למקום זה חלף, והמקום הועבר לבא בתור.",
  spot_taken: "המקום כבר נתפס. ההרשמה לרשימת ההמתנה נשארת בתוקף.",
  no_entitlement: "אין כרגע כרטיסייה בתוקף המתאימה לשיעור זה. ניתן לרכוש כרטיסייה מליאור.",
  cannot_cancel: "לא ניתן עוד לבטל הרשמה זו.",
  invalid_login: "שם המשתמש או הסיסמה אינם תואמים. ניתן לנסות שוב, או לבקש מליאור לאפס את הסיסמה.",
  weak_password: "הסיסמה צריכה לכלול 8 תווים לפחות.",
  same_password: "הסיסמה החדשה צריכה להיות שונה מהסיסמה הזמנית.",
  network: "אין חיבור לאינטרנט כרגע. מומלץ לבדוק את החיבור ולנסות שוב.",
  admin_only: "פעולה זו זמינה לליאור בלבד.",
  product_once_per_user: "ניתן לקבל שיעור ניסיון פעם אחת בלבד, והוא כבר נוצל.",
  reason_required: "יש לציין בקצרה את סיבת התיקון, לצורך תיעוד.",
  username_taken: "שם משתמש זה כבר תפוס. ניתן להוסיף אות או ספרה.",
  bad_username: "שם משתמש: 3–30 אותיות לועזיות, ספרות, נקודה או מקף.",
  bad_name: "יש להזין שם מלא, בן 2 אותיות לפחות.",
  bad_phone: "מספר הטלפון אינו שלם.",
  not_username_account: "למשתמש זה אין סיסמה במערכת. הכניסה מתבצעת עם Google.",
  function_unavailable: "השרת אינו זמין כרגע. מומלץ לנסות שוב בעוד מספר רגעים.",
  balance_already_claimed: "יתרה זו כבר שויכה.",
  bad_rows: "לא נמצאו שורות תקינות להעברה.",
  booking_not_found: "הרשמה זו אינה פעילה עוד.",
  duplicate_payment_recent: "תשלום זה כבר נרשם לפני רגע. אם מדובר בתשלום נוסף, ניתן לרשום אותו שוב בעוד דקה.",
  profiles_phone_fmt: "מספר הטלפון אינו תקין. ניתן להזין ספרות, רווחים ומקף, למשל 050-1234567.",
  profiles_name_len: "השם ארוך מדי. ניתן להזין עד 80 תווים.",
};

export const GENERIC_ERROR = "אירעה שגיאה. ניתן לנסות שוב בעוד מספר רגעים.";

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
