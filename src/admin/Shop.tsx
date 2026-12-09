import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { formatDay, formatMoney, formatTime } from "../lib/format";
import type { AttendMode, ProductInput, ShelfProduct } from "../lib/types";
import { Field, Loading, NumberSelect, Sheet, useAsk, useToast } from "../components/ui";

const ENTRY_OPTIONS = [...Array.from({ length: 20 }, (_, i) => i + 1), 24, 30, 40, 50];
const VALIDITY = [7, 14, 30, 42, 60, 90, 120, 180, 365];

function validityText(d: number): string {
  if (d === 7) return "שבוע";
  if (d === 14) return "שבועיים";
  if (d % 7 === 0 && d <= 84) return `${d / 7} שבועות`;
  if (d === 30) return "חודש";
  if (d === 60) return "חודשיים";
  if (d === 365) return "שנה";
  if (d % 30 === 0) return `${d / 30} חודשים`;
  return `${d} ימים`;
}

function detail(p: ShelfProduct, sessions: Session[]): string {
  if (p.session_id) {
    const s = sessions.find((x) => x.id === p.session_id);
    return s ? `${s.title}, ${formatDay(s.starts_at)} ${formatTime(s.starts_at)}` : "השיעור כבר עבר";
  }
  const entries = p.entries === null ? "ללא הגבלת כניסות" : p.entries === 1 ? "כניסה אחת" : `${p.entries} כניסות`;
  return `${entries}${p.mode === "zoom" ? " בזום" : ""}, בתוקף ${validityText(p.validity_days)}`;
}

type Session = { id: string; title: string; starts_at: string; kind: string };

interface Draft {
  name: string;
  description: string;
  price: string;
  entries: string;
  unlimited: boolean;
  validity: string;
  mode: AttendMode;
  once: boolean;
  active: boolean;
  session_id: string;
}

const EMPTY: Draft = {
  name: "", description: "", price: "", entries: "10", unlimited: false, validity: "42",
  mode: "studio", once: false, active: true, session_id: "",
};

function toDraft(p: ShelfProduct): Draft {
  return {
    name: p.name, description: p.description ?? "", price: String(p.price_ils),
    entries: p.entries === null ? "10" : String(p.entries), unlimited: p.entries === null, validity: String(p.validity_days),
    mode: p.mode, once: p.once_per_user, active: p.active, session_id: p.session_id ?? "",
  };
}

/** הסוג נגזר ממה שמולא: שיעור מסוים, ללא הגבלה, כניסה אחת או כרטיסייה */
function toInput(d: Draft): ProductInput | null {
  const price = Number(d.price);
  const validity = Number(d.validity);
  const ticket = !!d.session_id;
  const entries = ticket ? 1 : d.unlimited ? null : Number(d.entries);
  if (d.name.trim().length < 2 || !(price >= 0) || !(validity >= 1)) return null;
  if (entries !== null && !(entries >= 1 && Number.isInteger(entries))) return null;
  const kind: ProductInput["kind"] = ticket ? "single" : entries === null ? "membership" : entries === 1 ? (d.once ? "trial" : "single") : "punch";
  return {
    name: d.name.trim(),
    kind,
    mode: ticket ? "studio" : d.mode,
    price_ils: price,
    entries,
    validity_days: ticket ? 1 : validity,
    once_per_user: d.once,
    active: d.active,
    description: d.description.trim(),
    session_id: ticket ? d.session_id : null,
  };
}

