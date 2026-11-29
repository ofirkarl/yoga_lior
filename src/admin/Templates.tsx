import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import type { ClassTemplate, TemplateInput } from "../lib/types";
import { Collapse, Field, NumberSelect, range, Sheet, STUDIO_MAX, useToast } from "../components/ui";

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const DURATIONS = [45, 60, 75, 90, 120];

const EMPTY: TemplateInput = {
  title: "", weekday: 0, start_time: "09:30", duration_min: 75, min_participants: 3, max_participants: 8, zoom_enabled: true, active: true,
};

/** השיעורים שחוזרים כל שבוע. מהם נפתח הלוח לחודש קדימה. */
export function Templates({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [list, setList] = useState<ClassTemplate[] | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; t: TemplateInput } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await api.listTemplates());
    } catch (e) {
      toast(errorMessage(e));
    }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const t = editing?.t;
  const set = (p: Partial<TemplateInput>) => editing && setEditing({ ...editing, t: { ...editing.t, ...p } });
  const valid = !!t && t.title.trim().length >= 2 && /^\d{2}:\d{2}$/.test(t.start_time) && t.max_participants >= Math.max(1, t.min_participants);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!editing || !valid) return;
    setBusy(true);
    try {
      const r = await api.saveTemplate(editing.id, { ...editing.t, title: editing.t.title.trim() });
      const parts = [editing.id ? "השיעור הקבוע עודכן." : "השיעור הקבוע נוסף ונפתח בלוח לחודש הקרוב."];
      if (r.kept > 0) parts.push(`${r.kept === 1 ? "במופע אחד יש" : `ב-${r.kept} מופעים יש`} כבר נרשמים, ולכן ${r.kept === 1 ? "הוא נשאר" : "הם נשארו"} בשעה הקודמת. אפשר להזיז ידנית.`);
      toast(parts.join(" "));
      setEditing(null);
      await load();
      onChanged();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const active = list?.filter((x) => x.active).length ?? 0;
  return (
    <>
      <Collapse id="cls-templates" title="שיעורים קבועים" meta={list ? `${active} בשבוע` : undefined}>
        <div className="card">
          {list === null ? null : list.length === 0 ? (
            <p className="empty">עוד אין שיעורים קבועים.</p>
          ) : (
            <ul className="row-list">
              {list.map((x) => (
                <li key={x.id} className="row-head">
                  <span>
                    <strong>יום {DAYS[x.weekday]} {x.start_time}</strong> · {x.title}
                    <span className="row-sub" style={{ display: "block" }}>
                      {x.active ? `${x.max_participants} מקומות · מינימום ${x.min_participants}${x.zoom_enabled ? " · גם בזום" : ""}` : "מושהה, לא נפתח בלוח"}
                    </span>
                  </span>
                  <button type="button" className="btn btn--ghost" onClick={() => setEditing({ id: x.id, t: { ...x } })}>
                    עריכה<span className="visually-hidden"> של {x.title} ביום {DAYS[x.weekday]}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="btn btn--secondary btn--block" style={{ marginTop: 12 }} onClick={() => setEditing({ id: null, t: { ...EMPTY } })}>
            שיעור קבוע חדש
          </button>
        </div>
      </Collapse>

      <Sheet open={!!editing} onClose={() => !busy && setEditing(null)} title={editing?.id ? "עריכת שיעור קבוע" : "שיעור קבוע חדש"}>
        {t && (
          <form className="stack" onSubmit={save}>
            <Field label="שם השיעור">
              {({ id }) => <input id={id} className="input" value={t.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} required />}
            </Field>
            <div className="field-pair">
              <Field label="יום">
                {({ id }) => (
                  <select id={id} className="select" value={t.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
                    {DAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
                  </select>
                )}
              </Field>
              <Field label="שעה">
                {({ id }) => <input id={id} className="input input--ltr" type="time" step={300} value={t.start_time} onChange={(e) => set({ start_time: e.target.value })} required />}
              </Field>
            </div>
            <Field label="משך">
              {({ id }) => (
                <select id={id} className="select" value={t.duration_min} onChange={(e) => set({ duration_min: Number(e.target.value) })}>
                  {(DURATIONS.includes(t.duration_min) ? DURATIONS : [t.duration_min, ...DURATIONS]).map((m) => (
                    <option key={m} value={m}>{m === 60 ? "שעה" : m === 120 ? "שעתיים" : m === 90 ? "שעה וחצי" : `${m} דקות`}</option>
                  ))}
                </select>
              )}
            </Field>
            <div className="field-pair">
              <Field label="מינימום">
                {({ id }) => <NumberSelect id={id} value={t.min_participants} options={range(0, t.max_participants)} onChange={(n) => set({ min_participants: n })} />}
              </Field>
              <Field label="מקומות בסטודיו">
                {({ id }) => <NumberSelect id={id} value={t.max_participants} options={range(1, STUDIO_MAX)} onChange={(n) => set({ max_participants: n, min_participants: Math.min(t.min_participants, n) })} />}
              </Field>
            </div>
            <label className="checkbox-line">
              <input type="checkbox" checked={t.zoom_enabled} onChange={(e) => set({ zoom_enabled: e.target.checked })} />
              <span>אפשר להשתתף גם בזום</span>
            </label>
            <label className="checkbox-line">
              <input type="checkbox" checked={t.active} onChange={(e) => set({ active: e.target.checked })} />
              <span>
                נפתח בלוח כל שבוע
                <span className="row-sub" style={{ display: "block" }}>כשמבטלים את הסימון, מופעים עתידיים בלי נרשמים יורדים מהלוח. מופעים עם נרשמים נשארים, ואפשר לבטל אותם ידנית.</span>
              </span>
            </label>
            {editing?.id && (
              <p className="row-sub" style={{ margin: 0 }}>השינוי חל על כל המופעים העתידיים. מופע שיש בו כבר נרשמים לא זז לשעה אחרת.</p>
            )}
            <div className="btn-row">
              <button type="submit" className="btn btn--primary" disabled={busy || !valid}>{busy ? "שומרים…" : "שמירה"}</button>
              <button type="button" className="btn btn--ghost" onClick={() => setEditing(null)} disabled={busy}>חזרה</button>
            </div>
          </form>
        )}
      </Sheet>
    </>
  );
}
