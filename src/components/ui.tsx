import { useBackLayer } from "../lib/backNav";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";

/* ---------- שדה טופס עם תווית גלויה, רמז ושגיאה מקושרים ---------- */
export function Field(props: {
  label: string;
  hint?: string;
  error?: string | null;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  const hintId = props.hint ? `${id}-hint` : undefined;
  const errId = props.error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      {props.hint && <p className="hint" id={hintId}>{props.hint}</p>}
      {props.children({ id, describedBy, invalid: !!props.error })}
      {props.error && <p className="error" id={errId}>{props.error}</p>}
    </div>
  );
}

export function PasswordInput(props: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  describedBy?: string;
  invalid?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="password-wrap">
      <input
        id={props.id}
        className="input input--ltr"
        type={shown ? "text" : "password"}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete}
        aria-describedby={props.describedBy}
        aria-invalid={props.invalid || undefined}
        spellCheck={false}
        autoCapitalize="off"
        required
      />
      <button
        type="button"
        className="password-toggle"
        onClick={() => setShown((s) => !s)}
        aria-pressed={shown}
        aria-controls={props.id}
      >
        {shown ? "הסתרה" : "הצגה"}
      </button>
    </div>
  );
}

/* ---------- חלון תחתון נגיש (dialog מקורי: מלכודת פוקוס ו-Esc מובנים) ---------- */
export function Sheet(props: { open: boolean; onClose: () => void; title: string; titleNote?: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const returnFocus = useRef<Element | null>(null);
  useBackLayer(props.open, props.onClose);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) {
      // חלון שנפתח בזמן מסך הפתיחה מחכה שהמסך ייעלם (חלון פתוח מצויר תמיד מעל הכול)
      const show = () => { if (!d.open) { returnFocus.current = document.activeElement; d.showModal(); } };
      if (document.getElementById("splash")) {
        window.addEventListener("splashdone", show, { once: true });
        return () => window.removeEventListener("splashdone", show);
      }
      show();
    } else if (!props.open && d.open) {
      d.close();
    }
  }, [props.open]);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      // Esc: במקום שהדפדפן יסגור בעצמו, מבקשים לסגור דרך onClose. אם המסך באמצע פעולה ולא מאשר,
      // החלון נשאר פתוח, בהתאם למצב באפליקציה.
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      onClose={() => {
        props.onClose();
        (returnFocus.current as HTMLElement | null)?.focus?.();
      }}
      onClick={(e) => {
        if (e.target === ref.current) props.onClose();
      }}
    >
      <div className="sheet-body">
        <div className="sheet-head">
          <h2 id={titleId}>{props.title}{props.titleNote && <span className="sheet-title-note"> {props.titleNote}</span>}</h2>
          <button type="button" className="close-btn" onClick={props.onClose} aria-label="סגירה" title="סגירה">
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </div>
        {props.children}
      </div>
    </dialog>
  );
}

/* ---------- הודעות קופצות, מוקראות לקורא מסך ---------- */
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 6000);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
        {msg && <div className="toast">{msg}</div>}
      </div>
    </ToastCtx.Provider>
  );
}

export function Loading({ label = "בטעינה…" }: { label?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      {label}
    </div>
  );
}

export function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 7.1-10 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.8-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.8 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
export const CalendarIcon = () =>
  icon(<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>);
export const ListIcon = () =>
  icon(<><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>);
