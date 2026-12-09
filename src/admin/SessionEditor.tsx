import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { dayKey, formatTime } from "../lib/format";
import type { AdminSession, SessionInput } from "../lib/types";
import { Field, NumberSelect, range, Sheet, STUDIO_MAX, useAsk, useToast } from "../components/ui";

const DURATIONS = [45, 60, 75, 90, 120, 150, 180, 240];

const KINDS: { value: Draft["kind"]; label: string; hint: string }[] = [
  { value: "regular", label: "שיעור נוסף, מהכרטיסייה", hint: "שיעור רגיל במועד אחד. ההרשמה בכניסה מהכרטיסייה. אינו מתווסף למערכת הקבועה." },
  { value: "workshop", label: "סדנה, בתשלום נפרד", hint: "ההרשמה בכרטיס לסדנה בלבד, הנרכש בחנות. הכרטיסייה הרגילה אינה תקפה לסדנה." },
];

interface Draft {
  title: string;
  kind: "regular" | "workshop";
  date: string;
  time: string;
  duration: number;
  min: number;
  max: number;
  zoom: boolean;
  zoomUrl: string;
}

function blank(kind: Draft["kind"]): Draft {
  return {
    title: "", kind, date: dayKey(new Date(Date.now() + 7 * 86_400_000).toISOString()), time: "18:00",
    duration: 120, min: 3, max: 8, zoom: false, zoomUrl: "",
  };
}

function fromSession(s: AdminSession): Draft {
  return {
    title: s.title, kind: s.kind === "workshop" ? "workshop" : "regular", date: dayKey(s.starts_at), time: formatTime(s.starts_at),
    duration: s.duration_min, min: s.min_participants, max: s.max_participants, zoom: !!s.zoom_enabled, zoomUrl: "",
  };
}

