import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import {
  formatDate, formatDeadline, formatMoney, formatMonth, formatShortWhen, greetingText, METHOD_LABEL, timeAgo,
} from "../lib/format";
import type { ActivityItem, Dashboard, DashboardSession } from "../lib/types";
import { Collapse, Loading, SubPage } from "../components/ui";
import { PushCard } from "./PushCard";
import { openMembersWith } from "./Members";
import { PendingOrders } from "./PendingOrders";
import { PendingRefunds } from "./PendingRefunds";
import { BackupCard } from "./BackupCard";
import { SystemStatus } from "./SystemStatus";
import { takeReturnParam } from "../lib/returnParams";

export type AdminTab = "room" | "members" | "classes" | "shop";

type Detail = "week" | "revenue" | "expiring";

export function ControlRoom({ name, go }: { name: string; go: (t: AdminTab) => void }) {
  const [d, setD] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedShown, setFeedShown] = useState(10);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [auto, setAuto] = useState(true);
  const [keepBusy, setKeepBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  // חזרה מתשלום בדיקה
  const [testOrder] = useState(() => {
    const paid = takeReturnParam("paid");
    const fail = takeReturnParam("payfail");
    return paid ? { id: paid, ok: true } : fail ? { id: fail, ok: false } : null;
  });
  const [testState, setTestState] = useState<"waiting" | "paid" | "slow" | "failed" | null>(testOrder ? (testOrder.ok ? "waiting" : "failed") : null);

  useEffect(() => {
    if (!testOrder?.ok) return;
    let stop = false;
    const started = Date.now();
    const tick = async () => {
      if (stop) return;
      const st = await api.getOrderStatus(testOrder.id).catch(() => null);
      if (st === "paid") { setTestState("paid"); return; }
      if (Date.now() - started > 90_000) { setTestState("slow"); return; }
      window.setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
  }, [testOrder]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const dash = await api.getDashboard();
      setD(dash);
      // "קיום ללא מינימום" והאם הביטול האוטומטי פועל. אם זה נכשל, חדר הבקרה עדיין מוצג.
      try {
        const [kept, rules] = await Promise.all([api.getKeepOpen(dash.upcoming.map((s) => s.session_id)), api.getClassRules()]);
        setKeep(new Set(kept));
        setAuto(rules.auto);
      } catch { /* נשארים עם הערכים הקודמים */ }
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
    // רענון כל דקה, ובכל חזרה ללשונית
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, 60_000);
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [load]);

  async function toggleKeep(id: string, value: boolean) {
    setKeepBusy(id);
    try {
      await api.setKeepOpen(id, value);
      setKeep((prev) => { const next = new Set(prev); if (value) next.add(id); else next.delete(id); return next; });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setKeepBusy(null);
    }
  }

  if (error && !d)
    return (
      <main id="main" className="page">
        <p className="notice notice--error" role="alert">{error}</p>
        <button type="button" className="btn btn--primary btn--block" onClick={load}>לנסות שוב</button>
      </main>
    );
  if (!d) return <Loading label="חדר הבקרה בטעינה…" />;

  const now = Date.now();
  const low = d.upcoming.filter(
    (s) => s.status === "scheduled" && s.studio + s.zoom < s.min && new Date(s.cancel_deadline).getTime() > now,
  );
  // כרטיס נפרד רק כשיש מה לעשות עכשיו: ביטול אוטומטי פעיל ומועד הביטול ב-24 השעות הקרובות.
  // כל השאר מסוכם בשורה אחת שמובילה ל"השבוע הקרוב".
  const urgent = auto ? low.filter((s) => new Date(s.cancel_deadline).getTime() - now < 24 * 3_600_000) : [];
  const lowRest = low.length - urgent.length;
  const k = d.kpis;

  return (
    <main id="main" className="page">
      <div className="page-header">
        <h1>{greetingText(name)}</h1>
        <p>חדר הבקרה של הסטודיו</p>
      </div>

      {/* מספרים: כל קובייה היא כפתור. לחיצה ארוכה וגרירה משנה את הסדר */}
      <section aria-labelledby="kpis">
        <h2 id="kpis" className="visually-hidden">מספרים עיקריים</h2>
        <KpiGrid tiles={[
          { id: "members", value: String(k.active_members), label: "לקוחות", onClick: () => { openMembersWith("all"); go("members"); } },
          { id: "pending", value: String(k.pending_members), label: "ממתינות לאישור", alert: k.pending_members > 0, onClick: () => go("members") },
          { id: "week", value: String(k.classes_week), label: "שיעורים בשבוע הקרוב", onClick: () => setDetail("week") },
          { id: "revenue", value: formatMoney(k.revenue_month), label: "הכנסות החודש", onClick: () => setDetail("revenue") },
          { id: "expiring", value: String(d.expiring.length), label: "כרטיסיות שעומדות להסתיים", alert: d.expiring.length > 0, onClick: () => setDetail("expiring") },
          { id: "cards", value: String(k.active_cards), label: "כרטיסיות בתוקף", onClick: () => { openMembersWith("valid"); go("members"); } },
          { id: "visits", value: String(k.visits_month), label: "כניסות החודש", onClick: () => go("classes") },
        ]} />
      </section>

      {testState === "waiting" && <p className="notice notice--info" role="status">תשלום הבדיקה בוצע. ממתינים לאישור ממורנינג…</p>}
      {testState === "paid" && <p className="notice notice--ok" role="status">הבדיקה הצליחה: מורנינג אישרה את התשלום והפיקה מסמך. כעת ניתן להפעיל תשלום באפליקציה, בהגדרות.</p>}
      {testState === "slow" && <p className="notice notice--error" role="alert">התשלום בוצע, אך האישור ממורנינג לא התקבל בתוך דקה וחצי. מומלץ לוודא במורנינג שהמסמך הופק, ולעדכן את אופיר.</p>}
      {testState === "failed" && <p className="notice notice--error" role="alert">תשלום הבדיקה לא הושלם.</p>}

      {/* דברים שדורשים תשומת לב */}
      {(low.length > 0 || d.pending.length > 0) && (
        <section aria-labelledby="attn">
          <h2 id="attn" className="visually-hidden">דורש תשומת לב</h2>
          <ul className="alert-list">
            {urgent.map((s) => {
              const kept = keep.has(s.session_id);
              const n = s.studio + s.zoom;
              return (
                <li key={s.session_id} className="alert-item">
                  <span>
                    <strong>{formatShortWhen(s.starts_at)}, {s.title}: נרשמו {n} מתוך מינימום {s.min}</strong>
                    {kept
                      ? "השיעור יתקיים גם ללא מינימום נרשמים."
                      : auto
                        ? <>אם לא יירשמו {s.min} עד {formatDeadline(s.cancel_deadline)}, השיעור יבוטל אוטומטית.</>
                        : <>מועד הביטול: {formatDeadline(s.cancel_deadline)}. הביטול האוטומטי מושבת.</>}
                    {(auto || kept) && (
                      <button type="button" className="alert-link" disabled={keepBusy === s.session_id} onClick={() => toggleKeep(s.session_id, !kept)}>
                        {kept ? "החזרת הביטול האוטומטי" : "קיום ללא מינימום"}
                        <span className="visually-hidden"> את {s.title}, {formatShortWhen(s.starts_at)}</span>
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
            {lowRest > 0 && (
              <li className="alert-item alert-item--info">
                <span>
                  <strong>{lowRest === 1 ? "שיעור אחד" : `${lowRest} שיעורים`} בשבוע הקרוב {urgent.length ? "עוד " : ""}מתחת למינימום</strong>
                  {auto ? "יבוטלו אוטומטית אם לא יירשמו מספיק משתתפים עד מועד הביטול." : "הביטול האוטומטי מושבת, ולכן הם יתקיימו."}
                  <button type="button" className="alert-link" onClick={() => setDetail("week")}>לפירוט השבוע הקרוב</button>
                </span>
              </li>
            )}
            {d.pending.length > 0 && (
              <li className="alert-item alert-item--info">
                <span>
                  <strong>{d.pending.length === 1 ? "בקשת הצטרפות אחת ממתינה לאישור" : `${d.pending.length} בקשות הצטרפות ממתינות לאישור`}</strong>
                  <button type="button" className="link-btn" style={{ background: "none", border: 0, padding: 0, color: "var(--primary)", font: "inherit", fontWeight: 600, cursor: "pointer", minHeight: 44 }} onClick={() => go("members")}>
                    למעבר לאישור
                  </button>
                </span>
              </li>
            )}
          </ul>
        </section>
      )}

      <PendingRefunds onChanged={load} />
      <PendingOrders onChanged={load} />

      {/* פעילות */}
      <Collapse id="cr-act" title="פעילות אחרונה" meta={d.activity.length ? `${d.activity.length} אחרונות` : undefined}>
        <div className="card">
          {d.activity.length === 0 ? (
            <p className="empty">טרם נרשמה פעילות.</p>
          ) : (
            <>
              <ul className="feed">{d.activity.slice(0, feedShown).map((a, i) => <FeedItem key={i} a={a} />)}</ul>
              {d.activity.length > feedShown && (
                <button type="button" className="btn btn--ghost btn--block" onClick={() => setFeedShown((n) => n + 10)}>
                  עוד {Math.min(10, d.activity.length - feedShown)}
                </button>
              )}
            </>
          )}
        </div>
      </Collapse>
      <SubPage open={detail === "week"} title="השבוע הקרוב" onClose={() => setDetail(null)}>
        <div className="card">
          {d.upcoming.length === 0 ? (
            <p className="empty">אין שיעורים בשבוע הקרוב.</p>
          ) : (
            <ul className="row-list">{d.upcoming.map((s) => (
              <WeekRow key={s.session_id} s={s} auto={auto} kept={keep.has(s.session_id)} busy={keepBusy === s.session_id}
                onKeep={(v) => toggleKeep(s.session_id, v)} />
            ))}</ul>
          )}
        </div>
        <button type="button" className="btn btn--secondary btn--block" onClick={() => { setDetail(null); go("classes"); }}>לכל השיעורים</button>
      </SubPage>

      <SubPage open={detail === "revenue"} title="הכנסות" onClose={() => setDetail(null)}>
        <div className="card">
          <RevenueBars months={d.revenue_months} />
          {d.revenue_by_method.length > 0 && (
            <>
              <h2 className="section-heading" style={{ marginTop: 20 }}>החודש לפי אמצעי תשלום</h2>
              <ul className="row-list">
                {d.revenue_by_method.map((m) => (
                  <li key={m.method} className="row-head">
                    <span>{METHOD_LABEL[m.method] ?? m.method}</span>
                    <span>{formatMoney(m.total)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </SubPage>

      <SubPage open={detail === "expiring"} title="כרטיסיות שעומדות להסתיים" onClose={() => setDetail(null)}>
        <div className="card">
          {d.expiring.length === 0 ? (
            <p className="empty">אין כרגע כרטיסיות שעומדות להסתיים.</p>
          ) : (
            <ul className="row-list">
              {d.expiring.map((e) => (
                <li key={e.entitlement_id}>
                  <div className="row-head">
                    <span className="member-name">{e.full_name || "ללא שם"}</span>
                    {e.phone && <a href={`tel:${e.phone}`} aria-label={`התקשרות אל ${e.full_name}`}>{e.phone}</a>}
                  </div>
                  <p className="row-sub">
                    {e.title} · {e.entries_left === null ? "ללא הגבלה" : e.entries_left === 1 ? "כניסה אחרונה" : `${e.entries_left} כניסות`} · עד {formatDate(e.valid_until)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SubPage>

      <PushCard />

      <SystemStatus />

      <BackupCard />

      <button type="button" className="btn btn--ghost btn--block" style={{ marginTop: "2rem" }} onClick={() => api.signOut()}>
        יציאה מהחשבון
      </button>
    </main>
  );
}

interface Tile { id: string; value: string; label: string; alert?: boolean; onClick: () => void }

const ORDER_KEY = "kpi-order";

function loadOrder(ids: string[]): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]") as string[];
    const known = saved.filter((x) => ids.includes(x));
    return [...known, ...ids.filter((x) => !known.includes(x))];
  } catch {
    return ids;
  }
}

/** קוביות המספרים. לחיצה פותחת; לחיצה ארוכה וגרירה מזיזה את הקובייה. */
function KpiGrid({ tiles }: { tiles: Tile[] }) {
  const ids = tiles.map((t) => t.id);
  const [order, setOrder] = useState<string[]>(() => loadOrder(ids));
  const [dragging, setDragging] = useState<string | null>(null);
  const drag = useRef<{ id: string; x: number; y: number; timer: number; active: boolean; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  // בזמן גרירה המסך לא גולל
  useEffect(() => {
    const stop = (e: TouchEvent) => { if (drag.current?.active) e.preventDefault(); };
    document.addEventListener("touchmove", stop, { passive: false });
    return () => document.removeEventListener("touchmove", stop);
  }, []);

  const byId = new Map(tiles.map((t) => [t.id, t]));
  const shown = order.filter((id) => byId.has(id));

  function down(e: PointerEvent, id: string) {
    if (e.button !== 0) return;
    const timer = window.setTimeout(() => {
      if (!drag.current) return;
      drag.current.active = true;
      setDragging(id);
      navigator.vibrate?.(15);
    }, 450);
    drag.current = { id, x: e.clientX, y: e.clientY, timer, active: false, moved: false };
  }

  function move(e: PointerEvent) {
    const g = drag.current;
    if (!g) return;
    if (!g.active) {
      if (Math.abs(e.clientX - g.x) + Math.abs(e.clientY - g.y) > 10) { window.clearTimeout(g.timer); drag.current = null; }
      return;
    }
    const over = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-kpi]");
    const target = over?.dataset.kpi;
    if (!target || target === g.id) return;
    g.moved = true;
    setOrder((prev) => {
      const next = prev.filter((x) => x !== g.id);
      next.splice(next.indexOf(target), 0, g.id);
      return next;
    });
  }

  function up() {
    const g = drag.current;
    if (!g) return;
    window.clearTimeout(g.timer);
    if (g.active) {
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 400);
      setDragging(null);
      setOrder((o) => { try { localStorage.setItem(ORDER_KEY, JSON.stringify(o)); } catch { /* אין אחסון */ } return o; });
    }
    drag.current = null;
  }

  return (
    <>
      <div className={`kpi-grid${dragging ? " is-sorting" : ""}`} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {shown.map((id) => {
          const t = byId.get(id)!;
          return (
            <button
              key={id}
              type="button"
              data-kpi={id}
              className={`kpi kpi--btn${t.alert ? " kpi--alert" : ""}${dragging === id ? " is-dragging" : ""}`}
              onPointerDown={(e) => down(e, id)}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => {
                if (suppressClick.current) { suppressClick.current = false; return; }
                t.onClick();
              }}
            >
              <span className="kpi-value">{t.value}</span>
              <span className="kpi-label">{t.label}</span>
              <svg className="kpi-go" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 4L6 8l4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          );
        })}
      </div>
      <p className="kpi-hint">{dragging ? "יש לגרור למקום החדש ולשחרר" : "לחיצה ארוכה וגרירה משנות את סדר הקוביות"}</p>
    </>
  );
}

function WeekRow({ s, auto, kept, busy, onKeep }: {
  s: DashboardSession; auto: boolean; kept: boolean; busy: boolean; onKeep: (keep: boolean) => void;
}) {
  const total = s.studio + s.zoom;
  const cancelled = s.status === "cancelled";
  const pct = Math.min(100, Math.round((s.studio / s.max) * 100));
  const minPct = Math.min(100, Math.round((s.min / s.max) * 100));
  const lowNow = !cancelled && total < s.min;
  return (
    <li>
      <div className="row-head">
        <span><strong>{formatShortWhen(s.starts_at)}</strong> · {s.title}</span>
        <span className="row-sub">
          {cancelled ? "בוטל" : `${s.studio}/${s.max}${s.zoom ? ` + ${s.zoom} בזום` : ""}`}
        </span>
      </div>
      {!cancelled && (
        <>
          <div className="fill" role="img" aria-label={`${s.studio} מתוך ${s.max} מקומות בסטודיו, מינימום ${s.min}`}>
            <span className={`fill-bar${lowNow ? " fill-bar--low" : ""}`} style={{ width: `${pct}%` }} />
            <span className="fill-min" style={{ insetInlineStart: `${minPct}%` }} />
          </div>
          {(lowNow || s.waitlist > 0) && (
            <p className="row-sub">
              {lowNow && `חסרים ${s.min - total} למינימום`}
              {lowNow && s.waitlist > 0 && " · "}
              {s.waitlist > 0 && `${s.waitlist} ברשימת המתנה`}
            </p>
          )}
          {lowNow && (auto || kept) && new Date(s.cancel_deadline).getTime() > Date.now() && (
            <p className="row-sub" style={{ margin: 0 }}>
              {kept ? "יתקיים גם ללא מינימום נרשמים. " : `יבוטל אוטומטית אם לא יירשמו עד ${formatDeadline(s.cancel_deadline)}. `}
              <button type="button" className="alert-link" disabled={busy} onClick={() => onKeep(!kept)}>
                {kept ? "החזרת הביטול האוטומטי" : "קיום ללא מינימום"}
                <span className="visually-hidden"> את {s.title}, {formatShortWhen(s.starts_at)}</span>
              </button>
            </p>
          )}
        </>
      )}
    </li>
  );
}

function RevenueBars({ months }: { months: { month: string; total: number }[] }) {
  const max = Math.max(1, ...months.map((m) => m.total));
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="row-sub">הכנסות לפי חודש, בחצי השנה האחרונה</figcaption>
      <div className="bars" role="list">
        {months.map((m, i) => (
          <div key={m.month} role="listitem" className={`bar${i === months.length - 1 ? " bar--current" : ""}`}
               aria-label={`${formatMonth(m.month)}: ${formatMoney(m.total)}`}>
            <span className="bar-val" aria-hidden="true">{m.total ? formatMoney(m.total) : "–"}</span>
            <span className="bar-col" style={{ height: `${Math.round((m.total / max) * 100)}%` }} aria-hidden="true" />
            <span className="bar-label" aria-hidden="true">{formatMonth(m.month)}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

function FeedItem({ a }: { a: ActivityItem }) {
  let text: string;
  let dot = "";
  switch (a.kind) {
    case "booked": text = `${a.who}: הרשמה ל${a.what}, ${formatShortWhen(a.when)}${a.mode === "zoom" ? " (זום)" : ""}`; break;
    case "waitlist": text = `${a.who}: רשימת המתנה ל${a.what}, ${formatShortWhen(a.when)}`; break;
    case "cancelled": text = `${a.who}: ביטול ${a.what}, ${formatShortWhen(a.when)}`; dot = " feed-dot--cancel"; break;
    case "late_cancel": text = `${a.who}: ביטול מאוחר ${a.what}, ${formatShortWhen(a.when)} (הכניסה נוכתה)`; dot = " feed-dot--cancel"; break;
    case "payment": text = `${a.who}: תשלום ${formatMoney(a.amount)} ב${METHOD_LABEL[a.method] ?? a.method}${a.what ? ` · ${a.what}` : ""}`; dot = " feed-dot--pay"; break;
    case "joined": text = `הצטרפות חדשה: ${a.who || "ללא שם"}`; break;
  }
  return (
    <li>
      <span className={`feed-dot${dot}`} aria-hidden="true" />
      <span>
        {text}
        <br />
        <span className="feed-time">{timeAgo(a.at)}</span>
      </span>
    </li>
  );
}