export const TicketIcon = () =>
  icon(<><path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v8a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2z" /><path d="M10 6v12" strokeDasharray="2 2.5" /></>);
export const GearIcon = () =>
  icon(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>);
export const GaugeIcon = () =>
  icon(<><path d="M4 18a8 8 0 1 1 16 0" /><path d="M12 18l4-6" /><circle cx="12" cy="18" r="1.2" /></>);
export const PeopleIcon = () =>
  icon(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c.8-3.4 3.2-5 6-5s5.2 1.6 6 5" /><circle cx="17" cy="9" r="2.4" /><path d="M16 14.2c2.4.2 4.2 1.7 4.8 4.3" /></>);

/* ---------- שאלת אישור נגישה (במקום confirm/prompt של הדפדפן) ---------- */
type AskOptions = { title: string; message?: string; confirm: string; danger?: boolean; input?: string; /** שדה רשות: אפשר לאשר כשהוא ריק (מחזיר "") */ optional?: boolean; /** הודעה בלבד: כפתור אחד, בלי "חזרה" */ info?: boolean };
type AskFn = (o: AskOptions) => Promise<string | null>;
const AskCtx = createContext<AskFn>(async () => null);
export const useAsk = () => useContext(AskCtx);

export function AskProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<(AskOptions & { resolve: (v: string | null) => void }) | null>(null);
  const [value, setValue] = useState("");
  const inputId = useId();
  const ask = useCallback<AskFn>((o) => new Promise((resolve) => { setValue(""); setReq({ ...o, resolve }); }), []);
  const close = (v: string | null) => { req?.resolve(v); setReq(null); };
  return (
    <AskCtx.Provider value={ask}>
      {children}
      <Sheet open={!!req} onClose={() => close(null)} title={req?.title ?? ""}>
        {req?.message && <p>{req.message}</p>}
        {req?.input && (
          <div className="field">
            <label htmlFor={inputId}>{req.input}</label>
            <input id={inputId} className="input" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
          </div>
        )}
        <div className="btn-row">
          <button type="button" className={`btn ${req?.danger ? "btn--danger" : "btn--primary"}`}
                  disabled={!!req?.input && !req.optional && value.trim().length < 2} onClick={() => close(req?.input ? value.trim() : "yes")}>
            {req?.confirm}
          </button>
          {!req?.info && <button type="button" className="btn btn--ghost" onClick={() => close(null)}>חזרה</button>}
        </div>
      </Sheet>
    </AskCtx.Provider>
  );
}

/** אזור מתקפל לשורה. זוכר אם היה פתוח (במכשיר הזה). */
export function Collapse(props: {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  defaultOpen?: boolean;
  /** "row": שורה עצמאית בעמוד. "group": קבוצה בתוך מסגרת אחת */
  variant?: "row" | "group";
  children: ReactNode;
}) {
  const key = `fold:${props.id}`;
  const [open, setOpen] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(key);
      if (v !== null) return v === "1";
    } catch { /* אין אחסון */ }
    return !!props.defaultOpen;
  });
  const variant = props.variant ?? "row";
  return (
    <details
      className={`collapse collapse--${variant}`}
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open;
        setOpen(now);
        try { localStorage.setItem(key, now ? "1" : "0"); } catch { /* אין אחסון */ }
      }}
    >
      <summary className="collapse-head" id={`${props.id}-h`}>
        <span className="collapse-title">{props.title}</span>
        {props.meta !== undefined && props.meta !== null && <span className="collapse-meta">{props.meta}</span>}
        <svg className="collapse-chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      {open && <div className="collapse-body">{props.children}</div>}
    </details>
  );
}

/** דף פירוט שנפתח מעל הלשונית: חץ חזרה ואיקס, ו"חזרה" של הטלפון סוגר אותו */
export function SubPage(props: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  useBackLayer(props.open, props.onClose);
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (props.open) {
      window.scrollTo(0, 0);
      headRef.current?.focus();
    }
  }, [props.open]);
  if (!props.open) return null;
  return (
    <div className="subpage">
      <div className="subpage-bar">
        <button type="button" className="close-btn" onClick={props.onClose} aria-label="חזרה" title="חזרה">
          <svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 4l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <h1 ref={headRef} tabIndex={-1}>{props.title}</h1>
      </div>
      {props.children}
    </div>
  );
}

/** בחירת מספר מתפריט גלילה, בטווח שמתאים לשדה (במקום הקלדה חופשית) */
export function NumberSelect(props: {
  id: string; value: number; options: number[]; onChange: (n: number) => void; label?: (n: number) => string; describedBy?: string;
}) {
  const opts = props.options.includes(props.value) ? props.options : [...props.options, props.value].sort((a, b) => a - b);
  return (
    <select id={props.id} className="select" value={props.value} aria-describedby={props.describedBy}
      onChange={(e) => props.onChange(Number(e.target.value))}>
      {opts.map((n) => <option key={n} value={n}>{props.label ? props.label(n) : n}</option>)}
    </select>
  );
}

/** מספר המזרונים בסטודיו: הגבול העליון לבחירת מקומות */
export const STUDIO_MAX = 8;
export const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
