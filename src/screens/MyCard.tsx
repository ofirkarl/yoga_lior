import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { dayKey, formatDate, formatDay, formatMoney, formatTime, greetingText } from "../lib/format";
import type { Entitlement, Order, Profile, ShopProduct } from "../lib/types";
import { InstallHelpButton } from "../components/InstallGuide";
import { PushCard } from "../admin/PushCard";
import { Field, Loading, Sheet, useAsk, useToast } from "../components/ui";
import { takeReturnParam } from "../lib/returnParams";

/** "שבוע", "6 שבועות", "חודשיים" */
function validityText(days: number): string {
  if (days === 7) return "שבוע";
  if (days % 7 === 0) return `${days / 7} שבועות`;
  if (days === 30) return "חודש";
  if (days === 60) return "חודשיים";
  return `${days} ימים`;
}

function productDetail(p: ShopProduct): string {
  if (p.session_starts_at) return `כרטיס לשיעור ב${formatDay(p.session_starts_at)}, ${formatTime(p.session_starts_at)}`;
  const entries = p.entries === null ? "ללא הגבלת כניסות" : p.entries === 1 ? "כניסה אחת" : `${p.entries} כניסות`;
  return `${entries}${p.mode === "zoom" ? " בזום" : ""}, בתוקף ${validityText(p.validity_days)}`;
}

