import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { formatDay, formatMoney, formatTime } from "../lib/format";
import type { AttendMode, ProductInput, ShelfProduct } from "../lib/types";
import { Field, Loading, Sheet, useAsk, useToast } from "../components/ui";

/** הסוג כפי שליאור חושבת עליו. בבסיס הנתונים זה kind + כניסות + שיעור מקושר. */
type ShelfType = "punch" | "membership" | "single" | "trial" | "workshop";

const TYPE_LABEL: Record<ShelfType, string> = {
  punch: "כרטיסייה",
  membership: "מנוי (ללא הגבלת כניסות)",
  single: "שיעור בודד",
  trial: "שיעור ניסיון",
  workshop: "כרטיס לסדנה או לשיעור מיוחד",
};

const VALIDITY = [7, 14, 30, 42, 60, 90, 120, 180, 365];

function typeOf(p: ShelfProduct): ShelfType {
  if (p.session_id) return "workshop";
  if (p.kind === "membership" || p.entries === null) return "membership";
  return p.kind;
}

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
  type: ShelfType;
  name: string;
  description: string;
  price: string;
  entries: string;
  validity: string;
  mode: AttendMode;
  once: boolean;
  active: boolean;
  session_id: string;
}

const EMPTY: Draft = {
  type: "punch", name: "", description: "", price: "", entries: "10", validity: "42",
  mode: "studio", once: false, active: true, session_id: "",
};

function toDraft(p: ShelfProduct): Draft {
  return {
    type: typeOf(p), name: p.name, description: p.description ?? "", price: String(p.price_ils),
    entries: p.entries === null ? "" : String(p.entries), validity: String(p.validity_days),
    mode: p.mode, once: p.once_per_user, active: p.active, session_id: p.session_id ?? "",
  };
}

