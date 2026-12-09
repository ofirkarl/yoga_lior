// הצהרת הבריאות: השאלות, ערכי ההתחלה והבדיקה. משותף לטופס של המתאמנים ולעריכה של ליאור.
import type { HealthAnswers, HealthKey, Profile, YesNo } from "./types";

/** שאלות כן/לא. אחרי "כן" נשאלים אם תרצו לפרט (לא חובה). */
export const HEALTH_QUESTIONS: { key: HealthKey; label: string; short: string }[] = [
  { key: "back_joint_pain", label: "האם יש כאבי גב או מפרקים?", short: "כאבי גב ומפרקים" },
  { key: "health_issue", label: "האם יש בעיה בריאותית כלשהי?", short: "בעיה בריאותית" },
  { key: "regular_medication", label: "האם יש תרופות שנלקחות באופן קבוע?", short: "תרופות קבועות" },
  { key: "surgery", label: "האם עברת הליך כירורגי?", short: "הליך כירורגי" },
  { key: "menstrual_irregularity", label: "האם יש אי־סדירות במחזור הווסת?", short: "אי־סדירות במחזור" },
  { key: "gynecological_issue", label: "האם יש בעיה גינקולוגית?", short: "בעיה גינקולוגית" },
  { key: "anything_else", label: "האם יש עוד משהו שחשוב שליאור תדע?", short: "משהו נוסף" },
];

export const HEALTH_VERSION = "v2";

function splitName(full: string): [string, string] {
  const parts = full.trim().split(/\s+/);
  return [parts[0] ?? "", parts.slice(1).join(" ")];
}

/** טופס ריק: אף תשובה לא מסומנת מראש */
export function emptyAnswers(profile: Pick<Profile, "full_name" | "phone" | "email">): HealthAnswers {
  const [first, last] = splitName(profile.full_name);
  const a: HealthAnswers = {
    first_name: first,
    last_name: last,
    birth_date: "",
    phone: profile.phone ?? "",
    email: profile.email ?? "",
    practiced_before: "",
    practice_details: "",
    declaration_accepted: false,
  } as HealthAnswers;
  for (const q of HEALTH_QUESTIONS) {
    a[q.key] = "";
    a[`${q.key}_details`] = "";
  }
  return a;
}

const isYesNo = (v: unknown): v is YesNo => v === "yes" || v === "no";

/**
 * ממלא את הטופס מהצהרה קודמת. בהצהרה מהגרסה הישנה התשובות היו טקסט חופשי,
 * אז את שאלות הבריאות משאירים ריקות כדי שיענו מחדש בכן/לא.
 */
export function fromStored(stored: Partial<HealthAnswers> | null | undefined, profile: Pick<Profile, "full_name" | "phone" | "email">): HealthAnswers {
  const a = emptyAnswers(profile);
  if (!stored) return a;
  for (const k of ["first_name", "last_name", "birth_date", "phone", "email", "practice_details"] as const) {
    if (typeof stored[k] === "string" && stored[k]) a[k] = stored[k] as string;
  }
  if (isYesNo(stored.practiced_before)) a.practiced_before = stored.practiced_before;
  for (const q of HEALTH_QUESTIONS) {
    const v = stored[q.key];
    if (isYesNo(v)) {
      a[q.key] = v;
      const d = stored[`${q.key}_details`];
      if (typeof d === "string") a[`${q.key}_details`] = d;
    }
  }
  return a;
}

export type HealthErrors = Partial<Record<string, string>>;

/** כל השדות חובה, חוץ מהאימייל (למי שנכנס עם שם משתמש אין תמיד אימייל) ומהפירוט אחרי "כן". */
export function validateHealth(a: HealthAnswers, opts: { requireDeclaration: boolean }): HealthErrors {
  const e: HealthErrors = {};
  if (!a.first_name.trim()) e.first_name = "נא למלא שם פרטי";
  if (!a.last_name.trim()) e.last_name = "נא למלא שם משפחה";
  if (!a.birth_date) e.birth_date = "נא למלא תאריך לידה";
  if (!/^\+?[0-9\s-]{9,15}$/.test(a.phone)) e.phone = "נא למלא מספר טלפון, למשל 050-1234567";
  if (a.email && !/^\S+@\S+\.\S+$/.test(a.email)) e.email = "כתובת האימייל אינה שלמה";
  if (!isYesNo(a.practiced_before)) e.practiced_before = "נא לבחור כן או לא";
  if (a.practiced_before === "yes" && !a.practice_details.trim()) e.practice_details = "נא לפרט איזה סוג יוגה, ולמשך כמה זמן";
  for (const q of HEALTH_QUESTIONS) if (!isYesNo(a[q.key])) e[q.key] = "נא לבחור כן או לא";
  if (opts.requireDeclaration && !a.declaration_accepted) e.declaration_accepted = "יש לאשר את ההצהרה כדי להמשיך";
  return e;
}

/** לתצוגה אצל ליאור: עובד גם על הצהרות ישנות שבהן התשובה הייתה טקסט חופשי */
export function answerText(a: Partial<HealthAnswers>, key: HealthKey | "practiced_before"): { value: string; details: string; flagged: boolean } | null {
  const v = a[key];
  const details = String((key === "practiced_before" ? a.practice_details : a[`${key}_details` as keyof HealthAnswers]) ?? "").trim();
  if (v === "yes") return { value: "כן", details, flagged: key !== "practiced_before" };
  if (v === "no") return { value: "לא", details: "", flagged: false };
  if (typeof v === "string" && v.trim()) return { value: v.trim(), details: "", flagged: false };
  return null;
}
