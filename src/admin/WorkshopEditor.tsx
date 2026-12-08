import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { dayKey, formatDay, formatMoney, formatTime } from "../lib/format";
import type { Workshop, WorkshopInput } from "../lib/types";
import { WORKSHOP_TERMS } from "../lib/workshop";
import { Field, Loading, NumberSelect, range, Sheet, STUDIO_MAX, useAsk, useToast } from "../components/ui";

const DURATIONS = [60, 90, 120, 150, 180, 240, 300, 360, 420, 480];

function durationLabel(m: number): string {
  if (m === 60) return "שעה";
  if (m === 120) return "שעתיים";
  if (m % 60 === 0) return `${m / 60} שעות`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} שעות`;
}

interface Day { id: string | null; date: string; time: string; duration: number; booked: number; past: boolean }
interface Draft {
  title: string;
  description: string;
  capacity: number;
  priceDay: string;
  priceBoth: string;
  days: Day[];
}

function inDays(n: number): string {
  return dayKey(new Date(Date.now() + n * 86_400_000).toISOString());
}

function blank(): Draft {
  return {
    title: "", description: "", capacity: STUDIO_MAX, priceDay: "", priceBoth: "",
    days: [{ id: null, date: inDays(14), time: "10:00", duration: 180, booked: 0, past: false }],
  };
}

function fromWorkshop(w: Workshop): Draft {
  return {
    title: w.title, description: w.description ?? "", capacity: w.capacity,
    priceDay: w.price_day === null ? "" : String(w.price_day), priceBoth: w.price_both === null ? "" : String(w.price_both),
    days: w.days.map((d) => ({
      id: d.id, date: dayKey(d.starts_at), time: formatTime(d.starts_at), duration: d.duration_min,
      booked: d.booked, past: new Date(d.starts_at).getTime() <= Date.now(),
    })),
  };
}

const dayLabel = (date: string) => formatDay(`${date}T12:00:00`);

/** עורך סדנה: יום אחד או יומיים, מקומות לכל יום, מחיר ליום ומחיר לשני הימים */
export function WorkshopEditor({ sessionId, open, onClose, onSaved }: {
  /** יום של סדנה קיימת, או null לסדנה חדשה */
  sessionId: string | null; open: boolean; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const ask = useAsk();
  const [w, setW] = useState<Workshop | null>(null);
  const [d, setD] = useState<Draft>(blank);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  // הודעה לכל התלמידים על הסדנה: ליאור בוחרת, ונשלחת פעם אחת בלבד
  const [announce, setAnnounce] = useState(true);

  useEffect(() => {
    if (!open) return;
    setW(null);
    setAnnounce(true);
    if (!sessionId) { setD(blank()); return; }
    setLoading(true);
    api.getWorkshop(sessionId)
      .then((x) => { setW(x); if (x) setD(fromWorkshop(x)); })
      .catch((e) => toast(errorMessage(e)))
      .finally(() => setLoading(false));
  }, [open, sessionId, toast]);

  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const setDay = (i: number, p: Partial<Day>) => setD((x) => ({ ...x, days: x.days.map((y, j) => (j === i ? { ...y, ...p } : y)) }));
  const two = d.days.length === 2;
  const maxBooked = Math.max(0, ...d.days.map((x) => x.booked));
  const priceDay = Number(d.priceDay);
  const priceBoth = Number(d.priceBoth);
  const priceDayOk = d.priceDay.trim() !== "" && priceDay >= 0;
  const priceBothOk = !two || (d.priceBoth.trim() !== "" && priceBoth >= 0);
  const daysOk = d.days.every((x) => x.past || (!!x.date && /^\d{2}:\d{2}$/.test(x.time)))
    && (!two || d.days[0].date !== d.days[1].date);
  const valid = d.title.trim().length >= 2 && priceDayOk && priceBothOk && daysOk && d.capacity >= maxBooked;
  const secondRemovable = two && d.days[1].booked === 0 && !d.days[1].past;

  function setDayCount(n: 1 | 2) {
    if (n === 1) { setD((x) => ({ ...x, days: x.days.slice(0, 1) })); return; }
    const first = d.days[0];
    const next = dayKey(new Date(new Date(`${first.date}T12:00:00`).getTime() + 86_400_000).toISOString());
    setD((x) => ({ ...x, days: [x.days[0], { id: null, date: next, time: first.time, duration: first.duration, booked: 0, past: false }] }));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    const input: WorkshopInput = {
      title: d.title.trim(), description: d.description.trim(), capacity: d.capacity,
      price_day: priceDay, price_both: two ? priceBoth : null,
      days: d.days.map((x) => ({ id: x.id, starts_at: `${x.date} ${x.time}:00 Asia/Jerusalem`, duration_min: x.duration })),
    };
    setBusy(true);
    try {
      const id = await api.saveWorkshop(w?.id ?? null, input);
      const sent = canAnnounce && announce ? await api.announceWorkshop(id).catch(() => false) : false;
      toast((w?.id ? "הסדנה עודכנה." : w?.legacy ? "הסדנה עודכנה, והכרטיס זמין לרכישה בחנות." : "הסדנה נוספה ללוח, והכרטיסים זמינים לרכישה.")
        + (sent ? " נשלחה הודעה לכל התלמידים והתלמידות." : ""));
      onSaved();
      onClose();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!w?.id) return;
    if (!(await ask({
      title: `מחיקת ${w.title}`,
      message: "הסדנה וכל הכרטיסים שלה יוסרו מהלוח ומהחנות. ניתן למחוק רק סדנה שטרם נמכרו בה כרטיסים.",
      confirm: "מחיקה", danger: true,
    }))) return;
    setBusy(true);
    try {
      await api.deleteWorkshop(w.id);
      toast("הסדנה נמחקה.");
      onSaved();
      onClose();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const name = d.title.trim() || "הסדנה";
  const canAnnounce = !w?.announced_at;
  const tickets = two
    ? [
        [`${name}, ${dayLabel(d.days[0].date).split(",")[0]}`, priceDayOk ? formatMoney(priceDay) : "…"],
        [`${name}, ${dayLabel(d.days[1].date).split(",")[0]}`, priceDayOk ? formatMoney(priceDay) : "…"],
        [`${name}, שני הימים`, priceBothOk && d.priceBoth.trim() ? formatMoney(priceBoth) : "…"],
      ]
    : [[name, priceDayOk ? formatMoney(priceDay) : "…"]];

  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title={sessionId ? "עריכת סדנה" : "סדנה חדשה"}>
      {loading ? <Loading /> : (
        <form className="stack" onSubmit={save}>
          {w?.legacy && (
            <p className="notice notice--info" style={{ margin: 0 }}>
              הסדנה נוצרה לפני מערכת הסדנאות, ולכן אין לה עדיין כרטיס בחנות ותלמידים לא יכולים להירשם אליה. יש לקבוע מחיר (ואם צריך, יום שני) ולשמור.
            </p>
          )}
          <Field label="שם הסדנה">
            {({ id }) => <input id={id} className="input" value={d.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} required />}
          </Field>
          <Field label="תיאור (לא חובה)" hint="יוצג לתלמידים ולתלמידות בחנות, מתחת לשם.">
            {({ id, describedBy }) => (
              <textarea id={id} className="input" rows={3} maxLength={400} value={d.description} aria-describedby={describedBy}
                onChange={(e) => set({ description: e.target.value })} />
            )}
          </Field>

          <fieldset className="kind-pick">
            <legend>משך הסדנה</legend>
            {([1, 2] as const).map((n) => {
              const locked = n === 1 && two && !secondRemovable;
              return (
                <label key={n} className={`kind-option${d.days.length === n ? " is-on" : ""}`}>
                  <input type="radio" name="workshop-days" checked={d.days.length === n} disabled={locked} onChange={() => setDayCount(n)} />
                  <span>
                    <strong>{n === 1 ? "יום אחד" : "יומיים"}</strong>
                    <span className="row-sub" style={{ display: "block" }}>
                      {n === 1 ? "כרטיס אחד." : "שלושה כרטיסים: לכל יום בנפרד, ולשני הימים במחיר משלו."}
                      {locked ? " ביום השני כבר יש נרשמים, ולכן לא ניתן להסיר אותו." : ""}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          {d.days.map((x, i) => (
            <fieldset key={i} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
              {two && <legend className="field-label">{i === 0 ? "היום הראשון" : "היום השני"}</legend>}
              {x.past ? (
                <p className="row-sub">{dayLabel(x.date)}, {x.time}. היום הזה כבר התקיים.</p>
              ) : (
                <>
                  <div className="field-pair">
                    <Field label="תאריך">
                      {({ id }) => <input id={id} className="input input--ltr" type="date" value={x.date} onChange={(e) => setDay(i, { date: e.target.value })} required />}
                    </Field>
                    <Field label="שעה">
                      {({ id }) => <input id={id} className="input input--ltr" type="time" step={300} value={x.time} onChange={(e) => setDay(i, { time: e.target.value })} required />}
                    </Field>
                  </div>
                  <Field label="משך">
                    {({ id }) => (
                      <select id={id} className="select" value={x.duration} onChange={(e) => setDay(i, { duration: Number(e.target.value) })}>
                        {(DURATIONS.includes(x.duration) ? DURATIONS : [x.duration, ...DURATIONS]).map((m) => <option key={m} value={m}>{durationLabel(m)}</option>)}
                      </select>
                    )}
                  </Field>
                </>
              )}
            </fieldset>
          ))}
          {two && d.days[0].date === d.days[1].date && <p className="error" role="alert">שני הימים צריכים להיות בתאריכים שונים.</p>}

          <Field label={two ? "מקומות בכל יום" : "מקומות"} error={d.capacity < maxBooked ? `כבר נרשמו ${maxBooked}` : undefined}
            hint={two ? "כל יום נספר בנפרד: מי שמגיע ליום אחד תופס מקום רק בו." : undefined}>
            {({ id, describedBy }) => <NumberSelect id={id} describedBy={describedBy} value={d.capacity} options={range(Math.max(1, maxBooked), STUDIO_MAX)} onChange={(n) => set({ capacity: n })} />}
          </Field>
          <div className="field-pair field-pair--end">
            <Field label={two ? "מחיר ליום (₪)" : "מחיר (₪)"}>
              {({ id }) => <input id={id} className="input input--ltr" inputMode="decimal" value={d.priceDay} onChange={(e) => set({ priceDay: e.target.value })} required />}
            </Field>
            {two && (
              <Field label="שני הימים (₪)">
                {({ id }) => <input id={id} className="input input--ltr" inputMode="decimal" value={d.priceBoth} onChange={(e) => set({ priceBoth: e.target.value })} required />}
              </Field>
            )}
          </div>

          <div className="card" style={{ margin: 0 }}>
            <p className="field-label" style={{ marginTop: 0 }}>הכרטיסים בחנות</p>
            <ul className="row-list">
              {tickets.map(([t, p]) => (
                <li key={t} className="row-head"><span>{t}</span><span>{p}</span></li>
              ))}
            </ul>
            <p className="row-sub" style={{ marginBottom: 0 }}>
              רכישת כרטיס רושמת אוטומטית לימים שלו. כשיום מתמלא, הכרטיסים שכוללים אותו מסומנים "אזל".
            </p>
            <p className="row-sub" style={{ marginBottom: 0 }}>תנאי הביטול שיוצגו: {WORKSHOP_TERMS}</p>
          </div>

          {canAnnounce && (
            <label className="checkbox-line">
              <input type="checkbox" checked={announce} onChange={(e) => setAnnounce(e.target.checked)} />
              <span>
                שליחת הודעה לכל התלמידים והתלמידות
                <span className="row-sub" style={{ display: "block" }}>
                  התראה לטלפון על הסדנה החדשה, עם התאריכים. נשלחת פעם אחת בלבד, בשמירה.
                </span>
              </span>
            </label>
          )}

          <div className="btn-row">
            <button type="submit" className="btn btn--primary" disabled={busy || !valid}>{busy ? "בשמירה…" : "שמירה"}</button>
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>חזרה</button>
          </div>
          {w?.id && w.sold === 0 && w.days.every((x) => x.booked === 0) && (
            <button type="button" className="text-btn text-btn--danger" onClick={remove} disabled={busy}>מחיקת הסדנה</button>
          )}
        </form>
      )}
    </Sheet>
  );
}