function whatsappLink(phone: string, text: string): string {
  const intl = phone.replace(/^\+/, "").replace(/^0/, "972");
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

export function MyCard({ profile, refreshKey, onProfileSaved, onChanged, onUpdateHealth, switcher, balance }: {
  profile: Profile; refreshKey: number; onProfileSaved: () => void; onChanged?: () => void; onUpdateHealth?: () => void; switcher?: ReactNode; balance?: ReactNode;
}) {
  const toast = useToast();
  const ask = useAsk();
  const [ents, setEnts] = useState<Entitlement[] | null>(null);
  const [shop, setShop] = useState<ShopProduct[] | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [phoneForPay, setPhoneForPay] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(profile.full_name);
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [saving, setSaving] = useState(false);
  const [choosing, setChoosing] = useState<ShopProduct | null>(null);
  const [placed, setPlaced] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(false);
  // חזרה מדף התשלום: מחכים לאישור ממורנינג (בדרך כלל כמה שניות)
  const [returned] = useState(() => {
    const paid = takeReturnParam("paid");
    const fail = takeReturnParam("payfail");
    return paid ? { id: paid, ok: true } : fail ? { id: fail, ok: false } : null;
  });
  const [payState, setPayState] = useState<"waiting" | "paid" | "slow" | "failed" | null>(
    returned ? (returned.ok ? "waiting" : "failed") : null,
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const [e, s, o, c, op] = await Promise.all([
        api.getMyEntitlements(), api.getShop(), api.getMyOrders(), api.getContactPhone(),
        api.getOnlinePayments().catch(() => ({ on: false, docType: 320 as const })),
      ]);
      setEnts(e); setShop(s); setOrders(o); setPhoneForPay(c); setOnline(op.on);
    } catch (e) {
      setError(errorMessage(e));
      setEnts((x) => x ?? []);
      setShop((x) => x ?? []);
    }
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);

  // הגעה מ"לרכישה" בלוח השיעורים: גלילה לאזור הרכישה
  useEffect(() => {
    if (shop === null || sessionStorage.getItem("scroll-to") !== "shop") return;
    sessionStorage.removeItem("scroll-to");
    const h = document.getElementById("shop-h");
    if (h) {
      h.scrollIntoView({ behavior: "smooth", block: "start" });
      h.focus({ preventScroll: true });
    }
  }, [shop]);

  useEffect(() => {
    if (!returned?.ok) return;
    let stop = false;
    const started = Date.now();
    const tick = async () => {
      if (stop) return;
      const st = await api.getOrderStatus(returned.id).catch(() => null);
      if (st === "paid") {
        setPayState("paid");
        await load();
        onChanged?.();
        return;
      }
      if (Date.now() - started > 90_000) { setPayState("slow"); return; }
      window.setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returned]);

  const today = dayKey(new Date().toISOString());
  const active = (ents ?? []).filter((e) => e.status === "active" && e.valid_until >= today);
  const past = (ents ?? []).filter((e) => !active.includes(e));
  const [receiptBusy, setReceiptBusy] = useState<string | null>(null);

  async function openReceipt(id: string) {
    // החלון נפתח מיד, כדי שדפדפן הטלפון לא יחסום אותו
    const w = window.open("", "_blank");
    setReceiptBusy(id);
    try {
      const url = await api.getReceiptLink(id);
      if (w) w.location.href = url; else window.location.href = url;
    } catch (e) {
      w?.close();
      toast(errorMessage(e));
    } finally {
      setReceiptBusy(null);
    }
  }

  async function mailReceipt(id: string) {
    setReceiptBusy(id);
    try {
      toast(`הקבלה נשלחה ל-${await api.sendReceipt(id)}.`);
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setReceiptBusy(null);
    }
  }

  const pending = orders.filter((o) => o.status === "pending");
  const history = orders.filter((o) => o.status !== "pending");

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateMyProfile({ full_name: name.trim(), phone: phone.trim() || null });
      toast("הפרטים נשמרו.");
      onProfileSaved();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function placeOrder() {
    if (!choosing || busy) return;
    setBusy(true);
    try {
      if (online) {
        window.location.href = await api.startCheckout(choosing.id); // דף התשלום של מורנינג
        return;
      }
      const o = await api.createOrder(choosing.id);
      setPlaced(o);
      setChoosing(null);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // לחיצה אחת בלבד עד שעוברים לדף התשלום, כדי שלא ייפתחו שני דפי תשלום
  const [paying, setPaying] = useState<string | null>(null);
  async function payNow(o: Order) {
    if (paying) return;
    setPaying(o.id);
    try {
      window.location.href = await api.startCheckout(o.product_id);
    } catch (e) {
      toast(errorMessage(e));
      setPaying(null);
    }
  }

  async function cancelOrder(o: Order) {
    if (!(await ask({ title: "ביטול ההזמנה", message: `${o.title}, ${formatMoney(o.amount_ils)}. אם כבר שילמת, כדאי לעדכן את ליאור.`, confirm: "ביטול ההזמנה" }))) return;
    try {
      await api.cancelOrder(o.id);
      toast("ההזמנה בוטלה.");
      await load();
      onChanged?.();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  const payText = (o: Order) => `היי ליאור, הזמנתי באפליקציה: ${o.title} (${formatMoney(o.amount_ils)}). איך הכי נוח לשלם?`;

  return (
    <main id="main" className="page">
      <header className="hello">
        <div>
          <p className="hello-date">{greetingText(profile.full_name)}</p>
          <h1>השיעורים שלי</h1>
        </div>
        {balance}
      </header>
      {switcher}

      {error && <p className="notice notice--error" role="alert">{error}</p>}

      {ents === null ? (
        <Loading />
      ) : active.length === 0 ? (
        <section className="card ticket ticket--empty">
          <h2>אין כרגע כרטיסייה פעילה</h2>
          <p className="quiet" style={{ margin: 0 }}>כדי להירשם לשיעורים צריך כרטיסייה או שיעור בודד. אפשר לבחור למטה.</p>
        </section>
      ) : (
        active.map((e) => <Ticket key={e.id} e={e} today={today} />)
      )}

      {payState === "waiting" && <p className="notice notice--info" role="status">התשלום עבר. מחכים לאישור, זה לוקח כמה שניות…</p>}
      {payState === "paid" && <p className="notice notice--ok" role="status">התשלום התקבל והכרטיסייה פתוחה.{profile.email ? " קבלה נשלחה גם למייל." : " את הקבלה אפשר לראות בהיסטוריה."}</p>}
      {payState === "slow" && <p className="notice notice--info" role="status">האישור מתעכב. אם התשלום ירד, הכרטיסייה תיפתח לבד בדקות הקרובות.</p>}
      {payState === "failed" && <p className="notice notice--error" role="alert">התשלום לא הושלם. אפשר לנסות שוב.</p>}

      {pending.map((o) => (
        <section key={o.id} className="card order-pending" aria-label={`הזמנה ממתינה: ${o.title}`}>
          <div className="row-head">
            <strong>{o.title}</strong>
            <span className="tag tag--attention">ממתינה לתשלום</span>
          </div>
          <p className="quiet" style={{ margin: ".25rem 0 0" }}>
            {formatMoney(o.amount_ils)}. {online ? "הכרטיסייה נפתחת מיד אחרי התשלום." : "הכרטיסייה תיפתח כשליאור תאשר שהתשלום התקבל."}
          </p>
          <ol className="order-steps" aria-label="שלבי ההזמנה">
            <li className="is-done">הוזמן</li>
            <li className="is-now">{online ? "ממתין לתשלום" : "ממתין לאישור תשלום"}</li>
            <li>הכרטיסייה נפתחת</li>
          </ol>
          <div className="slot-actions">
            {online ? (
              <button type="button" className="btn btn--sm btn--primary" onClick={() => payNow(o)} disabled={!!paying}>
                {paying === o.id ? "פותחים את דף התשלום…" : "לתשלום"}
              </button>
            ) : phoneForPay ? (
              <a className="btn btn--sm btn--primary" href={whatsappLink(phoneForPay, payText(o))} target="_blank" rel="noopener noreferrer">
                תיאום תשלום בוואטסאפ
              </a>
            ) : null}
            <button type="button" className="text-btn" onClick={() => cancelOrder(o)}>ביטול ההזמנה</button>
          </div>
        </section>
      ))}

      <h2 className="section-heading" id="shop-h" tabIndex={-1}>רכישה</h2>
      {shop === null ? null : shop.length === 0 ? (
        <p className="quiet">אין כרגע מוצרים לרכישה באפליקציה.</p>
      ) : (
        <ul className="shop">
          {shop.filter((p) => p.available).map((p) => (
            <li key={p.id}>
              <button type="button" className="shop-item" onClick={() => setChoosing(p)} disabled={!!p.pending_order}>
                <span className="shop-text">
                  <span className="shop-name">{p.name}</span>
                  <span className="shop-detail">{p.pending_order ? "יש הזמנה שממתינה לתשלום" : productDetail(p)}</span>
                  {p.description && <span className="shop-detail">{p.description}</span>}
                </span>
                <span className="shop-price">{formatMoney(p.price_ils)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {(past.length > 0 || history.length > 0) && (
        <details className="card history">
          <summary>היסטוריה</summary>
          <ul className="row-list">
            {history.map((o) => (
              <li key={o.id}>
                <div className="row-head">
                  <span>{o.title}<span className="row-sub" style={{ display: "block" }}>{formatDate(o.created_at)}</span></span>
                  <span className="row-sub">{o.status === "paid" ? formatMoney(o.amount_ils) : "בוטלה"}</span>
                </div>
                {o.has_receipt && (
                  <div className="btn-row" style={{ marginTop: 4 }}>
                    <button type="button" className="btn btn--ghost" disabled={receiptBusy === o.id} onClick={() => openReceipt(o.id)}>
                      הצגת הקבלה<span className="visually-hidden"> של {o.title}</span>
                    </button>
                    <button type="button" className="btn btn--ghost" disabled={receiptBusy === o.id} onClick={() => mailReceipt(o.id)}>
                      שליחה למייל<span className="visually-hidden"> של הקבלה על {o.title}</span>
                    </button>
                  </div>
                )}
              </li>
            ))}
            {past.map((e) => (
              <li key={e.id} className="row-head">
                <span>{e.title}<span className="row-sub" style={{ display: "block" }}>עד {formatDate(e.valid_until)}</span></span>
                <span className="row-sub">{e.status === "used_up" ? "נוצלה" : e.status === "cancelled" ? "בוטלה" : "פג תוקף"}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <h2 className="section-heading">הפרטים שלי</h2>
      <form className="card stack" onSubmit={save}>
        <Field label="שם מלא">
          {({ id }) => <input id={id} className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />}
        </Field>
        <Field label="טלפון" hint="כדי שליאור תוכל לעדכן אם שיעור מתבטל">
          {({ id, describedBy }) => (
            <input id={id} className="input input--ltr" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" aria-describedby={describedBy} />
          )}
        </Field>
        <button type="submit" className="btn btn--secondary btn--block" disabled={saving || name.trim().length < 2}>
          {saving ? "בשמירה…" : "שמירת הפרטים"}
        </button>
      </form>

      <PushCard audience="member" />

      <div style={{ marginBottom: "1rem" }}>
        <InstallHelpButton />
      </div>

      {onUpdateHealth && (
        <button type="button" className="btn btn--ghost btn--block" onClick={onUpdateHealth}>
          עדכון הצהרת הבריאות
        </button>
      )}
      <button type="button" className="btn btn--ghost btn--block" onClick={() => api.signOut()}>
        יציאה מהחשבון
      </button>

      <p className="trust-note">
        הפרטים נשמרים בשרתים באירופה, ורק ליאור רואה אותם. <a href="/privacy.html">מדיניות פרטיות</a>
      </p>

      <Sheet open={!!choosing} onClose={() => !busy && setChoosing(null)} title="סיכום הזמנה">
        {choosing && (
          <>
            <div className="confirm-head">
              <p className="confirm-title">{choosing.name}</p>
              <p className="confirm-when">{productDetail(choosing)}</p>
            </div>
            <p className="order-total"><span>לתשלום</span><strong>{formatMoney(choosing.price_ils)}</strong></p>
            <div className="btn-row">
              <button type="button" className="btn btn--primary" onClick={placeOrder} disabled={busy}>{busy ? "פותחים את דף התשלום…" : online ? "לתשלום" : "המשך להזמנה"}</button>
              <button type="button" className="btn btn--ghost" onClick={() => setChoosing(null)} disabled={busy}>חזרה</button>
            </div>
          </>
        )}
      </Sheet>

      <Sheet open={!!placed} onClose={() => setPlaced(null)} title="ההזמנה התקבלה">
        {placed && (
          <>
            <p>
              <strong>{placed.title}</strong>, {formatMoney(placed.amount_ils)}.
            </p>
            <p className="quiet">
              ליאור קיבלה הודעה על ההזמנה. אחרי שהתשלום יתקבל, הכרטיסייה תיפתח ותופיע כאן.
            </p>
            <div className="btn-row">
              {phoneForPay && (
                <a className="btn btn--primary" href={whatsappLink(phoneForPay, payText(placed))} target="_blank" rel="noopener noreferrer">
                  תיאום תשלום בוואטסאפ
                </a>
              )}
              <button type="button" className="btn btn--ghost" onClick={() => setPlaced(null)}>סגירה</button>
            </div>
          </>
        )}
      </Sheet>
    </main>
  );
}

/** הכרטיסייה עצמה: עיגול לכל כניסה, מלא = עוד זמין */
function Ticket({ e, today }: { e: Entitlement; today: string }) {
  const daysLeft = Math.round((new Date(`${e.valid_until}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / 86_400_000);
  const unlimited = e.entries_left === null;
  const left = e.entries_left ?? 0;
  const total = e.entries_total ?? left;
  const soon = daysLeft <= 7;

  return (
    <section className="card ticket" aria-labelledby={`e-${e.id}`}>
      <h2 id={`e-${e.id}`} className="ticket-title">{e.title}</h2>
      {unlimited ? (
        <p className="ticket-count"><strong>∞</strong> ללא הגבלת כניסות</p>
      ) : (
        <>
          <p className="ticket-count">
            <strong>{left}</strong>
            <span>{left === 1 ? "כניסה נשארה" : "כניסות נשארו"}<span className="quiet"> מתוך {total}</span></span>
          </p>
          {total <= 20 && (
            <span className="punches" aria-hidden="true">
              {Array.from({ length: total }, (_, i) => <span key={i} className={`punch${i < left ? " is-left" : ""}`} />)}
            </span>
          )}
        </>
      )}
      <p className="ticket-until">
        בתוקף עד {formatDate(e.valid_until)}
        {daysLeft >= 0 && daysLeft <= 14 && <span className={soon ? "ticket-soon" : undefined}> ({daysLeft === 0 ? "היום" : daysLeft === 1 ? "מחר" : `עוד ${daysLeft} ימים`})</span>}
        {e.mode === "zoom" && ", לשיעורי זום"}
      </p>
    </section>
  );
}