/** עריכת שיעור בודד, או יצירת שיעור חד-פעמי / סדנה */
export function SessionEditor({ session, open, onClose, onSaved, defaultKind = "workshop" }: {
  session: AdminSession | null; open: boolean; onClose: () => void; onSaved: () => void; defaultKind?: Draft["kind"];
}) {
  const toast = useToast();
  const ask = useAsk();
  const [d, setD] = useState<Draft>(() => blank(defaultKind));
  const [busy, setBusy] = useState(false);
  // קישור הזום נטען בנפרד. עד שהוא מגיע לא שולחים אותו, כדי ששמירה מהירה לא תמחק קישור קיים.
  const [zoomLoaded, setZoomLoaded] = useState(true);

  useEffect(() => {
    if (!open) return;
    if (session) {
      setD(fromSession(session));
      setZoomLoaded(false);
      api.getSessionZoomUrl(session.id)
        .then((u) => { setD((x) => ({ ...x, zoomUrl: u })); setZoomLoaded(true); })
        .catch(() => {});
    } else {
      setD(blank(defaultKind));
      setZoomLoaded(true);
    }
  }, [open, session, defaultKind]);

  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const booked = session ? session.bookings.filter((b) => b.status === "booked" && b.mode === "studio").length : 0;
  const anyBookings = session ? session.bookings.length > 0 : false;
  const urlOk = !d.zoomUrl.trim() || /^https:\/\//.test(d.zoomUrl.trim());
  const valid = d.title.trim().length >= 2 && !!d.date && /^\d{2}:\d{2}$/.test(d.time) && d.max >= d.min && d.max >= Math.max(1, booked) && urlOk;
  const moved = session && (dayKey(session.starts_at) !== d.date || formatTime(session.starts_at) !== d.time);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    if (moved && anyBookings && !(await ask({
      title: "שינוי מועד לשיעור עם נרשמים",
      message: "ההרשמות יישמרו במועד החדש. מי שהפעילו התראות יקבלו הודעה על השינוי. לשאר הנרשמים מומלץ לשלוח עדכון בוואטסאפ.",
      confirm: "שמירת המועד החדש",
    }))) return;
    const input: SessionInput = {
      title: d.title.trim(), kind: d.kind, starts_at: `${d.date} ${d.time}:00 Asia/Jerusalem`,
      duration_min: d.duration, min_participants: d.min, max_participants: d.max, zoom_enabled: d.zoom,
      // בלי השדה, השרת לא נוגע בקישור הקיים
      ...(zoomLoaded ? { zoom_url: d.zoom ? d.zoomUrl.trim() : "" } : {}),
    };
    setBusy(true);
    try {
      await api.saveSession(session?.id ?? null, input);
      toast(session ? "השיעור עודכן." : d.kind === "workshop" ? "הסדנה נוספה ללוח. כדי למכור כרטיסים, יש להוסיף עבורה מוצר בחנות." : "השיעור נוסף ללוח.");
      onSaved();
      onClose();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!session) return;
    if (!(await ask({ title: `מחיקת ${session.title}`, message: "השיעור יימחק מהלוח. ניתן למחוק רק שיעור חד-פעמי שאין בו הרשמות.", confirm: "מחיקה", danger: true }))) return;
    setBusy(true);
    try {
      await api.deleteSession(session.id);
      toast("השיעור נמחק.");
      onSaved();
      onClose();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title={session ? "עריכת שיעור" : "שיעור נוסף או סדנה"}>
      <form className="stack" onSubmit={save}>
        {session?.template_id && (
          <p className="notice notice--info" style={{ margin: 0 }}>השינוי חל על מופע זה בלבד. לשינוי בכל השבועות: "שיעורים קבועים" בהגדרות.</p>
        )}
        {session?.kind === "workshop" && (
        <fieldset className="kind-pick">
          <legend>סוג</legend>
          {KINDS.map((k) => (
            <label key={k.value} className={`kind-option${d.kind === k.value ? " is-on" : ""}`}>
              <input type="radio" name="session-kind" value={k.value} checked={d.kind === k.value} onChange={() => set({ kind: k.value })} />
              <span>
                <strong>{k.label}</strong>
                <span className="row-sub" style={{ display: "block" }}>{k.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        )}
        <Field label="שם">
          {({ id }) => <input id={id} className="input" value={d.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} required />}
        </Field>
        <div className="field-pair">
          <Field label="תאריך">
            {({ id }) => <input id={id} className="input input--ltr" type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} required />}
          </Field>
          <Field label="שעה">
            {({ id }) => <input id={id} className="input input--ltr" type="time" step={300} value={d.time} onChange={(e) => set({ time: e.target.value })} required />}
          </Field>
        </div>
        <Field label="משך">
          {({ id }) => (
            <select id={id} className="select" value={d.duration} onChange={(e) => set({ duration: Number(e.target.value) })}>
              {(DURATIONS.includes(d.duration) ? DURATIONS : [d.duration, ...DURATIONS]).map((m) => (
                <option key={m} value={m}>{m < 60 ? `${m} דקות` : m % 60 === 0 ? (m === 60 ? "שעה" : m === 120 ? "שעתיים" : `${m / 60} שעות`) : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} שעות`}</option>
              ))}
            </select>
          )}
        </Field>
        <div className="field-pair">
          <Field label="מינימום">
            {({ id }) => <NumberSelect id={id} value={d.min} options={range(0, d.max)} onChange={(n) => set({ min: n })} />}
          </Field>
          <Field label="מקומות בסטודיו" error={d.max < booked ? `כבר נרשמו ${booked}` : undefined}>
            {({ id }) => <NumberSelect id={id} value={d.max} options={range(Math.max(1, booked), STUDIO_MAX)} onChange={(n) => set({ max: n, min: Math.min(d.min, n) })} />}
          </Field>
        </div>
        <label className="checkbox-line">
          <input type="checkbox" checked={d.zoom} onChange={(e) => set({ zoom: e.target.checked })} />
          <span>ניתן להשתתף גם בזום</span>
        </label>
        {d.zoom && (
          <Field label="קישור לזום (לא חובה)" hint="יישלח רק לנרשמים בזום." error={urlOk ? undefined : "הקישור צריך להתחיל ב-https://"}>
            {({ id, describedBy }) => (
              <input id={id} className="input input--ltr" type="url" value={d.zoomUrl} aria-describedby={describedBy} placeholder="https://zoom.us/j/…"
                onChange={(e) => set({ zoomUrl: e.target.value })} />
            )}
          </Field>
        )}
        <div className="btn-row">
          <button type="submit" className="btn btn--primary" disabled={busy || !valid}>{busy ? "בשמירה…" : "שמירה"}</button>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>חזרה</button>
        </div>
        {session && !session.template_id && !anyBookings && (
          <button type="button" className="text-btn text-btn--danger" onClick={remove} disabled={busy}>מחיקת השיעור</button>
        )}
      </form>
    </Sheet>
  );
}
