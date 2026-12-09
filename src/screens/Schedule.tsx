import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode, type TransitionEvent } from "react";
import { api } from "../lib/api";
import { errorCode, errorMessage } from "../lib/errors";
import { dayKey, formatDay, formatDdMm, formatDeadline, formatTime, formatWeekday } from "../lib/format";
import type { AttendMode, BuyTarget, Entitlement, OpenWorkshop, ScheduleItem } from "../lib/types";
import { lastEntryCard } from "../lib/cards";
import { RenewSheet } from "../components/RenewSheet";
import { Loading, Sheet, useToast } from "../components/ui";
import { OfferBox } from "../components/OfferBox";
import { WsDays, WsPrices } from "../components/WorkshopInfo";

const DAYS_AHEAD = 30; // אפשר להירשם עד חודש מראש

/** מפתח יום (YYYY-MM-DD) פלוס מספר ימים */
function addDays(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const stripWeekday = new Intl.DateTimeFormat("he-IL", { weekday: "long", timeZone: "UTC" });
const rangeDay = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", timeZone: "UTC" });

type Pending = { item: ScheduleItem; action: "book"; mode: AttendMode } | { item: ScheduleItem; action: "cancel" };

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(new Date()));
  return h < 5 ? "לילה טוב" : h < 12 ? "בוקר טוב" : h < 17 ? "צהריים טובים" : h < 21 ? "ערב טוב" : "לילה טוב";
}

