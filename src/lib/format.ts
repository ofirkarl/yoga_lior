// תאריכים ושעות תמיד לפי שעון ישראל, גם אם הטלפון מכוון אחרת
const TZ = "Asia/Jerusalem";

const dayFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const shortDayFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, weekday: "long" });
const timeFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const dateFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, day: "numeric", month: "numeric", year: "numeric" });
const keyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export const formatDay = (iso: string) => dayFmt.format(new Date(iso));
export const formatTime = (iso: string) => timeFmt.format(new Date(iso));
const ddmmFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, day: "numeric", month: "numeric" });
/** "שישי" (בלי "יום") */
export const formatWeekday = (iso: string) => shortDayFmt.format(new Date(iso)).replace(/^יום\s+/, "");
/** "18.12" */
export const formatDdMm = (iso: string) => ddmmFmt.format(new Date(iso));
/** "15:00–17:30": שעת התחלה ושעת סיום */
// בבידוד משמאל לימין, כדי שבעברית יוצג "15:00–17:30" ולא הפוך
export const formatTimeRange = (iso: string, durationMin: number) =>
  `\u2066${formatTime(iso)}–${timeFmt.format(new Date(new Date(iso).getTime() + durationMin * 60000))}\u2069`;
/** "שעתיים וחצי", "75 דק׳" */
export function formatDuration(min: number): string {
  if (min % 30 !== 0 || min < 60) return `${min} דק׳`;
  const h = Math.floor(min / 60), half = min % 60 === 30;
  const base = h === 1 ? "שעה" : h === 2 ? "שעתיים" : `${h} שעות`;
  return half ? `${base} וחצי` : base;
}
export const formatDate = (isoOrDate: string) =>
  dateFmt.format(new Date(isoOrDate.length === 10 ? `${isoOrDate}T12:00:00` : isoOrDate));

/** מפתח יום בשעון ישראל, לקיבוץ שיעורים לפי ימים */
export const dayKey = (iso: string) => keyFmt.format(new Date(iso));

/** "יום ראשון ב-20:00": מועד הביטול כמו שאומרים אותו */
export function formatDeadline(iso: string): string {
  const d = new Date(iso);
  const today = dayKey(new Date().toISOString());
  const tomorrow = dayKey(new Date(Date.now() + 86_400_000).toISOString());
  const k = dayKey(iso);
  const day = k === today ? "היום" : k === tomorrow ? "מחר" : shortDayFmt.format(d);
  return `${day} ב-${timeFmt.format(d)}`;
}

export function placesLeftText(left: number): string {
  if (left <= 0) return "השיעור מלא";
  if (left === 1) return "נותר מקום אחד";
  return `נותרו ${left} מקומות`;
}

export function missingText(missing: number): string {
  return missing === 1
    ? "השיעור יתקיים אם תהיה עוד הרשמה אחת"
    : `השיעור יתקיים אם יהיו עוד ${missing} הרשמות`;
}

const money = new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", maximumFractionDigits: 0 });
export const formatMoney = (n: number) => money.format(n);

const monthFmt = new Intl.DateTimeFormat("he-IL", { month: "short" });
export const formatMonth = (yyyyMm: string) => monthFmt.format(new Date(`${yyyyMm}-15T12:00:00Z`));

/** "לפני 5 דקות", "אתמול" — לפיד הפעילות */
export function timeAgo(iso: string): string {
  const diff = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (diff < 1) return "כעת";
  if (diff < 60) return diff === 1 ? "לפני דקה" : `לפני ${diff} דקות`;
  const h = Math.round(diff / 60);
  if (h < 24) return h === 1 ? "לפני שעה" : h === 2 ? "לפני שעתיים" : `לפני ${h} שעות`;
  const d = Math.round(h / 24);
  if (d === 1) return "אתמול";
  if (d < 7) return `לפני ${d} ימים`;
  return formatDate(iso);
}

export const METHOD_LABEL: Record<string, string> = {
  grow: "Grow", cash: "מזומן", paybox: "פייבוקס", bit: "ביט", transfer: "העברה", other: "אחר",
};

/** "א׳ 18:30" — יום ושעה קצרים */
const shortWeekday = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", weekday: "short" });
export const formatShortWhen = (iso: string) => `${shortWeekday.format(new Date(iso))} ${formatTime(iso)}`;

/** "צהריים טובים, דנה" — שורת הפתיחה בראש כל מסך */
export function greetingText(name?: string | null): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(new Date()));
  const g = h < 5 ? "לילה טוב" : h < 12 ? "בוקר טוב" : h < 17 ? "צהריים טובים" : h < 21 ? "ערב טוב" : "לילה טוב";
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first ? `${g}, ${first}` : g;
}

/** קישור לוואטסאפ ממספר ישראלי (050… או ‎+972…) */
export function whatsappUrl(phone: string, text?: string): string {
  const intl = phone.replace(/[^\d+]/g, "").replace(/^\+/, "").replace(/^0/, "972");
  return `https://wa.me/${intl}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/** גיל בשנים שלמות מתאריך לידה (YYYY-MM-DD), או null אם התאריך לא תקין */
export function ageFrom(birth: string | null | undefined, now = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth ?? "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const today = dayKey(now.toISOString()).split("-").map(Number);
  let age = today[0] - y;
  if (today[1] < mo || (today[1] === mo && today[2] < d)) age--;
  return age >= 0 && age < 120 ? age : null;
}
