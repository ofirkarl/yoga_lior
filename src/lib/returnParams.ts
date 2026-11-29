// פרמטרים שהאפליקציה מקבלת כשחוזרים מדף התשלום (?paid=<הזמנה> או ?payfail=<הזמנה>).
// נקראים פעם אחת כשהקוד נטען, לפני שהלשוניות מנקות את הכתובת.
const params = new URLSearchParams(window.location.search);
const taken = new Set<string>();

/** מחזיר את הערך פעם אחת בלבד, כדי שרענון של המסך לא יציג שוב את אותה הודעה */
export function takeReturnParam(name: "paid" | "payfail"): string | null {
  if (taken.has(name)) return null;
  taken.add(name);
  const v = params.get(name);
  return v && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
}