export function Schedule({ onChanged, balance, name, onBuy }: { onChanged?: () => void; balance?: ReactNode; name?: string; onBuy?: (target?: BuyTarget) => void }) {
  const toast = useToast();
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [workshops, setWorkshops] = useState<OpenWorkshop[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [needsCard, setNeedsCard] = useState(false);
  const [autoEnroll, setAutoEnroll] = useState(false);
  // הכניסה האחרונה: נבדק כשנפתח אישור ההרשמה, ואחרי ההרשמה מוצע חידוש
  const [lastCard, setLastCard] = useState<Entitlement | null>(null);
  const [renewCard, setRenewCard] = useState<Entitlement | null>(null);
  const [week, setWeek] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  const today = useMemo(() => dayKey(new Date().toISOString()), []);
  // שבועות מיום ראשון עד שבת; הראשון מתחיל בשבוע הנוכחי
  const weeks = useMemo(() => {
    const start = addDays(today, -new Date(`${today}T12:00:00Z`).getUTCDay());
    const last = addDays(today, DAYS_AHEAD);
    const out: string[][] = [];
    for (let w = start; w <= last; w = addDays(w, 7)) {
      out.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)).filter((k) => k >= today && k <= last));
    }
    return out;
  }, [today]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const to = new Date(Date.now() + (DAYS_AHEAD + 1) * 86_400_000);
      const [list, ws] = await Promise.all([api.getSchedule(new Date(), to), api.getOpenWorkshops().catch(() => [] as OpenWorkshop[])]);
      setItems(list);
      setWorkshops(ws);
    } catch (e) {
      setLoadError(errorMessage(e));
      setItems([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.getAnnouncement()
      .then((a) => setNote(a.on !== false && a.text && (!a.until || a.until >= dayKey(new Date().toISOString())) ? a.text : null))
      .catch(() => {});
  }, []);

  // יום של סדנה ← הסדנה, כדי שכפתור הרכישה יפתח את הכרטיסים שלה
  const workshopOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of workshops) for (const d of w.days) m.set(d.session_id, w.id);
    return m;
  }, [workshops]);
  const buyTicket = (sessionId: string) => {
    const w = workshopOf.get(sessionId);
    // גם אם רשימת הסדנאות לא נטענה: רק כרטיסי סדנה, אף פעם לא כל החנות
    onBuy?.({ workshop: w ?? "" });
  };

  const byDay = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>();
    for (const it of items ?? []) {
      const k = dayKey(it.starts_at);
      map.set(k, [...(map.get(k) ?? []), it]);
    }
    return map;
  }, [items]);

  const daysOf = (i: number) => (weeks[i] ?? []).filter((k) => byDay.has(k));

  // מעבר בין שבועות בהחלקה: השבוע הנוכחי זז עם האצבע, והשבוע הסמוך כבר נראה מתחתיו.
  // החלקה שמאלה: השבוע הבא; ימינה: הקודם. גם "הבא" ו"הקודם" עוברים באותה הנפשה.
  const [dx, setDx] = useState(0);
  const [anim, setAnim] = useState(false);
  const [under, setUnder] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<HTMLSpanElement>(null);
  const target = useRef<number | null>(null);
  const gesture = useRef<{ x: number; y: number; lock: "h" | null; lastX: number; lastT: number; v: number } | null>(null);
  const swallowClick = useRef(false);
  const reduceMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const exists = (i: number) => i >= 0 && i < weeks.length;

  const goWeek = (to: number) => {
    if (!exists(to) || anim) return;
    if (reduceMotion()) { setWeek(to); return; }
    const w = stageRef.current?.offsetWidth ?? 360;
    target.current = to;
    setAnim(true); // חוסם לחיצה כפולה
    setUnder(to);  // קודם מציבים את השבוע הבא ואת התאריכים שלו בנקודת ההתחלה, ורק בפריים הבא מזיזים
    requestAnimationFrame(() => requestAnimationFrame(() => setDx(to > week ? -w : w)));
  };
  const snapBack = () => { target.current = null; setAnim(true); setDx(0); };
  const onSlideEnd = (e: TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (target.current !== null) setWeek(target.current);
    target.current = null;
    setAnim(false); setDx(0); setUnder(null);
  };
  const onDown = (e: RPointerEvent) => {
    swallowClick.current = false; // לחיצה רגילה אחרי החלקה קודמת לא נבלעת
    if (anim || (e.pointerType === "mouse" && e.button !== 0)) return;
    gesture.current = { x: e.clientX, y: e.clientY, lock: null, lastX: e.clientX, lastT: e.timeStamp, v: 0 };
  };
  const onMove = (e: RPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const mx = e.clientX - g.x, my = e.clientY - g.y;
    if (!g.lock) {
      if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
      if (Math.abs(mx) < Math.abs(my) * 1.2) { gesture.current = null; return; } // גלילה רגילה למטה ולמעלה
      g.lock = "h";
      stageRef.current?.setPointerCapture(e.pointerId);
      window.getSelection()?.removeAllRanges();
    }
    const dt = e.timeStamp - g.lastT;
    if (dt > 0) g.v = (e.clientX - g.lastX) / dt;
    g.lastX = e.clientX; g.lastT = e.timeStamp;
    const to = mx < 0 ? week + 1 : week - 1;
    setUnder(exists(to) ? to : null);
    setAnim(false);
    setDx(exists(to) ? mx : mx * 0.25); // בקצה: התנגדות קלה, בלי עמוד מתחת
  };
  const onUp = (e: RPointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.lock) return;
    swallowClick.current = true;
    const mx = e.clientX - g.x;
    const w = stageRef.current?.offsetWidth ?? 360;
    const to = mx < 0 ? week + 1 : week - 1;
    if (exists(to) && (Math.abs(mx) > w * 0.25 || (Math.abs(g.v) > 0.5 && Math.sign(g.v) === Math.sign(mx)))) {
      target.current = to; setAnim(true); setDx(mx < 0 ? -w : w);
    } else snapBack();
  };
  const onCancel = () => { if (gesture.current?.lock) snapBack(); gesture.current = null; };
  const progress = Math.min(1, Math.abs(dx) / (stageRef.current?.offsetWidth || 360));
  // השיעור הבא שעוד לא התחיל מקבל את הפוקוס
  const focusId = useMemo(
    () => (items ?? []).find((it) => it.status !== "cancelled" && new Date(it.starts_at).getTime() > Date.now())?.session_id ?? null,
    [items],
  );
  const weekTitle = week === 0 ? "השיעורים השבוע" : week === 1 ? "השיעורים בשבוע הבא" : "השיעורים בהמשך";
  // טווח קצר: "8–12 בדצמבר", ובין חודשים "27.12–2.1" (כדי שלא יידרס בין הכפתורים)
  const rangeOf = (i: number) => {
    const days = weeks[i];
    if (!days?.length) return "";
    const a = new Date(`${days[0]}T12:00:00Z`);
    const b = new Date(`${days[days.length - 1]}T12:00:00Z`);
    if (days.length === 1) return rangeDay.format(a);
    return a.getUTCMonth() === b.getUTCMonth()
      ? `${a.getUTCDate()}–${rangeDay.format(b)}`
      : `\u2066${a.getUTCDate()}.${a.getUTCMonth() + 1}–${b.getUTCDate()}.${b.getUTCMonth() + 1}\u2069`;
  };
  // שורת השבוע זזה יחד עם ההחלקה: אותה התקדמות ואותו תזמון כמו העמוד
  const stageW = stageRef.current?.offsetWidth || 360;
  // התאריכים זזים כרצועה ברוחב התווית: היוצא יוצא לגמרי לפני שהנכנס מגיע, בלי חפיפה
  const labelW = rangeRef.current?.offsetWidth || 140;
  const toNext = under !== null && under > week;
  const curShift = (dx / stageW) * labelW;
  const nextShift = curShift + (toNext ? labelW : -labelW);
  const curOpacity = Math.max(0, 1 - progress * 2);
  const nextOpacity = Math.max(0, progress * 2 - 1);
  const pillPos = week + (under !== null ? (under - week) * progress : 0);

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setActionError(null);
    setNeedsCard(false);
    try {
      if (pending.action === "book") {
        const res = await api.bookClass(pending.item.session_id, pending.mode, autoEnroll);
        if (res.status === "booked" && lastCard) setRenewCard(lastCard);
        toast(
          res.status === "waitlist"
            ? autoEnroll
              ? "נרשמת לרשימת ההמתנה. כשיתפנה מקום, ההרשמה תושלם אוטומטית."
              : "נרשמת לרשימת ההמתנה. כשיתפנה מקום, תישלח אלייך הודעה."
            : pending.mode === "zoom" ? `ההרשמה ל${pending.item.title} בזום התקבלה.` : "המקום שלך שמור.",
        );
      } else {
        const res = await api.cancelBooking(pending.item.my_booking_id!);
        toast(res.refunded ? "ההרשמה בוטלה, והכניסה חזרה לכרטיסייה." : "ההרשמה בוטלה.");
      }
      setPending(null);
      await load();
      onChanged?.();
    } catch (e) {
      const code = errorCode(e);
      if (code === "no_entitlement" || code === "workshop_ticket_required") {
        setNeedsCard(true);
        setActionError(
          code === "workshop_ticket_required"
            ? "הכניסה לשיעור זה היא בכרטיס ייעודי."
            : pending.action === "book" && pending.mode === "zoom"
              ? "אין כרגע כרטיסייה בתוקף לשיעורי זום."
              : "אין כרגע כרטיסייה בתוקף לשיעור זה.",
        );
      } else {
        setActionError(errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  }

  const rel = (k: string) => (k === today ? "היום" : k === addDays(today, 1) ? "מחר" : null);
  const book = (it: ScheduleItem, mode: AttendMode) => {
    setActionError(null); setNeedsCard(false); setAutoEnroll(false); setLastCard(null);
    setPending({ item: it, action: "book", mode });
    if (it.kind !== "workshop") {
      api.getMyEntitlements().then((ents) => setLastCard(lastEntryCard(ents, mode))).catch(() => {});
    }
  };

  const renderWeek = (i: number) => {
    const days = daysOf(i);
    if (days.length === 0) return (!loadError && <p className="empty">{(items ?? []).length === 0 ? "אין שיעורים פתוחים בחודש הקרוב." : "אין שיעורים בשבוע הזה."}</p>) || null;
    return (
      <ol className="week">
          {days.map((k) => {
            const d = new Date(`${k}T12:00:00Z`);
            return (
              <li key={k} className={`week-day${k === today ? " is-today" : ""}`}>
                <h2 className="week-day-name">
                  {rel(k) ?? stripWeekday.format(d)}
                  <span className="week-day-date">{rel(k) ? `${stripWeekday.format(d)}, ` : ""}{rangeDay.format(d)}</span>
                </h2>
                {byDay.get(k)!.map((it) => (
                  <RoomCard
                    key={it.session_id}
                    item={it}
                    focus={it.session_id === focusId}
                    onBook={(mode) => book(it, mode)}
                    onBuyTicket={() => buyTicket(it.session_id)}
                    onCancel={() => { setActionError(null); setPending({ item: it, action: "cancel" }); }}
                    onChanged={() => { load(); onChanged?.(); }}
                  />
                ))}
              </li>
            );
          })}
        </ol>
    );
  };

  return (
    <main id="main" className="page page--schedule">
      <header className="hello">
        <div>
          <p className="hello-date">{greeting()}{name ? `, ${name.trim().split(/\s+/)[0]}` : ""}</p>
          <h1 aria-live="polite">{weekTitle}</h1>
        </div>
        {balance}
      </header>

      {/* סרגל שבועות אחד, תמיד ראשון מעל התוכן: "הבא" מימין עם חץ ימינה, "הקודם" משמאל עם חץ שמאלה, והטווח באמצע */}
      <nav className={`week-nav${anim ? " is-anim" : ""}`} aria-label="מעבר בין שבועות">
        <button type="button" className="week-btn week-btn--next" onClick={() => goWeek(week + 1)} disabled={week >= weeks.length - 1}>
          <Arrow dir="right" /> הבא
        </button>
        <div className="week-mid">
          <span className="week-range" ref={rangeRef}>
            <span className="week-range-txt" aria-live="polite"
              style={dx ? { transform: `translateX(${curShift}px)`, opacity: curOpacity } : undefined}>{rangeOf(week)}</span>
            {under !== null && (
              <span className="week-range-txt" aria-hidden="true"
                style={{ transform: `translateX(${nextShift}px)`, opacity: nextOpacity }}>{rangeOf(under)}</span>
            )}
          </span>
          {weeks.length > 1 && (
            <span className="week-dots" role="img" aria-label={`שבוע ${week + 1} מתוך ${weeks.length}`}>
              {weeks.map((_, i) => <span key={i} className="week-dot" />)}
              <span className="week-pill" style={{ "--pos": pillPos } as CSSProperties} />
            </span>
          )}
        </div>
        <button type="button" className="week-btn week-btn--prev" onClick={() => goWeek(week - 1)} disabled={week === 0}>
          הקודם <Arrow dir="left" />
        </button>
      </nav>

      {note && (
        <aside className="announcement" aria-label="הודעה מליאור">
          <span>
            <span className="announcement-from">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4.5 19.5C4.5 11 10 5 19.5 4.5 19 14 13 19.5 4.5 19.5z" /><path d="M4.5 19.5L13 11" />
              </svg>
              הודעה מליאור
            </span>
            <span className="announcement-text">{note}</span>
          </span>
        </aside>
      )}

      {workshops.map((w) => <WorkshopSpotlight key={w.id} w={w} onBuy={() => onBuy?.({ workshop: w.id })} />)}


      {loadError && (
        <div className="notice notice--error" role="alert">
          {loadError}{" "}
          <button type="button" className="btn btn--secondary" onClick={load}>לנסות שוב</button>
        </div>
      )}

      {items === null ? (
        <Loading label="השיעורים בטעינה…" />
      ) : (
        <div
          className={`week-stage${dx !== 0 || anim ? " is-moving" : ""}`}
          ref={stageRef}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}
          onClickCapture={(e) => { if (swallowClick.current) { e.preventDefault(); e.stopPropagation(); swallowClick.current = false; } }}
        >
          {under !== null && (
            <div className="week-page week-page--under" aria-hidden="true" inert
              style={{ "--p": progress } as CSSProperties}>
              {renderWeek(under)}
            </div>
          )}
          <div className={`week-page week-page--top${anim ? " is-anim" : ""}`} onTransitionEnd={onSlideEnd}
            style={dx ? { transform: `translateX(${dx}px)` } : undefined}>
            {renderWeek(week)}
          </div>
        </div>
      )}

      <Sheet
        open={!!pending}
        onClose={() => !busy && setPending(null)}
        title={
          !pending ? "" : pending.action === "cancel"
            ? pending.item.my_status === "waitlist" ? "יציאה מרשימת ההמתנה" : "ביטול הרשמה"
            : isFull(pending.item) && pending.mode === "studio" ? "הצטרפות לרשימת ההמתנה" : "הרשמה לשיעור"
        }
      >
        {pending && <ConfirmBody pending={pending} />}
        {pending?.action === "book" && lastCard && !(pending.mode === "studio" && isFull(pending.item)) && (
          <p className="notice notice--info" style={{ marginTop: ".75rem" }}>זו הכניסה האחרונה בכרטיסייה. לאחר ההרשמה ניתן יהיה לחדש אותה.</p>
        )}
        {pending?.action === "book" && pending.mode === "studio" && isFull(pending.item) && (
          <label className="checkbox-line" style={{ marginTop: ".75rem" }}>
            <input type="checkbox" checked={autoEnroll} onChange={(e) => setAutoEnroll(e.target.checked)} />
            <span>
              הרשמה אוטומטית כשמתפנה מקום
              <span className="row-sub" style={{ display: "block" }}>
                ההרשמה תושלם מיד, והכניסה תנוכה מהכרטיסייה גם אם הדבר קורה סמוך לשיעור.
              </span>
            </span>
          </label>
        )}
        {actionError && (
          <div className="notice notice--error" role="alert">
            <p style={{ margin: 0 }}>{actionError}</p>
            {needsCard && onBuy && (
              <button type="button" className="btn btn--secondary btn--block" style={{ marginTop: 12 }}
                onClick={() => {
                  const p = pending; setPending(null); setNeedsCard(false); setActionError(null);
                  if (p?.item.kind === "workshop") buyTicket(p.item.session_id);
                  else onBuy(p?.action === "book" ? p.mode : undefined);
                }}>
                לרכישה
              </button>
            )}
          </div>
        )}
        <div className="btn-row">
          <button
            type="button"
            className={`btn ${pending?.action === "cancel" ? "btn--danger" : "btn--primary"}`}
            onClick={confirm}
            disabled={busy}
          >
            {busy ? "רק רגע…"
              : pending?.action === "cancel"
                ? pending.item.my_status === "waitlist" ? "יציאה מהרשימה" : "ביטול ההרשמה"
                : pending && isFull(pending.item) && pending.mode === "studio" ? "הצטרפות לרשימה" : "הרשמה"}
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setPending(null)} disabled={busy}>
            חזרה
          </button>
        </div>
      </Sheet>
      <RenewSheet card={renewCard} onClose={() => setRenewCard(null)} onOther={() => onBuy?.(renewCard?.mode)} />
    </main>
  );
}