export function Shop() {
  const toast = useToast();
  const ask = useAsk();
  const [items, setItems] = useState<ShelfProduct[] | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [editing, setEditing] = useState<{ id: string | null; d: Draft } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([api.listShelf(), api.listUpcomingSessions()]);
      // כרטיסים של סדנאות נערכים בעורך הסדנה, בלשונית השיעורים
      setItems(p.filter((x) => !x.workshop_id));
      setSessions(s);
    } catch (e) {
      toast(errorMessage(e));
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const input = toInput(editing.d);
    if (!input) return;
    setBusy(true);
    try {
      await api.saveProduct(editing.id, input);
      toast(editing.id ? "המוצר עודכן." : "המוצר נוסף למדף.");
      setEditing(null);
      await load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing?.id) return;
    if (!(await ask({ title: `מחיקת ${editing.d.name}`, message: "המוצר יימחק לצמיתות. ניתן למחוק רק מוצר שטרם נמכר.", confirm: "מחיקה", danger: true }))) return;
    setBusy(true);
    try {
      await api.deleteProduct(editing.id);
      toast("המוצר נמחק.");
      setEditing(null);
      await load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function move(i: number, dir: -1 | 1) {
    if (!items) return;
    const next = [...items];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
    try {
      await api.reorderProducts(next.map((p) => p.id));
    } catch (err) {
      toast(errorMessage(err));
      await load();
    }
  }

  async function toggleActive(p: ShelfProduct) {
    const input = toInput({ ...toDraft(p), active: !p.active });
    if (!input) return;
    try {
      await api.saveProduct(p.id, input);
      toast(p.active ? "המוצר הוסר מהמדף. ניתן להחזיר אותו בכל עת." : "המוצר הוחזר למדף.");
      await load();
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  if (items === null) return <Loading label="המדף בטעינה…" />;
  const d = editing?.d;
  const set = (patch: Partial<Draft>) => editing && setEditing({ ...editing, d: { ...editing.d, ...patch } });
  const valid = d ? toInput(d) !== null : false;
  const workshops = sessions.filter((s) => s.kind === "workshop");
  const others = sessions.filter((s) => s.kind !== "workshop");

  return (
    <main id="main" className="page">
      <div className="page-header">
        <h1>חנות</h1>
        <p>המוצרים שעל המדף הם מה שהתלמידים והתלמידות יכולים לרכוש באפליקציה. ניתן להוסיף, לשנות מחיר, להסתיר ולסדר.</p>
      </div>
      <button type="button" className="btn btn--primary btn--block" onClick={() => setEditing({ id: null, d: { ...EMPTY } })}>
        מוצר חדש
      </button>
      <p className="row-sub" style={{ margin: "8px 4px 0" }}>כרטיסים לסדנאות נוצרים ונערכים בעורך הסדנה, בלשונית "שיעורים", תחת "סדנאות".</p>

      {items.length === 0 ? (
        <p className="empty">המדף ריק. ניתן להתחיל בהוספת מוצר חדש.</p>
      ) : (
        <ul className="shelf">
          {items.map((p, i) => (
            <li key={p.id} className={`card shelf-item${p.active ? "" : " is-hidden"}`}>
              <div className="row-head">
                <span>
                  <strong>{p.name}</strong>
                  <span className="row-sub" style={{ display: "block" }}>{detail(p, sessions)}</span>
                  {p.description && <span className="row-sub" style={{ display: "block" }}>{p.description}</span>}
                </span>
                <span className="shelf-price">{formatMoney(p.price_ils)}</span>
              </div>
              {!p.active && <p className="shelf-flag">מוסתר מהמדף</p>}
              <div className="shelf-actions">
                <button type="button" className="btn btn--ghost" onClick={() => setEditing({ id: p.id, d: toDraft(p) })}>
                  עריכה<span className="visually-hidden"> של {p.name}</span>
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => toggleActive(p)}>
                  {p.active ? "הסתרה" : "החזרה למדף"}<span className="visually-hidden"> {p.name}</span>
                </button>
                <span className="shelf-order">
                  <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`הזזת ${p.name} למעלה`} title="למעלה">
                    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                  <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`הזזת ${p.name} למטה`} title="למטה">
                    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Sheet open={!!editing} onClose={() => !busy && setEditing(null)} title={editing?.id ? "עריכת מוצר" : "מוצר חדש"}>
        {d && (
          <form className="stack" onSubmit={save}>
            <Field label="שם המוצר במדף">
              {({ id }) => <input id={id} className="input" value={d.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} required />}
            </Field>
            <Field label="תיאור קצר (לא חובה)" hint="יוצג לתלמידים ולתלמידות מתחת לשם.">
              {({ id, describedBy }) => (
                <textarea id={id} className="input" rows={2} maxLength={400} value={d.description} aria-describedby={describedBy}
                  onChange={(e) => set({ description: e.target.value })} />
              )}
            </Field>
            <Field label="מחיר (₪)">
              {({ id }) => <input id={id} className="input input--ltr" inputMode="decimal" value={d.price} onChange={(e) => set({ price: e.target.value })} required />}
            </Field>

            <Field label="הכניסות שהמוצר מעניק" hint={d.session_id ? "רק מי שרכש את המוצר יוכל להירשם לשיעור זה, וכרטיסיות רגילות לא יתקבלו בו." : undefined}>
              {({ id, describedBy }) => (
                <select id={id} className="select" value={d.session_id} aria-describedby={describedBy} onChange={(e) => set({ session_id: e.target.value })}>
                  <option value="">לכל השיעורים הרגילים</option>
                  {workshops.length > 0 && (
                    <optgroup label="רק לסדנה מסוימת">
                      {workshops.map((s) => <option key={s.id} value={s.id}>{s.title}, {formatDay(s.starts_at)} {formatTime(s.starts_at)}</option>)}
                    </optgroup>
                  )}
                  {others.length > 0 && (
                    <optgroup label="רק לשיעור מסוים">
                      {others.map((s) => <option key={s.id} value={s.id}>{s.title}, {formatDay(s.starts_at)} {formatTime(s.starts_at)}</option>)}
                    </optgroup>
                  )}
                </select>
              )}
            </Field>
            {!d.session_id && (
              <>
                <label className="checkbox-line">
                  <input type="checkbox" checked={d.unlimited} onChange={(e) => set({ unlimited: e.target.checked })} />
                  <span>ללא הגבלת כניסות (מנוי)</span>
                </label>
                {!d.unlimited && (
                  <Field label="מספר כניסות">
                    {({ id }) => <NumberSelect id={id} value={Number(d.entries) || 1} options={ENTRY_OPTIONS} onChange={(n) => set({ entries: String(n) })} label={(n) => (n === 1 ? "כניסה אחת" : `${n} כניסות`)} />}
                  </Field>
                )}
                <Field label="תוקף מיום הרכישה">
                  {({ id }) => (
                    <select id={id} className="select" value={d.validity} onChange={(e) => set({ validity: e.target.value })}>
                      {(VALIDITY.includes(Number(d.validity)) ? VALIDITY : [Number(d.validity), ...VALIDITY]).map((v) => (
                        <option key={v} value={v}>{validityText(v)}</option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field label="אופן ההשתתפות">
                  {({ id }) => (
                    <select id={id} className="select" value={d.mode} onChange={(e) => set({ mode: e.target.value as AttendMode })}>
                      <option value="studio">בסטודיו</option>
                      <option value="zoom">בזום</option>
                    </select>
                  )}
                </Field>
              </>
            )}
            <label className="checkbox-line">
              <input type="checkbox" checked={d.once} onChange={(e) => set({ once: e.target.checked })} />
              <span>ניתן לרכוש פעם אחת בלבד לכל תלמיד או תלמידה (למשל שיעור ניסיון)</span>
            </label>
            <label className="checkbox-line">
              <input type="checkbox" checked={d.active} onChange={(e) => set({ active: e.target.checked })} />
              <span>מוצג בחנות</span>
            </label>

            {editing?.id && (
              <p className="row-sub" style={{ margin: 0 }}>שינוי מחיר או תוקף חל על רכישות מעתה ואילך. רכישות קודמות נשארות ללא שינוי.</p>
            )}
            <div className="btn-row">
              <button type="submit" className="btn btn--primary" disabled={busy || !valid}>{busy ? "בשמירה…" : "שמירה"}</button>
              <button type="button" className="btn btn--ghost" onClick={() => setEditing(null)} disabled={busy}>חזרה</button>
            </div>
            {editing?.id && (
              <button type="button" className="text-btn text-btn--danger" onClick={remove} disabled={busy}>מחיקת המוצר</button>
            )}
          </form>
        )}
      </Sheet>
    </main>
  );
}
