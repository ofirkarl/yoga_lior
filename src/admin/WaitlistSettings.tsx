import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { Field, useToast, Collapse } from "../components/ui";
import type { ClassRules, OnlinePayments, Announcement } from "../lib/types";

const HOLD = [15, 20, 30, 45, 60, 90, 120];
const OPEN = [0, 15, 30, 45, 60, 90, 120];
const MINS = [1, 2, 3, 4, 5, 6];
const MORNING = ["17:00", "18:00", "19:00", "20:00", "21:00", "22:00"];
const EVENING = [1, 2, 3, 4, 5, 6, 8, 12, 24];
const sameRules = (a: ClassRules, b: ClassRules) =>
  a.auto === b.auto && a.min === b.min && a.morningTime === b.morningTime && a.eveningHours === b.eveningHours;

function minutesText(m: number): string {
  if (m === 0) return "בלי (התור ממשיך עד תחילת השיעור)";
  if (m === 60) return "שעה";
  if (m === 90) return "שעה וחצי";
  if (m === 120) return "שעתיים";
  if (m === 30) return "חצי שעה";
  if (m === 15) return "רבע שעה";
  return `${m} דקות`;
}

/** הגדרות רשימת ההמתנה: כמה זמן מקום שמור, ומתי עוברים להודעה לכולן */
const NOTIFY_KEYS: { key: string; who: "admin" | "member"; label: string; hint?: string }[] = [
  { key: "signup", who: "admin", label: "בקשת הצטרפות חדשה", hint: "מישהו נרשם עם Google ומחכה לאישור שלך בלשונית מתאמנים. עד האישור הוא לא יכול להירשם לשיעורים." },
  { key: "order", who: "admin", label: "הזמנה חדשה שממתינה לתשלום", hint: "מתאמן בחר מוצר בחנות ועוד לא שילם. שימושי בעיקר כשהתשלום באפליקציה כבוי ומתאמים תשלום בוואטסאפ." },
  { key: "paid", who: "admin", label: "תשלום התקבל באפליקציה", hint: "מתאמן שילם בדף של מורנינג והכרטיסייה נפתחה לו לבד. אין צורך לעשות כלום." },
  { key: "auto_cancel", who: "admin", label: "שיעור בוטל אוטומטית", hint: "לפי ההגדרה ב\"קיום שיעור\"." },
  { key: "waitlist", who: "member", label: "התפנה מקום מרשימת ההמתנה", hint: "בלי ההתראה, מתאמנת תראה את המקום רק כשתפתח את האפליקציה." },
  { key: "cancelled", who: "member", label: "שיעור שהיא רשומה אליו בוטל" },
  { key: "moved", who: "member", label: "שינוי מועד לשיעור שהיא רשומה אליו" },
];