// השרת לא שולח למתאמנים מספרים: booked_studio שווה למקסימום רק כשהשיעור מלא
const isFull = (it: ScheduleItem) => it.booked_studio + (it.held_studio ?? 0) >= it.max_participants;
const deadlinePassed = (it: ScheduleItem) => new Date(it.cancel_deadline).getTime() < Date.now();
const endTime = (it: ScheduleItem) => formatTime(new Date(new Date(it.starts_at).getTime() + it.duration_min * 60_000).toISOString());

function ConfirmBody({ pending }: { pending: Pending }) {
  const it = pending.item;
  const head = (
    <div className="confirm-head">
      <p className="confirm-title">{it.title}{pending.action === "book" && pending.mode === "zoom" ? " בזום" : ""}</p>
      <p className="confirm-when">{formatDay(it.starts_at)}, {formatTime(it.starts_at)}–{endTime(it)}</p>
    </div>
  );
  if (pending.action === "cancel") {
    if (it.my_status === "waitlist") return <>{head}<p className="quiet">היציאה מהרשימה אינה משפיעה על הכרטיסייה.</p></>;
    return (
      <>
        {head}
        <p className="quiet">
          {deadlinePassed(it)
            ? "מועד הביטול ללא חיוב חלף, ולכן הכניסה לא תוחזר לכרטיסייה."
            : "הכניסה תוחזר לכרטיסייה."}
        </p>
      </>
    );
  }
  if (pending.mode === "studio" && isFull(it)) {
    return (
      <>
        {head}
        <p>השיעור מלא. כשמתפנה מקום, הממתינים בתור מקבלים הודעה לפי הסדר, עם זמן מוגבל להירשם.</p>
        <p className="quiet">כדי לא להחמיץ, מומלץ להפעיל התראות בלשונית "הכרטיסייה".</p>
      </>
    );
  }
  return (
    <>
      {head}
      <p className="quiet">
        {deadlinePassed(it) ? "מועד הביטול ללא חיוב חלף." : <>ביטול ללא חיוב עד {formatDeadline(it.cancel_deadline)}.</>}
      </p>
    </>
  );
}

