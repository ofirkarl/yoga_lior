import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { dayKey, formatDate, formatDay, formatDeadline, formatTime } from "../lib/format";
import type { AdminSession } from "../lib/types";
import { Collapse, Field, GearIcon, Loading, Sheet, SubPage, useAsk, useToast } from "../components/ui";
import { WaitlistSettings } from "./WaitlistSettings";
import { SessionEditor } from "./SessionEditor";
import { WorkshopEditor } from "./WorkshopEditor";
import { Templates } from "./Templates";

const ACTIVE = ["booked", "attended", "no_show"];
const STATUS_LABEL: Record<string, string> = {
  booked: "רשום", attended: "הגיע", no_show: "לא הגיע", waitlist: "בהמתנה", late_cancel: "ביטול מאוחר",
};

export function Classes() {
  const toast = useToast();
  const ask = useAsk();
  const [sessions, setSessions] = useState<AdminSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<AdminSession | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ s: AdminSession | null } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // עורך הסדנה: יום של סדנה קיימת, או null לסדנה חדשה
  const [workshop, setWorkshop] = useState<{ sessionId: string | null } | null>(null);
  const edit = (s: AdminSession | null) => {
    if (s ? s.kind === "workshop" : view === "workshops") setWorkshop({ sessionId: s?.id ?? null });
    else setEditing({ s });
  };
  const today = dayKey(new Date().toISOString());
  // התצוגה מתחילה מהיום. אפשר לבחור תאריך אחר, גם אחורה, ומשם מוצגים 5 שבועות.
  const [fromDay, setFromDay] = useState(today);
  // שיעורים וסדנאות בלשוניות נפרדות. סדנאות נקבעות רחוק מראש, אז הן מוצגות לשנה קדימה.
  const [view, setView] = useState<"classes" | "workshops">(() => (sessionStorage.getItem("classes-view") === "workshops" ? "workshops" : "classes"));
  const pickView = (v: "classes" | "workshops") => { sessionStorage.setItem("classes-view", v); setSessions(null); setView(v); };

  const load = useCallback(async () => {
    setError(null);
    try {
      const from = new Date(`${fromDay}T00:00:00`);
      const to = new Date(from.getTime() + (view === "workshops" ? 365 : 35) * 86_400_000);
      const all = await api.getAdminSessions(from, to);
      setSessions(all.filter((x) => (x.kind === "workshop") === (view === "workshops")));
    } catch (e) {
      setError(errorMessage(e));
      setSessions([]);
    }
  }, [fromDay, view]);
  useEffect(() => { load(); }, [load]);

  const upcoming = useMemo(
    () => (sessions ?? []).filter((s) => s.status === "scheduled" && new Date(s.starts_at).getTime() > Date.now()),
    [sessions],
  );
  const byDay = useMemo(() => {
    const map = new Map<string, AdminSession[]>();
    for (const s of sessions ?? []) map.set(dayKey(s.starts_at), [...(map.get(dayKey(s.starts_at)) ?? []), s]);
    return [...map.entries()];
  }, [sessions]);

  async function generate() {
    const from = dayKey(new Date().toISOString());
    const to = dayKey(new Date(Date.now() + 35 * 86_400_000).toISOString());
    try {
      const n = await api.generateSessions(from, to);
      toast(n === 0 ? "כל השיעורים לחודש הקרוב כבר פתוחים." : `נפתחו ${n} שיעורים חדשים.`);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  async function confirmCancel() {
    if (!cancelling) return;
    setBusy(true);
    try {
      const n = await api.cancelSession(cancelling.id, reason.trim());
      toast(n === 0 ? "השיעור בוטל." : `השיעור בוטל, והכניסות הוחזרו ל-${n} נרשמים.`);
      setCancelling(null);
      setReason("");
      await load();
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function attendance(bookingId: string, attended: boolean) {
    try {
      await api.markAttendance(bookingId, attended);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  async function removeBooking(bookingId: string, name: string) {
    if (!(await ask({ title: `הסרת ${name} מהשיעור`, message: "הכניסה תוחזר לכרטיסייה.", confirm: "הסרה", danger: true }))) return;
    try {
      await api.cancelBooking(bookingId);
      toast("ההרשמה בוטלה והכניסה הוחזרה.");
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  return (
    <main id="main" className="page">
      <header className="hello">
        <div>
          <h1>שיעורים</h1>
          <p className="hello-date" style={{ margin: "4px 0 0" }}>
            {view === "workshops"
              ? fromDay === today ? "סדנאות מהיום ולשנה קדימה" : `סדנאות מ-${formatDate(fromDay)} ולשנה`
              : fromDay === today ? "מהיום ולחודש קדימה" : `מ-${formatDate(fromDay)} ולחמישה שבועות`}
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="icon-btn icon-btn--primary" onClick={() => edit(null)}
            aria-label={view === "workshops" ? "סדנה חדשה" : "שיעור נוסף"} title={view === "workshops" ? "סדנה חדשה" : "שיעור נוסף"}>
            <svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
          <button type="button" className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="הגדרות שיעורים" title="הגדרות שיעורים">
            <GearIcon />
          </button>
        </div>
      </header>

      <div className="segment" role="tablist" aria-label="סוג">
        <button type="button" role="tab" aria-selected={view === "classes"} onClick={() => pickView("classes")}>שיעורים</button>
        <button type="button" role="tab" aria-selected={view === "workshops"} onClick={() => pickView("workshops")}>סדנאות</button>
      </div>

      <div className="date-jump">
        <Field label="מתאריך">
          {({ id }) => (
            <input id={id} className="input input--ltr" type="date" value={fromDay}
              onChange={(e) => { if (e.target.value) { setSessions(null); setFromDay(e.target.value); } }} />
          )}
        </Field>
        {fromDay !== today && (
          <button type="button" className="btn btn--ghost" onClick={() => { setSessions(null); setFromDay(today); }}>חזרה להיום</button>
        )}
      </div>

      {error && <p className="notice notice--error" role="alert">{error}</p>}

      {sessions === null ? <Loading /> : byDay.length === 0 ? (
        <p className="empty">{view === "workshops" ? "אין סדנאות בטווח זה. ניתן להוסיף סדנה חדשה בכפתור הפלוס שלמעלה." : "אין שיעורים בטווח זה."}</p>
      ) : byDay.map(([k, list]) => (
        <section key={k} aria-labelledby={`d-${k}`}>
          <h2 className="day-title" id={`d-${k}`}>{formatDay(list[0].starts_at)}</h2>
          {list.map((s) => {
            const live = s.bookings.filter((b) => ACTIVE.includes(b.status));
            const wait = s.bookings.filter((b) => b.status === "waitlist").sort((a, b) => a.created_at.localeCompare(b.created_at));
            const late = s.bookings.filter((b) => b.status === "late_cancel");
            const past = new Date(s.starts_at).getTime() < Date.now();
            const cancelled = s.status === "cancelled";
            const low = !cancelled && !past && live.length < s.min_participants;
            return (
              <article key={s.id} className={`card${cancelled ? " class-card--cancelled" : ""}`} aria-labelledby={`s-${s.id}`}>
                <div className="class-top">
                  <span className="class-time">{formatTime(s.starts_at)}</span>
                  <span className={`badge ${cancelled ? "badge--cancelled" : low ? "badge--waitlist" : "badge--booked"}`}>
                    {cancelled ? "בוטל" : `${live.length}/${s.max_participants}`}
                  </span>
                </div>
                <h3 id={`s-${s.id}`} className="class-title">{s.title}</h3>
                {s.kind === "workshop" && <span className="tag">סדנה</span>}
                {s.kind === "workshop" && !s.workshop_id && !cancelled && <p className="deadline">אין לסדנה כרטיס בחנות, ולכן לא ניתן להירשם אליה. לקביעת מחיר: "עריכת הסדנה".</p>}
                {cancelled && s.cancel_reason && <p className="row-sub">סיבה: {s.cancel_reason}</p>}
                {low && <p className="deadline">חסרים {s.min_participants - live.length} למינימום · החלטה עד {formatDeadline(s.cancel_deadline)}</p>}

                {!cancelled && (live.length > 0 || wait.length > 0 || late.length > 0) && (
                  <ul className="roster" aria-label={`נרשמים ל${s.title}`}>
                    {[...live, ...late, ...wait].map((b) => (
                      <li key={b.id}>
                        <span>
                          <strong>{b.profile.full_name || "ללא שם"}</strong>
                          <span className="row-sub"> · {b.mode === "zoom" ? "זום" : "סטודיו"} · {STATUS_LABEL[b.status]}</span>
                        </span>
                        <span className="btn-row" style={{ marginTop: 0 }}>
                          {past && ACTIVE.includes(b.status) && (
                            <>
                              <button type="button" className="btn btn--ghost" aria-pressed={b.status === "attended"} onClick={() => attendance(b.id, true)}>הגיעה</button>
                              <button type="button" className="btn btn--ghost" aria-pressed={b.status === "no_show"} onClick={() => attendance(b.id, false)}>לא הגיעה</button>
                            </>
                          )}
                          {!past && (b.status === "booked" || b.status === "waitlist") && (
                            <button type="button" className="btn btn--ghost" onClick={() => removeBooking(b.id, b.profile.full_name)}>
                              הסרה<span className="visually-hidden"> של {b.profile.full_name}</span>
                            </button>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {!cancelled && live.length === 0 && wait.length === 0 && <p className="row-sub">{past ? "לא היו נרשמים." : "טרם התקבלו הרשמות."}</p>}

                {!cancelled && !past && (
                  <div className="btn-row">
                    {s.kind === "workshop" && (
                      <button type="button" className="btn btn--secondary" onClick={() => edit(s)}>
                        עריכת הסדנה<span className="visually-hidden"> {s.title} {formatTime(s.starts_at)}</span>
                      </button>
                    )}
                    <button type="button" className="btn btn--danger" onClick={() => { setReason(low ? "אין מספיק נרשמים" : ""); setCancelling(s); }}>
                      ביטול השיעור<span className="visually-hidden"> {s.title} {formatTime(s.starts_at)}</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </section>
      ))}

      <Sheet open={!!cancelling} onClose={() => !busy && setCancelling(null)} title="ביטול שיעור">
        {cancelling && (
          <div className="stack">
            <p><strong>{cancelling.title}</strong><br />{formatDay(cancelling.starts_at)}, {formatTime(cancelling.starts_at)}</p>
            <p className="notice notice--info">
              הכניסה תוחזר לכרטיסייה של כל הנרשמים, והשיעור יסומן אצלם כמבוטל.
            </p>
            <Field label="סיבה (תוצג לתלמידים ולתלמידות)">
              {({ id }) => <input id={id} className="input" value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
            <div className="btn-row">
              <button type="button" className="btn btn--danger" onClick={confirmCancel} disabled={busy}>{busy ? "רק רגע…" : "ביטול השיעור"}</button>
              <button type="button" className="btn btn--ghost" onClick={() => setCancelling(null)} disabled={busy}>חזרה</button>
            </div>
          </div>
        )}
      </Sheet>
      <SubPage open={settingsOpen} title="הגדרות שיעורים" onClose={() => setSettingsOpen(false)}>
        <div className="btn-row" style={{ marginTop: 0 }}>
          <button type="button" className="btn btn--secondary" onClick={generate}>פתיחת שיעורים לחודש הקרוב</button>
        </div>
        <p className="row-sub" style={{ margin: "8px 4px 0" }}>שיעורים קבועים נפתחים אוטומטית מדי לילה, לחודש קדימה.</p>

        <Collapse id="cls-single" title="עריכת שיעור בודד" meta={`${upcoming.length} קרובים`}>
          <div className="card">
            {upcoming.length === 0 ? <p className="empty">אין שיעורים קרובים.</p> : (
              <ul className="row-list">
                {upcoming.map((s) => (
                  <li key={s.id} className="row-head">
                    <span>
                      <strong>{formatDay(s.starts_at)} {formatTime(s.starts_at)}</strong>
                      <span className="row-sub" style={{ display: "block" }}>{s.title}{s.kind === "workshop" ? " · סדנה" : ""}</span>
                    </span>
                    <button type="button" className="btn btn--ghost" onClick={() => edit(s)}>
                      עריכה<span className="visually-hidden"> {s.title} {formatTime(s.starts_at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Collapse>
        <Templates onChanged={load} />
        <WaitlistSettings />
      </SubPage>
      <SessionEditor session={editing?.s ?? null} open={!!editing} onClose={() => setEditing(null)} onSaved={load}
        defaultKind="regular" />
      <WorkshopEditor sessionId={workshop?.sessionId ?? null} open={!!workshop} onClose={() => setWorkshop(null)} onSaved={load} />
    </main>
  );
}
