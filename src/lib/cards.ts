// כרטיסייה אחת בכל פעם (migration 0023): אותו כלל כמו בשרת, כדי להציג אותו מראש.
import { dayKey } from "./format";
import type { AttendMode, Entitlement } from "./types";

const today = () => dayKey(new Date().toISOString());

/** כרטיסיות רגילות (לא כרטיס לסדנה) בתוקף, במסלול הזה */
export function usableCards(ents: Entitlement[], mode: AttendMode): Entitlement[] {
  return ents.filter((e) => e.status === "active" && !e.session_id && e.mode === mode && e.valid_until >= today()
    && (e.entries_left === null || e.entries_left > 0));
}

/** כרטיסייה "רצה": נשארו בה יותר מכניסה אחת. כל עוד יש כזו, אי אפשר לקנות כרטיסייה נוספת באותו מסלול. */
export function runningCard(ents: Entitlement[], mode: AttendMode): Entitlement | null {
  return usableCards(ents, mode).filter((e) => e.entries_left === null || e.entries_left > 1)
    .sort((a, b) => b.valid_until.localeCompare(a.valid_until))[0] ?? null;
}

/** ההרשמה הזו תשתמש בכניסה האחרונה: יש בדיוק כניסה אחת בכל הכרטיסיות של המסלול */
export function lastEntryCard(ents: Entitlement[], mode: AttendMode): Entitlement | null {
  const cards = usableCards(ents, mode);
  if (cards.some((e) => e.entries_left === null)) return null;
  const total = cards.reduce((n, e) => n + (e.entries_left ?? 0), 0);
  return total === 1 ? cards[0] : null;
}