function toInput(d: Draft): ProductInput | null {
  const price = Number(d.price);
  const validity = Number(d.validity);
  const entries = d.type === "membership" ? null : d.type === "punch" ? Number(d.entries) : 1;
  if (d.name.trim().length < 2 || !(price >= 0) || !(validity >= 1)) return null;
  if (entries !== null && !(entries >= 1 && Number.isInteger(entries))) return null;
  if (d.type === "workshop" && !d.session_id) return null;
  return {
    name: d.name.trim(),
    kind: d.type === "workshop" ? "single" : d.type,
    mode: d.type === "workshop" ? "studio" : d.mode,
    price_ils: price,
    entries,
    validity_days: d.type === "workshop" ? 1 : validity,
    once_per_user: d.type === "trial" ? true : d.once,
    active: d.active,
    description: d.description.trim(),
    session_id: d.type === "workshop" ? d.session_id : null,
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
      setItems(p);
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
    if (!(await ask({ title: `מחיקת ${editing.d.name}`, message: "המוצר יימחק לגמרי. אפשר למחוק רק מוצר שעוד לא נמכר.", confirm: "מחיקה", danger: true }))) return;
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
      toast(p.active ? "המוצר הוסר מהמדף. אפשר להחזיר אותו בכל רגע." : "המוצר חזר למדף.");
      await load();
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  if (items === null) return <Loading label="טוען את המדף…" />;
  const d = editing?.d;
  const set = (patch: Partial<Draft>) => editing && setEditing({ ...editing, d: { ...editing.d, ...patch } });
  const valid = d ? toInput(d) !== null : false;
  const workshops = sessions.filter((s) => s.kind === "workshop");
  const others = sessions.filter((s) => s.kind !== "workshop");

  return (
    <main id="main" className="page">
      <div className="page-header">
        <h1>חנות</h1>
        <p>מה שעל המדף הוא מה שמתאמנים יכולים לקנות באפליקציה. אפשר להוסיף, לשנות מחיר, להסתיר ולסדר.</p>
      </div>
      <button type="button" className="btn btn--primary btn--block" onClick={() => setEditing({ id: null, d: { ...EMPTY } })}>
        מוצר חדש
      </button>

      {items.length === 0 ? (
        <p className="empty">המדף ריק. אפשר להתחיל ממוצר חדש.</p>
      ) : (
        <ul className="shelf">
          {items.map((p, i) => (
            <li key={p.id} className={`card shelf-item${p.active ? "" : " is-hidden"}`}>
              <div className="row-head">
                <span>
                  <strong>{p.name}</strong>
                  <span className="row-sub" style={{ display: "block" }}>{TYPE_LABEL[typeOf(p)]} · {detail(p, sessions)}</span>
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
                  <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`להזיז את ${p.name} למעלה`} title="למעלה">
                    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                  <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`להזיז את ${p.name} למטה`} title="למטה">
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
            <Field label="סוג">
              {({ id }) => (
                <select id={id} className="select" value={d.type} onChange={(e) => {
                  const type = e.target.value as ShelfType;
                  set({ type, entries: type === "punch" ? (d.entries || "10") : d.entries, once: type === "trial" ? true : d.once });
                }}>
                  {(Object.keys(TYPE_LABEL) as ShelfType[]).map((k) => <option key={k} value={k}>{TYPE_LABEL[k]}</option>)}
                </select>
              )}
            </Field>
            <Field label="שם המוצר במדף">
              {({ id }) => <input id={id} className="input" value={d.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} required />}
            </Field>
            <Field label="תיאור קצר (לא חובה)" hint="מופיע למתאמנים מתחת לשם.">
              {({ id, describedBy }) => (
                <textarea id={id} className="input" rows={2} maxLength={400} value={d.description} aria-describedby={describedBy}
                  onChange={(e) => set({ description: e.target.value })} />
              )}
            </Field>
            <Field label="מחיר (₪)">
              {({ id }) => <input id={id} className="input input--ltr" inputMode="decimal" value={d.price} onChange={(e) => set({ price: e.target.value })} required />}
            </Field>

            {d.type === "workshop" ? (
              <Field label="לאיזה שיעור הכרטיס" hint={sessions.length === 0 ? "אין שיעורים עתידיים. קודם יוצרים את הסדנה בלשונית השיעורים." : "רק מי שקנה כרטיס יוכל להירשם לשיעור הזה. כרטיסיות רגילות לא יעבדו בו."}>
                {({ id, describedBy }) => (
                  <select id={id} className="select" value={d.session_id} aria-describedby={describedBy} onChange={(e) => set({ session_id: e.target.value })} required>
                    <option value="">בחירת שיעור</option>
                    {workshops.length > 0 && (
                      <optgroup label="סדנאות">
                        {workshops.map((s) => <option key={s.id} value={s.id}>{s.title}, {formatDay(s.starts_at)} {formatTime(s.starts_at)}</option>)}
                      </optgroup>
                    )}
                    <optgroup label="שיעורים אחרים">
                      {others.map((s) => <option key={s.id} value={s.id}>{s.title}, {formatDay(s.starts_at)} {formatTime(s.starts_at)}</option>)}
                    </optgroup>
                  </select>
                )}
              </Field>
            ) : (
              <>
                {d.type === "punch" && (
                  <Field label="מספר כניסות">
                    {({ id }) => <input id={id} className="input input--ltr" inputMode="numeric" value={d.entries} onChange={(e) => set({ entries: e.target.value.replace(/\D/g, "") })} required />}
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
                <Field label="איפה משתתפים">
                  {({ id }) => (
                    <select id={id} className="select" value={d.mode} onChange={(e) => set({ mode: e.target.value as AttendMode })}>
                      <option value="studio">בסטודיו</option>
                      <option value="zoom">בזום</option>
                    </select>
                  )}
                </Field>
                {d.type !== "trial" && (
                  <label className="checkbox-line">
                    <input type="checkbox" checked={d.once} onChange={(e) => set({ once: e.target.checked })} />
                    <span>אפשר לקנות פעם אחת בלבד לכל מתאמן</span>
                  </label>
                )}
              </>
            )}
            <label className="checkbox-line">
              <input type="checkbox" checked={d.active} onChange={(e) => set({ active: e.target.checked })} />
              <span>מוצג במדף למתאמנים</span>
            </label>

            {editing?.id && (
              <p className="row-sub" style={{ margin: 0 }}>שינוי מחיר או תוקף חל על רכישות מעכשיו. מי שכבר קנה שומר על מה שקנה.</p>
            )}
            <div className="btn-row">
              <button type="submit" className="btn btn--primary" disabled={busy || !valid}>{busy ? "שומרים…" : "שמירה"}</button>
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