export function WaitlistSettings() {
  const [hold, setHold] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [saved, setSaved] = useState<{ hold: number; open: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [savedPhone, setSavedPhone] = useState("");
  const [rules, setRules] = useState<ClassRules | null>(null);
  const [savedRules, setSavedRules] = useState<ClassRules | null>(null);
  const [pay, setPay] = useState<OnlinePayments | null>(null);
  const [savedPay, setSavedPay] = useState<OnlinePayments | null>(null);
  const [testing, setTesting] = useState(false);
  const [notify, setNotify] = useState<Record<string, boolean>>({});
  const [savedNotify, setSavedNotify] = useState<Record<string, boolean>>({});
  const [ann, setAnn] = useState<Announcement>({ text: "", until: "", on: true });
  const [savedAnn, setSavedAnn] = useState<Announcement>({ text: "", until: "", on: true });
  const toast = useToast();

  useEffect(() => {
    api.getClassRules().then((r) => { setRules(r); setSavedRules(r); }).catch((e) => toast(errorMessage(e)));
    api.getNotifyPrefs().then((n) => { setNotify(n); setSavedNotify(n); }).catch(() => {});
    api.getAnnouncement().then((a) => { const v = { text: a.text ?? "", until: a.until ?? "", on: a.on !== false }; setAnn(v); setSavedAnn(v); }).catch(() => {});
    api.getOnlinePayments().then((p) => { setPay(p); setSavedPay(p); }).catch(() => {});
    api.getWaitlistTiming()
      .then((t) => { setHold(t.hold); setOpen(t.open); setSaved(t); })
      .catch((e) => toast(errorMessage(e)));
    api.getContactPhone().then((p) => { setPhone(p ?? ""); setSavedPhone(p ?? ""); }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (hold === null || open === null || !saved) return null;
  const cleanPhone = phone.replace(/[\s-]/g, "");
  const phoneOk = cleanPhone === "" || /^\+?[0-9]{9,15}$/.test(cleanPhone);
  const rulesDirty = !!rules && !!savedRules && !sameRules(rules, savedRules);
  const payDirty = !!pay && !!savedPay && (pay.on !== savedPay.on || pay.docType !== savedPay.docType);
  const annDirty = (ann.text ?? "").trim() !== (savedAnn.text ?? "").trim() || (ann.until ?? "") !== (savedAnn.until ?? "") || (ann.on !== false) !== (savedAnn.on !== false);
  const on = (k: string) => notify[k] !== false;
  const notifyDirty = NOTIFY_KEYS.some(({ key }) => (notify[key] !== false) !== (savedNotify[key] !== false));
  const dirty = notifyDirty || annDirty || hold !== saved.hold || open !== saved.open || cleanPhone !== savedPhone || rulesDirty || payDirty;

  async function save() {
    setBusy(true);
    try {
      await api.setWaitlistTiming(hold!, open!);
      if (notifyDirty) {
        const full = Object.fromEntries(NOTIFY_KEYS.map(({ key }) => [key, notify[key] !== false]));
        await api.setNotifyPrefs(full);
        setSavedNotify(full);
      }
      if (annDirty) {
        await api.setAnnouncement({ text: (ann.text ?? "").trim(), until: ann.until || null, on: ann.on !== false });
        setSavedAnn({ text: (ann.text ?? "").trim(), until: (ann.text ?? "").trim() ? ann.until : "", on: ann.on !== false });
      }
      if (cleanPhone !== savedPhone) {
        await api.setContactPhone(cleanPhone || null);
        setSavedPhone(cleanPhone);
      }
      if (rules && rulesDirty) {
        await api.setClassRules(rules);
        setSavedRules(rules);
      }
      if (pay && payDirty) {
        await api.setOnlinePayments(pay);
        setSavedPay(pay);
      }
      setSaved({ hold: hold!, open: open! });
      toast("ההגדרות נשמרו.");
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="wl-settings">
      <div className="section-title"><h2 id="wl-settings">כללי</h2></div>
      <div className="card settings-panel">
      <Collapse id="set-ann" variant="group" title="הודעה למתאמנים" meta={!savedAnn.text ? "אין" : savedAnn.on === false ? "כבויה" : "מוצגת"}>
        <div className="stack">
          <label className="checkbox-line">
            <input type="checkbox" checked={ann.on !== false} onChange={(e) => setAnn({ ...ann, on: e.target.checked })} />
            <span>
              להציג את ההודעה למתאמנים
              <span className="row-sub" style={{ display: "block" }}>כשהמתג כבוי ההודעה לא מוצגת, והטקסט נשמר לפעם הבאה.</span>
            </span>
          </label>
          <Field label="הודעה שמופיעה בראש לוח השיעורים" hint="למשל חופשה, שינוי שעות או סדנה מיוחדת.">
            {({ id, describedBy }) => (
              <textarea id={id} className="input" rows={3} maxLength={500} value={ann.text ?? ""} aria-describedby={describedBy}
                onChange={(e) => setAnn({ ...ann, text: e.target.value })} />
            )}
          </Field>
          <Field label="להציג עד (לא חובה)" hint="אחרי התאריך הזה ההודעה יורדת לבד.">
            {({ id, describedBy }) => (
              <input id={id} className="input input--ltr" type="date" value={ann.until ?? ""} aria-describedby={describedBy}
                onChange={(e) => setAnn({ ...ann, until: e.target.value })} />
            )}
          </Field>
        </div>
      </Collapse>
      <Collapse id="set-notify" variant="group" title="התראות לטלפון" meta={`${NOTIFY_KEYS.filter(({ key }) => savedNotify[key] !== false).length} מתוך ${NOTIFY_KEYS.length} פעילות`}>
        <div className="stack">
          <p style={{ margin: 0 }}>
            אלה התראות של האפליקציה שקופצות בטלפון (כמו הודעה מוואטסאפ), לא SMS ולא מייל. הן מגיעות רק למי שהוסיף את
            האפליקציה למסך הבית ואישר התראות. אצלך: בחדר הבקרה, בכרטיס "התראות לטלפון". כאן בוחרים אילו סוגים יוצאים.
          </p>
          {(["admin", "member"] as const).map((who) => (
            <fieldset key={who} className="notify-group">
              <legend>{who === "admin" ? "לליאור" : "למתאמנות"}</legend>
              {NOTIFY_KEYS.filter((n) => n.who === who).map((n) => (
                <label key={n.key} className="checkbox-line">
                  <input type="checkbox" checked={on(n.key)} onChange={(e) => setNotify({ ...notify, [n.key]: e.target.checked })} />
                  <span>
                    {n.label}
                    {n.hint && <span className="row-sub" style={{ display: "block" }}>{n.hint}</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </Collapse>
      {pay && (
        <Collapse id="set-pay" variant="group" title="תשלום באפליקציה" meta={pay.on ? "פעיל" : "כבוי"}>
        <div className="stack">
          <p style={{ margin: 0 }}>
            מתאמנים משלמים בדף מאובטח של מורנינג (אשראי, ביט, Apple Pay, Google Pay), מורנינג מפיקה מסמך ושולחת אותו,
            והכרטיסייה נפתחת לבד. כשזה כבוי, הזמנות מתואמות בוואטסאפ ומאושרות ידנית כמו היום.
          </p>
          <Field label="סוג המסמך שיופק">
            {({ id }) => (
              <select id={id} className="select" value={pay.docType} onChange={(e) => setPay({ ...pay, docType: Number(e.target.value) === 400 ? 400 : 320 })}>
                <option value={320}>חשבונית מס/קבלה (עוסק מורשה)</option>
                <option value={400}>קבלה (עוסק פטור)</option>
              </select>
            )}
          </Field>
          <button type="button" className="btn btn--secondary" disabled={testing} onClick={async () => {
            setTesting(true);
            try {
              window.location.href = await api.startTestPayment();
            } catch (e) {
              toast(errorMessage(e));
              setTesting(false);
            }
          }}>
            {testing ? "פותחים את דף התשלום…" : "תשלום בדיקה של 1 ₪"}
          </button>
          <p className="row-sub" style={{ margin: 0 }}>
            הבדיקה מחייבת 1 ₪ אמיתי ומפיקה מסמך אמיתי במורנינג. אחרי הבדיקה אפשר להפיק זיכוי במורנינג.
          </p>
          <label className="checkbox-line">
            <input type="checkbox" checked={pay.on} onChange={(e) => setPay({ ...pay, on: e.target.checked })} />
            <span>להפעיל תשלום באפליקציה למתאמנים</span>
          </label>
        </div>
        </Collapse>
      )}
      {rules && (
        <Collapse id="set-rules" variant="group" title="קיום שיעור" meta={rules.auto ? `מינימום ${rules.min}` : "ביטול אוטומטי כבוי"}>
        <div className="stack">
          <label className="checkbox-line">
            <input type="checkbox" checked={rules.auto} onChange={(e) => setRules({ ...rules, auto: e.target.checked })} />
            <span>
              לבטל שיעור אוטומטית כשאין מספיק נרשמים
              <span className="row-sub" style={{ display: "block" }}>
                הכניסות חוזרות לכרטיסיות, ומי שהיו רשומים מקבלים הודעה. בכל שיעור אפשר לבחור "לא לבטל".
              </span>
            </span>
          </label>
          <Field label="מינימום נרשמים לקיום שיעור">
            {({ id }) => (
              <select id={id} className="select" value={rules.min} onChange={(e) => setRules({ ...rules, min: Number(e.target.value) })}>
                {MINS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            )}
          </Field>
          <Field label="שיעור בוקר: עד מתי צריכים להירשם" hint="בערב שלפני השיעור.">
            {({ id, describedBy }) => (
              <select id={id} className="select" value={rules.morningTime} aria-describedby={describedBy} onChange={(e) => setRules({ ...rules, morningTime: e.target.value })}>
                {(MORNING.includes(rules.morningTime) ? MORNING : [rules.morningTime, ...MORNING]).map((t) => <option key={t} value={t}>עד {t}</option>)}
              </select>
            )}
          </Field>
          <Field label="שיעור ערב: עד מתי צריכים להירשם" hint="זה גם המועד האחרון של מתאמנים לביטול בלי חיוב. השינוי חל על שיעורים שהמועד שלהם עוד לא עבר.">
            {({ id, describedBy }) => (
              <select id={id} className="select" value={rules.eveningHours} aria-describedby={describedBy} onChange={(e) => setRules({ ...rules, eveningHours: Number(e.target.value) })}>
                {(EVENING.includes(rules.eveningHours) ? EVENING : [rules.eveningHours, ...EVENING]).map((h) => (
                  <option key={h} value={h}>{h === 1 ? "שעה לפני השיעור" : h === 2 ? "שעתיים לפני השיעור" : `${h} שעות לפני השיעור`}</option>
                ))}
              </select>
            )}
          </Field>
        </div>
        </Collapse>
      )}
      <Collapse id="set-wait" variant="group" title="רשימת המתנה" meta={minutesText(hold)}>
      <div className="stack">
        <p style={{ margin: 0 }}>כשמתפנה מקום בשיעור מלא, מי שראשון בתור מקבל הודעה, והמקום נשמר לזמן קצוב. אם אין אישור, הוא עובר לבא בתור.</p>
        <Field label="כמה זמן המקום נשמר">
          {({ id }) => (
            <select id={id} className="select" value={hold} onChange={(e) => setHold(Number(e.target.value))}>
              {HOLD.map((m) => <option key={m} value={m}>{minutesText(m)}</option>)}
            </select>
          )}
        </Field>
        <Field label="סמוך לשיעור, הודעה לכל הרשימה" hint="מהנקודה הזו לא שומרים מקום. כל הרשימה מקבלת הודעה, ומי שמאשר ראשון נכנס.">
          {({ id, describedBy }) => (
            <select id={id} className="select" value={open} aria-describedby={describedBy} onChange={(e) => setOpen(Number(e.target.value))}>
              {OPEN.map((m) => <option key={m} value={m}>{m === 0 ? minutesText(0) : `${minutesText(m)} לפני השיעור`}</option>)}
            </select>
          )}
        </Field>
      </div>
      </Collapse>
      <Collapse id="set-contact" variant="group" title="יצירת קשר">
      <div className="stack">
        <Field label="טלפון לוואטסאפ על תשלומים" hint={savedPay?.on
          ? "משמש רק כשהתשלום באפליקציה כבוי: אז מתאמן שמזמין כרטיסייה מקבל כפתור \"תיאום תשלום בוואטסאפ\" למספר הזה. כרגע התשלום באפליקציה פועל, ולכן מתאמנים לא רואים אותו."
          : "מתאמן שמזמין כרטיסייה מקבל כפתור \"תיאום תשלום בוואטסאפ\" שפותח הודעה מוכנה למספר הזה. אפשר להשאיר ריק."} error={phoneOk ? undefined : "מספר טלפון לא תקין"}>
          {({ id, describedBy }) => (
            <input id={id} className="input input--ltr" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} aria-describedby={describedBy} aria-invalid={!phoneOk} />
          )}
        </Field>
      </div>
      </Collapse>
      {dirty && (
        <div className="settings-save">
          <button type="button" className="btn btn--primary btn--block" onClick={save} disabled={busy || !phoneOk}>
            {busy ? "בשמירה…" : "שמירת ההגדרות"}
          </button>
        </div>
      )}
      </div>
    </section>
  );
}