/** שיעור אחד: שורה כמו שמיכה מקופלת. שעה, שם ופעולה אחת. מתאמנים לא רואים כמה נרשמו. */
function RoomCard({ item: it, focus, onBook, onBuyTicket, onCancel, onChanged }: {
  item: ScheduleItem; focus: boolean; onBook: (m: AttendMode) => void; onBuyTicket: () => void; onCancel: () => void; onChanged: () => void;
}) {
  const workshop = it.kind === "workshop";
  const cancelled = it.status === "cancelled";
  const offer = it.my_status === "waitlist" && it.my_offer_expires_at && it.my_booking_id;
  const mine = it.my_status;
  const full = isFull(it);
  const canPick = !cancelled && !mine;
  const titleId = `c-${it.session_id}`;
  const state = cancelled ? "השיעור בוטל"
    : mine === "booked" ? (it.my_mode === "zoom" ? "ההרשמה שלך בזום" : "המקום שלך שמור")
    : mine === "waitlist" ? "ברשימת ההמתנה"
    : mine === "late_cancel" ? "ההרשמה בוטלה לאחר מועד הביטול"
    : full ? "השיעור מלא" : null;

  return (
    <article
      className={`fold${workshop && !cancelled ? " fold--workshop" : ""}${focus && !cancelled ? " is-focus" : ""}${cancelled ? " is-cancelled" : ""}${mine === "booked" ? " is-booked" : ""}`}
      aria-labelledby={titleId}
    >
      <div className="fold-row">
        <p className="fold-time">{formatTime(it.starts_at)}</p>
        <div className="fold-text">
          <h3 className="fold-title" id={titleId}>{it.title}</h3>
          <p className="fold-meta">{workshop
            ? <><span className="tag--workshop">סדנה</span> · עד {formatTime(new Date(new Date(it.starts_at).getTime() + it.duration_min * 60000).toISOString())}</>
            : `${it.duration_min} דק׳`}{state ? <> · <span className="fold-state">{state}</span></> : null}</p>
        </div>
        {canPick && workshop && !full && (
          <button type="button" className="fold-btn" onClick={onBuyTicket}>
            לרכישה<span className="visually-hidden"> של כרטיס ל{it.title}, {formatTime(it.starts_at)}</span>
          </button>
        )}
        {canPick && !(workshop && !full) && (
          <button type="button" className={`fold-btn${full ? " is-quiet" : ""}`} onClick={() => onBook("studio")}>
            {full ? "להמתנה" : "הרשמה"}
            <span className="visually-hidden"> {full ? "לרשימת ההמתנה של" : "ל"}{it.title}, {formatTime(it.starts_at)}</span>
          </button>
        )}
        {!cancelled && !offer && (mine === "waitlist" || (mine === "booked" && it.kind !== "workshop")) && (
          <button type="button" className="text-btn" onClick={onCancel}>
            {mine === "waitlist" ? "יציאה" : "ביטול"}
            <span className="visually-hidden"> {mine === "waitlist" ? "מרשימת ההמתנה של" : "של"} {it.title}</span>
          </button>
        )}
      </div>

      {!cancelled && offer && (
        <OfferBox
          bookingId={it.my_booking_id!}
          title={it.title}
          expiresAt={it.my_offer_expires_at!}
          open={it.my_offer_open}
          cancelDeadline={it.cancel_deadline}
          onDone={onChanged}
        />
      )}

      {!cancelled && !offer && mine === "booked" && (
        <p className="fold-note">{it.kind === "workshop" ? "ביטול לפי תנאי הסדנה, מתוך ״השיעורים שלי״"
          : deadlinePassed(it) ? "מועד הביטול ללא חיוב חלף" : <>ביטול ללא חיוב עד {formatDeadline(it.cancel_deadline)}</>}</p>
      )}
      {!cancelled && !offer && mine === "waitlist" && <p className="fold-note">כשיתפנה מקום, תישלח הודעה</p>}

      {canPick && it.zoom_enabled && (
        <button type="button" className="text-btn fold-zoom" onClick={() => onBook("zoom")}>
          הצטרפות בזום<span className="visually-hidden"> ל{it.title} {formatTime(it.starts_at)}</span>
        </button>
      )}
    </article>
  );
}


