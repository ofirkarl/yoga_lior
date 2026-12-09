import { type CSSProperties, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { dayKey, formatDate, formatDdMm, formatDuration, formatMoney, formatTime, formatTimeRange, formatWeekday, greetingText } from "../lib/format";
import { WsDays, type WsDay } from "../components/WorkshopInfo";
import type { AttendMode, Entitlement, OpenWorkshop, Order, Profile, ShopProduct } from "../lib/types";
import { runningCard } from "../lib/cards";
import { InstallHelpButton } from "../components/InstallGuide";
import { PushCard } from "../admin/PushCard";
import { Collapse, Field, Loading, Sheet, SubPage, useAsk, useToast } from "../components/ui";
import { takeReturnParam } from "../lib/returnParams";
import { WORKSHOP_TERMS } from "../lib/workshop";

/** סימניות בשורות שוות: עד 6 בשורה אחת, ומעבר לזה שורות מלאות באותו אורך (10 → 5×2, 8 → 4×2, 12 → 6×2) */
function punchCols(n: number): number {
  if (n <= 6) return Math.max(n, 1);
  return Math.ceil(n / Math.ceil(n / 6));
}

const isWorkshopProduct = (p: ShopProduct) => !!(p.session_id || p.workshop_id);

/** ימי הסדנה של כרטיס: יום אחד, או כל הימים לכרטיס "שני הימים" */
function ticketDays(p: ShopProduct, w: OpenWorkshop | null): WsDay[] {
  if (w) {
    const days = p.entries === 2 ? w.days : w.days.filter((d) => d.session_id === p.session_id);
    if (days.length) return days;
  }
  return p.session_starts_at ? [{ starts_at: p.session_starts_at, duration_min: 0 }] : [];
}

/** רכישת כרטיס לסדנה: בוחרים יום אחד (איזה) או את שני הימים. בלי קשר לכרטיסייה.
 *  כל האפשרויות באותו מבנה ובאותו גובה: שם בשורה אחת, שעות בשורה אחת, מחיר בצד */
function WorkshopPick({ products, workshop, onPick }: {
  products: ShopProduct[]; workshop: OpenWorkshop | null; onPick: (p: ShopProduct) => void;
}) {
  const open = products.filter((p) => !p.sold_out && !p.pending_order);
  const [sel, setSel] = useState<string | null>(open.length === 1 ? open[0].id : null);
  const title = workshop?.title ?? products[0]?.name.split(",")[0] ?? "סדנה";
  const days = products.filter((p) => p.entries !== 2)
    .sort((a, b) => (a.session_starts_at ?? "").localeCompare(b.session_starts_at ?? ""));
  const both = products.find((p) => p.entries === 2);
  const multi = days.length > 1 || !!both;
  const chosen = products.find((p) => p.id === sel) ?? null;
  const allDays = workshop?.days ?? [];
  const sameLen = allDays.length > 0 && allDays.every((d) => d.duration_min === allDays[0].duration_min);

  const timeOf = (d?: WsDay) => (d ? (d.duration_min ? formatTimeRange(d.starts_at, d.duration_min) : formatTime(d.starts_at)) : "");
  const option = (p: ShopProduct, label: string, detail: string) => {
    const off = !!p.sold_out || !!p.pending_order;
    return (
      <li key={p.id}>
        <label className={`ws-opt${sel === p.id ? " is-on" : ""}${off ? " is-off" : ""}`}>
          <input type="radio" name={`ws-pick-${title}`} value={p.id} checked={sel === p.id} disabled={off} onChange={() => setSel(p.id)} />
          <span className="ws-opt-text">
            <span className="ws-opt-name">{label}</span>
            <span className="ws-opt-detail">{p.sold_out ? "אזל" : p.pending_order ? "ממתינה לתשלום, ראו למטה" : detail}</span>
          </span>
          <span className="ws-opt-price">{formatMoney(p.price_ils)}</span>
        </label>
      </li>
    );
  };
  const bothDays = both ? ticketDays(both, workshop) : [];
  const ranges = [...new Set(bothDays.map(timeOf))];

  return (
    <section className="ws-pick" aria-labelledby={`wp-${title}`}>
      <p className="ws-spot-label">סדנה</p>
      <h2 className="ws-pick-title" id={`wp-${title}`}>{title}</h2>
      {workshop?.description && <p className="ws-spot-desc">{workshop.description}</p>}
      <fieldset className="ws-pick-set">
        <legend>{multi ? "באיזה יום להשתתף?" : "הכרטיס"}</legend>
        {sameLen && <p className="ws-days-note ws-pick-note">{allDays.length > 1 ? "כל מפגש" : "משך המפגש"}: {formatDuration(allDays[0].duration_min)}</p>}
        <ul>
          {days.map((p) => {
            const d = ticketDays(p, workshop)[0];
            return option(p, d ? `${formatWeekday(d.starts_at)} ${formatDdMm(d.starts_at)}` : p.name, timeOf(d));
          })}
          {both && option(both, "שני הימים",
            `${bothDays.map((d) => formatWeekday(d.starts_at)).join(" ו")}${ranges.length === 1 && ranges[0] ? ` · ${ranges[0]}` : ""}`)}
        </ul>
      </fieldset>
      <button type="button" className="btn btn--primary btn--block" disabled={!chosen}
        onClick={() => chosen && onPick(chosen)}>
        {chosen ? `המשך לתשלום, ${formatMoney(chosen.price_ils)}` : multi ? "יש לבחור יום או את שני הימים" : "המשך לתשלום"}
      </button>
    </section>
  );
}

/** "שבוע", "6 שבועות", "חודשיים" */
function validityText(days: number): string {
  if (days === 7) return "שבוע";
  if (days % 7 === 0) return `${days / 7} שבועות`;
  if (days === 30) return "חודש";
  if (days === 60) return "חודשיים";
  return `${days} ימים`;
}

function productDetail(p: ShopProduct): string {
  if (p.session_starts_at) {
    const when = `${formatWeekday(p.session_starts_at)} ${formatDdMm(p.session_starts_at)}, ${formatTime(p.session_starts_at)}`;
    return p.entries === 2 ? `שני הימים, מ${when}` : when;
  }
  const entries = p.entries === null ? "ללא הגבלת כניסות" : p.entries === 1 ? "כניסה אחת" : `${p.entries} כניסות`;
  return `${entries}${p.mode === "zoom" ? " בזום" : ""}, בתוקף ${validityText(p.validity_days)}`;
}

function whatsappLink(phone: string, text: string): string {
  const intl = phone.replace(/^\+/, "").replace(/^0/, "972");
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

export function MyCard({ profile, refreshKey, onProfileSaved, onChanged, onUpdateHealth, switcher, balance, onLeaveBuy }: {
  profile: Profile; refreshKey: number; onProfileSaved: () => void; onChanged?: () => void; onUpdateHealth?: () => void; switcher?: ReactNode; balance?: ReactNode;
  /** יציאה מדף הרכישה שנפתח מלוח השיעורים: חוזרים לשם */
  onLeaveBuy?: () => void;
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
  // הגעה מ"לרכישה" בלוח השיעורים: דף רכישה נפרד, בלי שאר התוכן של הלשונית
  const [buyOnly, setBuyOnly] = useState(() => {
    const v = sessionStorage.getItem("scroll-to") === "shop";
    sessionStorage.removeItem("scroll-to");
    return v;
  });
  // ובהרשמה לשיעור בזום או בסטודיו: רק המוצרים של המסלול הזה
  // או מהבאנר של סדנה: רק הכרטיסים של הסדנה הזו
  const [shopMode, setShopMode] = useState<AttendMode | "workshop" | null>(() => {
    const m = sessionStorage.getItem("shop-mode");
    sessionStorage.removeItem("shop-mode");
    return m === "zoom" || m === "studio" || m === "workshop" ? m : null;
  });
  const [shopWorkshop] = useState<string | null>(() => {
    const w = sessionStorage.getItem("shop-workshop");
    sessionStorage.removeItem("shop-workshop");
    return w;
  });
  // המסלול שבשבילו הגיעו לרכישה: גם ב"כל המוצרים" המוצרים שלו ראשונים
  const [openWs, setOpenWs] = useState<OpenWorkshop[] | null>(null);
  useEffect(() => { api.getOpenWorkshops().then(setOpenWs).catch(() => setOpenWs([])); }, [refreshKey]);
  const [preferMode] = useState<AttendMode | null>(shopMode === "workshop" ? null : shopMode);
  // חזרה מדף התשלום: מחכים לאישור ממורנינג (בדרך כלל כמה שניות)
  const [returned] = useState(() => {
    const paid = takeReturnParam("paid");
    const fail = takeReturnParam("payfail");
    return paid ? { id: paid, ok: true } : fail ? { id: fail, ok: false } : null;
  });
  const [paidOrder, setPaidOrder] = useState<string | null>(returned?.ok ? returned.id : null);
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


  // בודקים כל 3 שניות בדקה וחצי הראשונות, ואחר כך כל 10 שניות עד 10 דקות.
  // חזרה לאפליקציה (למשל מדפדפן אחר אחרי התשלום) בודקת מיד.
  useEffect(() => {
    if (!returned?.ok) return;
    let stop = false;
    let timer: number | undefined;
    const started = Date.now();
    const tick = async () => {
      if (stop) return;
      window.clearTimeout(timer);
      const st = await api.getOrderStatus(returned.id).catch(() => null);
      if (stop) return;
      if (st === "paid") {
        stop = true;
        await load();
        setPaidOrder(returned.id);
        setPayState("paid");
        onChanged?.();
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const elapsed = Date.now() - started;
      if (elapsed > 90_000) setPayState("slow");
      if (elapsed > 600_000) return;
      timer = window.setTimeout(tick, elapsed > 90_000 ? 10_000 : 3000);
    };
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    tick();
    return () => { stop = true; window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returned]);

  // הזמנה שממתינה לתשלום: כשחוזרים לאפליקציה טוענים מחדש, וכל עוד המסך פתוח בודקים כל 10 שניות
  // (אישור התשלום מ-Grow מגיע לפעמים רק אחרי כמה דקות, גם כשהתלמיד לא חזר דרך הקישור מדף התשלום)
  const hasPending = orders.some((o) => o.status === "pending");
  useEffect(() => {
    if (!hasPending) return;
    const started = Date.now();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    const timer = online ? window.setInterval(() => {
      if (Date.now() - started > 20 * 60_000) { window.clearInterval(timer); return; }
      if (document.visibilityState === "visible") load();
    }, 10_000) : undefined;
    return () => { document.removeEventListener("visibilitychange", onVisible); window.clearInterval(timer); };
  }, [hasPending, online, load]);

  // הזמנה שהייתה ממתינה ועכשיו שולמה: מודיעים, גם בלי לחזור דרך דף התשלום
  const prevPending = useRef<Set<string>>(new Set());
  useEffect(() => {
    const nowPaid = orders.find((o) => o.status === "paid" && prevPending.current.has(o.id));
    prevPending.current = new Set(orders.filter((o) => o.status === "pending").map((o) => o.id));
    if (nowPaid && payState !== "paid") {
      setPaidOrder(nowPaid.id);
      setPayState("paid");
      onChanged?.();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders]);

  /** האם ההזמנה היא כרטיס לסדנה */
  const isWsOrder = (o: { product_id: string } | undefined) => {
    const p = o && shop?.find((x) => x.id === o.product_id);
    return !!p && isWorkshopProduct(p);
  };
  const paidWs = isWsOrder(orders.find((o) => o.id === paidOrder));

  const today = dayKey(new Date().toISOString());
  const activeRaw = (ents ?? []).filter((e) => e.status === "active" && e.valid_until >= today);
  // אחרי תשלום: הכרטיסייה החדשה ביותר עולה ראשונה ומסומנת, כדי שלא תתחבא מתחת לכרטיסייה קודמת
  const fresh = payState === "paid"
    ? activeRaw.reduce<Entitlement | null>((a, e) => (!a || (e.created_at ?? "") > (a.created_at ?? "") ? e : a), null)
    : null;
  const active = fresh ? [fresh, ...activeRaw.filter((e) => e !== fresh)] : activeRaw;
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
    if (!(await ask({ title: "ביטול ההזמנה", message: `${o.title}, ${formatMoney(o.amount_ils)}. אם התשלום כבר בוצע, מומלץ לעדכן את ליאור.`, confirm: "ביטול ההזמנה" }))) return;
    try {
      await api.cancelOrder(o.id);
      toast("ההזמנה בוטלה.");
      await load();
      onChanged?.();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  const payText = (o: Order) => `שלום ליאור, הזמנתי באפליקציה: ${o.title} (${formatMoney(o.amount_ils)}). מה הדרך הנוחה לתשלום?`;

  const shopList = (
    <>
      {shop === null ? null : shop.length === 0 ? (
        <p className="quiet">אין כרגע מוצרים לרכישה באפליקציה.</p>
      ) : (
        <>
        {(() => {
          // מוצר רגיל במסלול שיש בו כרטיסייה פעילה מוצג דהוי; לחיצה מסבירה למה אי אפשר לקנות אותו עכשיו
          if (shopMode === "workshop") {
            const ws = shop.filter((p) => p.available && isWorkshopProduct(p) && (!shopWorkshop || p.workshop_id === shopWorkshop));
            if (ws.length === 0) return <p className="quiet">ההרשמה לסדנה זו כבר אינה פתוחה.</p>;
            const ids = [...new Set(ws.map((p) => p.workshop_id ?? p.id))];
            return ids.map((id) => (
              <WorkshopPick key={id} products={ws.filter((p) => (p.workshop_id ?? p.id) === id)}
                workshop={openWs?.find((w) => w.id === id) ?? null} onPick={setChoosing} />
            ));
          }
          const running = { studio: runningCard(ents ?? [], "studio"), zoom: runningCard(ents ?? [], "zoom") };
          const inMode = shop.filter((p) => p.available && (
            !shopMode ? true
            : p.mode === shopMode && !isWorkshopProduct(p)));
          const sorted = preferMode ? [...inMode].sort((a, b) => Number(b.mode === preferMode) - Number(a.mode === preferMode)) : inMode;
          // סדנאות קודם, באזור נפרד; אחריהן הכרטיסיות
          const groups = [
            { key: "ws", title: "סדנאות", items: sorted.filter(isWorkshopProduct) },
            { key: "cards", title: "כרטיסיות ושיעורים", items: sorted.filter((p) => !isWorkshopProduct(p)) },
          ].filter((g) => g.items.length > 0);
          const showTitles = groups.length > 1;
          const blockedBy = (p: ShopProduct) => (isWorkshopProduct(p) ? null : running[p.mode]);
          return (
            <>
              {shopMode && (
                <p className="quiet" style={{ margin: "0 4px 8px" }}>
                  {!buyOnly && <>{shopMode === "zoom" ? "כרטיסיות לשיעורי זום." : "כרטיסיות לשיעורים בסטודיו."}{" "}</>}
                  <button type="button" className="text-btn" onClick={() => setShopMode(null)}>לכל המוצרים</button>
                </p>
              )}
              {groups.length === 0 ? (
                <p className="quiet">{shopMode === "zoom" ? "אין כרגע כרטיסיות זום לרכישה באפליקציה." : "אין כרגע מוצרים לרכישה באפליקציה."}</p>
              ) : groups.map((g) => (
              <section key={g.key} aria-label={g.title} className={g.key === "ws" ? "shop-group shop-group--ws" : "shop-group"}>
              {showTitles && <h3 className="shop-group-title">{g.title}</h3>}
              <ul className={`shop${g.key === "ws" ? " shop--ws" : ""}`}>
                {g.items.map((p) => {
                  const block = blockedBy(p);
                  const soldOut = !!p.sold_out;
                  return (
                  <li key={p.id}>
                    <button type="button" className={`shop-item${block ? " shop-item--blocked" : ""}${soldOut ? " shop-item--soldout" : ""}`} disabled={!!p.pending_order}
                      onClick={() => soldOut
                        ? ask({
                            title: "אין מקום פנוי",
                            message: "כל המקומות בסדנה זו כבר נתפסו. ניתן להירשם לרשימת ההמתנה דרך לוח השיעורים.",
                            confirm: "הבנתי", info: true,
                          })
                        : block
                        ? ask({
                            title: "כבר יש לך כרטיסייה פעילה",
                            message: `הכרטיסייה ${block.mode === "zoom" ? "לזום" : "לסטודיו"} שלך בתוקף עד ${formatDate(block.valid_until)}. לא ניתן לרכוש כרטיסייה נוספת עד שתסתיים.`,
                            confirm: "הבנתי", info: true,
                          })
                        : setChoosing(p)}>
                      <span className="shop-text">
                        <span className="shop-name">{p.name}</span>
                        <span className="shop-detail">{p.pending_order ? "קיימת הזמנה הממתינה לתשלום" : soldOut ? "אזל" : productDetail(p)}</span>
                        {p.description && !isWorkshopProduct(p) && <span className="shop-detail">{p.description}</span>}
                      </span>
                      <span className="shop-price">{formatMoney(p.price_ils)}</span>
                    </button>
                  </li>
                  );
                })}
              </ul>
              </section>
              ))}
            </>
          );
        })()}
        </>
      )}
    </>
  );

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

      {payState === "waiting" && <p className="notice notice--info" role="status">התשלום בוצע. ממתינים לאישור, הדבר אורך כמה שניות…</p>}
      {payState === "paid" && (
        <p className="notice notice--ok" role="status">
          {paidWs ? "התשלום התקבל וההרשמה לסדנה הושלמה. היא מופיעה בלוח השיעורים וב״השיעורים שלי״."
            : <>התשלום התקבל{fresh ? <>, ו<strong>{fresh.title}</strong> פתוחה</> : " והכרטיסייה פתוחה"}.</>}
          {profile.email ? " הקבלה נשלחה גם למייל." : " הקבלה זמינה למטה, תחת \"היסטוריה\"."}
        </p>
      )}
      {payState === "slow" && <p className="notice notice--info" role="status">האישור מתעכב. אם החיוב בוצע, ההזמנה תתעדכן מעצמה בדקות הקרובות.</p>}
      {payState === "failed" && <p className="notice notice--error" role="alert">התשלום לא הושלם. ניתן לנסות שוב.</p>}

      {ents === null ? (
        <Loading />
      ) : active.length === 0 ? (
        <section className="card ticket ticket--empty">
          <h2>אין כרגע כרטיסייה פעילה</h2>
          <p className="quiet" style={{ margin: 0 }}>כדי להירשם לשיעורים, נדרשת כרטיסייה או שיעור בודד. ניתן לבחור למטה.</p>
        </section>
      ) : (
        active.map((e) => <Ticket key={e.id} e={e} today={today} isNew={e === fresh} />)
      )}


      {pending.map((o) => (
        <section key={o.id} className="card order-pending" aria-label={`הזמנה ממתינה: ${o.title}`}>
          <div className="row-head">
            <strong>{o.title}</strong>
            <span className="tag tag--attention">ממתינה לתשלום</span>
          </div>
          <p className="quiet" style={{ margin: ".25rem 0 0" }}>
            {formatMoney(o.amount_ils)}. {isWsOrder(o)
              ? (online ? "ההרשמה לסדנה נקבעת אוטומטית עם אישור התשלום, בדרך כלל תוך כמה דקות." : "ההרשמה לסדנה תיקבע כשליאור תאשר שהתשלום התקבל.")
              : (online ? "הכרטיסייה נפתחת אוטומטית עם אישור התשלום, בדרך כלל תוך כמה דקות." : "הכרטיסייה תיפתח כשליאור תאשר שהתשלום התקבל.")}
          </p>
          <ol className="order-steps" aria-label="שלבי ההזמנה">
            <li className="is-done">הוזמן</li>
            <li className="is-now">{online ? "ממתין לתשלום" : "ממתין לאישור תשלום"}</li>
            <li>{isWsOrder(o) ? "ההרשמה לסדנה" : "הכרטיסייה בפתיחה"}</li>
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

      {!buyOnly && (
        <>
      <h2 className="section-heading" id="shop-h" tabIndex={-1}>רכישה</h2>
          {shopList}
        </>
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

      <Collapse id="my-details" title="הפרטים שלי" meta={profile.phone ?? undefined}>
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
      </Collapse>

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

      <SubPage open={buyOnly} title={shopMode === "workshop" ? "רכישת כרטיס לסדנה" : shopMode === "zoom" ? "רכישה לשיעורי זום" : shopMode === "studio" ? "רכישה לסטודיו" : "רכישה"}
        onClose={() => { setBuyOnly(false); setShopMode(null); onLeaveBuy?.(); }}>
        {shopList}
      </SubPage>

      <Sheet open={!!choosing} onClose={() => !busy && setChoosing(null)} title="סיכום הזמנה">
        {choosing && (
          <>
            <div className="confirm-head">
              <p className="confirm-title">{choosing.name}</p>
              {!isWorkshopProduct(choosing) && <p className="confirm-when">{productDetail(choosing)}</p>}
            </div>
            {isWorkshopProduct(choosing) && (
              <div className="ws-sum"><WsDays days={ticketDays(choosing, openWs?.find((w) => w.id === choosing.workshop_id) ?? null)} /></div>
            )}
            {isWorkshopProduct(choosing) && (
              <p className="quiet">ההרשמה לסדנה תושלם אוטומטית עם אישור התשלום. {WORKSHOP_TERMS}</p>
            )}
            <p className="order-total"><span>לתשלום</span><strong>{formatMoney(choosing.price_ils)}</strong></p>
            <div className="btn-row">
              <button type="button" className="btn btn--primary" onClick={placeOrder} disabled={busy}>{busy ? "דף התשלום נפתח…" : online ? "לתשלום" : "המשך להזמנה"}</button>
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
              ליאור קיבלה הודעה על ההזמנה. לאחר קבלת התשלום, הכרטיסייה תיפתח ותופיע כאן.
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
function Ticket({ e, today, isNew }: { e: Entitlement; today: string; isNew?: boolean }) {
  const daysLeft = Math.round((new Date(`${e.valid_until}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / 86_400_000);
  const unlimited = e.entries_left === null;
  const left = e.entries_left ?? 0;
  const total = e.entries_total ?? left;
  const soon = daysLeft <= 7;

  return (
    <section className={`card ticket${isNew ? " ticket--new" : ""}`} aria-labelledby={`e-${e.id}`}>
      {isNew && <span className="tag">חדשה</span>}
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
            <span className="punches" aria-hidden="true" style={{ "--cols": punchCols(total) } as CSSProperties}>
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
