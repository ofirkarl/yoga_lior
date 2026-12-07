// כפתור "חזרה" של הטלפון בתוך האפליקציה.
//
// כל דבר שנפתח מעל המסך (חלון, דף פירוט) נרשם כ"שכבה" ודוחף רשומה להיסטוריה.
// לחיצה על "חזרה" סוגרת את השכבה העליונה בלבד, במקום לצאת מהאפליקציה.
// כשהשכבה נסגרת מתוך האפליקציה (איקס, חזרה, שמירה), הרשומה שלה יוצאת מההיסטוריה.
// גם מעבר בין לשוניות נרשם, כך ש"חזרה" מחזיר ללשונית הקודמת.

import { useCallback, useEffect, useRef, useState } from "react";

const stack: string[] = [];
let seq = 0;

type NavState = { tab?: string; layer?: string } | null;
const current = () => (history.state ?? null) as NavState;

// "חזרה" שהאפליקציה עצמה הפעילה (שכבה שנסגרה) ועוד לא הסתיימה. שכבה שנפתחת באותו רגע
// (למשל חלון חידוש מיד אחרי סגירת חלון ההרשמה) מחכה לה, אחרת ה"חזרה" הייתה סוגרת גם אותה.
let backsInFlight = 0;
const waiting: (() => void)[] = [];
window.addEventListener("popstate", () => {
  if (backsInFlight === 0) return;
  backsInFlight--;
  if (backsInFlight === 0) waiting.splice(0).forEach((f) => f());
});
function goBack() {
  backsInFlight++;
  history.back();
}

/** שכבה פתוחה כל עוד open אמת. "חזרה" קורא ל-close. */
export function useBackLayer(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!open) return;
    const id = `l${++seq}`;
    let started = false;
    let popped = false;

    const onPop = () => {
      // רק השכבה העליונה מגיבה, ורק אם הרשומה שלה כבר לא הנוכחית
      if (stack[stack.length - 1] !== id || current()?.layer === id) return;
      popped = true;
      stack.pop();
      closeRef.current();
    };
    const start = () => {
      started = true;
      stack.push(id);
      history.pushState({ ...(current() ?? {}), layer: id }, "");
      window.addEventListener("popstate", onPop);
    };
    if (backsInFlight > 0) waiting.push(start);
    else start();

    return () => {
      if (!started) {
        const w = waiting.indexOf(start);
        if (w >= 0) waiting.splice(w, 1);
        return;
      }
      window.removeEventListener("popstate", onPop);
      if (popped) return;
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
      if (current()?.layer === id) goBack();
    };
  }, [open]);
}

/** לשונית נוכחית שמסונכרנת עם ההיסטוריה */
export function pushTab(tab: string) {
  if (current()?.tab === tab && !current()?.layer) return;
  history.pushState({ tab }, "");
}

export function initTab(tab: string) {
  history.replaceState({ tab }, "");
}

/** הלשונית שההיסטוריה מצביעה עליה אחרי "חזרה" */
export function onTabPop(handler: (tab: string | null) => void): () => void {
  const fn = () => handler(current()?.tab ?? null);
  window.addEventListener("popstate", fn);
  return () => window.removeEventListener("popstate", fn);
}

/** לשונית שמסונכרנת עם "חזרה" של הטלפון */
export function useNavTab<T extends string>(initial: () => T, valid: (t: string) => boolean, home: T): [T, (t: T) => void] {
  const [tab, set] = useState<T>(initial);
  // רושמים את הלשונית ההתחלתית בהיסטוריה פעם אחת, אחרי שהיא נקבעה
  const first = useRef(tab);
  useEffect(() => { initTab(first.current); }, []);
  useEffect(() => onTabPop((t) => set(t && valid(t) ? (t as T) : home)), [valid, home]);
  const go = useCallback((t: T) => {
    set(t);
    pushTab(t);
  }, []);
  return [tab, go];
}