/** באנר בולט לסדנה פתוחה, בראש לוח השיעורים בכל השבועות */
/** "18–19.12", או "30.12–1.1" */
function daysSpan(days: { starts_at: string }[]): string {
  if (!days.length) return "";
  const a = formatDdMm(days[0].starts_at), b = formatDdMm(days[days.length - 1].starts_at);
  if (a === b) return a;
  const [da, ma] = a.split("."), [db, mb] = b.split(".");
  return `\u2066${ma === mb ? `${da}–${db}.${mb}` : `${a}–${b}`}\u2069`;
}

const openKey = (id: string) => `ws-open:${id}`;

/** סדנה פתוחה בלוח: שורה אחת (שם וימים). לחיצה פותחת במקום, בהנפשה כלפי מטה, את חלונית המידע עם קישור לרכישה.
 *  בפעם הראשונה החלונית פתוחה; המצב האחרון נשמר בטלפון. מי שכבר רשום/ה רואה אותה סגורה */
function WorkshopSpotlight({ w, onBuy }: { w: OpenWorkshop; onBuy: () => void }) {
  const allMine = w.mine >= w.days.length;
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(openKey(w.id)) ?? (localStorage.getItem(`ws-seen:${w.id}`) === "1" ? "0" : null);
      if (v !== null) return v === "1";
    } catch { /* אין אחסון */ }
    return !allMine;
  });
  const toggle = () => setOpen((o) => {
    try { localStorage.setItem(openKey(w.id), o ? "0" : "1"); } catch { /* אין אחסון */ }
    return !o;
  });
  const left = Math.max(...w.days.map((d) => d.places_left));
  const bodyId = `ws-body-${w.id}`;
  const weekdays = w.days.map((d) => formatWeekday(d.starts_at)).join(" ו");

  return (
    <section className={`ws-card${open ? " is-open" : ""}`} aria-label={`סדנה: ${w.title}`}>
      <button type="button" className="ws-strip" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
        <span className="ws-strip-tag">סדנה</span>
        <span className="ws-strip-text">
          <span className="ws-strip-title">{w.title}</span>
          <span className="ws-strip-when">{allMine ? "ההשתתפות שלך שמורה ✓" : `${weekdays} · ${daysSpan(w.days)}`}</span>
        </span>
        <svg className="ws-strip-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <div className="ws-body" id={bodyId} inert={!open}>
        <div className="ws-body-clip">
          <div className="ws-body-in">
            {w.description && <p className="ws-spot-desc">{w.description}</p>}
            <WsDays days={w.days} />
            {allMine ? null : (
              <>
                {left > 0 && <WsPrices day={w.price_day} both={w.days.length > 1 ? w.price_both : null} />}
                <p className="ws-spot-left">
                  {left === 0 ? "כל המקומות נתפסו, ניתן להצטרף לרשימת ההמתנה בלוח"
                    : left === 1 ? "נותר מקום אחד אחרון" : left <= 3 ? `נותרו ${left} מקומות בלבד` : `נותרו ${left} מקומות`}
                </p>
                {left > 0 && (
                  <button type="button" className="btn btn--primary btn--block ws-buy" onClick={onBuy}>
                    לרכישה<span className="visually-hidden"> של כרטיס ל{w.title}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** חץ קבוע לכיוון (SVG, כדי שלא יתהפך בטקסט מימין לשמאל) */
function Arrow({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === "right" ? <path d="M5 12h14M13 6l6 6-6 6" /> : <path d="M19 12H5M11 6l-6 6 6 6" />}
    </svg>
  );
}
