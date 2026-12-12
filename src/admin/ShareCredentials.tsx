import { useToast } from "../components/ui";

// הכתובת שממנה המנהלת עובדת, כך שאחרי מעבר דומיין נשלחת הכתובת החדשה
const APP_URL = typeof window !== "undefined" ? window.location.origin : "https://yoga-lior.vercel.app";

function message(kind: "new" | "reset", name: string, username: string, password: string): string {
  const first = name.trim().split(/\s+/)[0] || "";
  const opening = kind === "new"
    ? `שלום${first ? ` ${first}` : ""}, נפתח עבורך חשבון באפליקציה של יוגה עם ליאור.`
    : `שלום${first ? ` ${first}` : ""}, הסיסמה לאפליקציה של יוגה עם ליאור אופסה.`;
  return [
    opening,
    `כניסה: ${APP_URL}`,
    `שם משתמש: ${username}`,
    `סיסמה זמנית: ${password}`,
    "בכניסה הראשונה תתבקש בחירת סיסמה חדשה.",
  ].join("\n");
}

const intl = (phone: string) => phone.replace(/[\s-]/g, "").replace(/^\+/, "").replace(/^0/, "972");

/** שליחת פרטי הכניסה למתאמן: וואטסאפ, SMS, שיתוף או העתקה */
export function ShareCredentials({ kind, name, username, password, phone }: {
  kind: "new" | "reset"; name: string; username: string; password: string; phone?: string | null;
}) {
  const toast = useToast();
  const text = message(kind, name, username, password);
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  const wa = phone ? `https://wa.me/${intl(phone)}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
  const sms = `sms:${phone ? phone.replace(/[\s-]/g, "") : ""}?&body=${encodeURIComponent(text)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast("ההודעה הועתקה.");
    } catch {
      toast("ההעתקה לא הצליחה. ניתן להעתיק את הפרטים שלמעלה באופן ידני.");
    }
  }

  return (
    <div className="share-creds">
      <p className="share-creds-label">שליחת הפרטים</p>
      <div className="btn-row" style={{ marginTop: 0 }}>
        <a className="btn btn--primary" href={wa} target="_blank" rel="noopener noreferrer">וואטסאפ</a>
        <a className="btn btn--secondary" href={sms}>SMS</a>
        {canShare
          ? <button type="button" className="btn btn--ghost" onClick={() => navigator.share({ text }).catch(() => {})}>שיתוף</button>
          : <button type="button" className="btn btn--ghost" onClick={copy}>העתקה</button>}
      </div>
      <p className="quiet" style={{ margin: ".5rem 0 0" }}>
        {phone ? `ההודעה תיפתח מוכנה לשליחה ל־${phone}.` : "לא הוזן מספר טלפון, ולכן יש לבחור את איש הקשר בוואטסאפ."}
      </p>
    </div>
  );
}
