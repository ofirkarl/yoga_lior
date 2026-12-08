import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { formatMoney } from "../lib/format";
import type { Entitlement, ShopProduct } from "../lib/types";
import { Sheet } from "./ui";

/**
 * אחרי הרשמה עם הכניסה האחרונה: הצעה לחדש את אותה כרטיסייה, או לבחור מוצר אחר.
 * התשלום בכל פעם מחדש, בדף של מורנינג. פרטי אשראי לא נשמרים.
 */
export function RenewSheet({ card, onClose, onOther }: { card: Entitlement | null; onClose: () => void; onOther: () => void }) {
  const [same, setSame] = useState<ShopProduct | null | undefined>(undefined);
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!card) return;
    setSame(undefined);
    setError(null);
    Promise.all([api.getShop(), api.getOnlinePayments().catch(() => ({ on: false }))])
      .then(([shop, op]) => {
        setSame(shop.find((p) => p.id === card.product_id && p.available && !p.session_id) ?? null);
        setOnline(op.on);
      })
      .catch(() => setSame(null));
  }, [card]);

  async function renew() {
    if (!same) return;
    setBusy(true);
    setError(null);
    try {
      if (online) {
        window.location.href = await api.startCheckout(same.id); // דף התשלום של מורנינג
        return;
      }
      await api.createOrder(same.id);
      onClose();
      onOther(); // בלי תשלום באפליקציה: ההזמנה מופיעה בכרטיסייה עם תיאום בוואטסאפ
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={!!card} onClose={() => !busy && onClose()} title="זו הייתה הכניסה האחרונה">
      {card && (
        <div className="stack">
          <p style={{ margin: 0 }}>ההרשמה לשיעור התקבלה.</p>
          <div className="renew-card">
            <p className="card-kind">{card.title}</p>
            <p className="renew-used">כל הכניסות נוצלו</p>
          </div>
          <p style={{ margin: 0 }}>כדי להמשיך להירשם לשיעורים, ניתן לחדש את הכרטיסייה כעת.</p>
          {error && <p className="notice notice--error" role="alert">{error}</p>}
          {same === undefined ? <p className="quiet" style={{ margin: 0 }}>בטעינה…</p> : same ? (
            <button type="button" className="btn btn--primary btn--block" onClick={renew} disabled={busy}>
              {busy ? "דף התשלום נפתח…" : <>חידוש הכרטיסייה · {formatMoney(same.price_ils)}</>}
            </button>
          ) : null}
          <button type="button" className={`btn ${same ? "btn--secondary" : "btn--primary"} btn--block`} onClick={() => { onClose(); onOther(); }} disabled={busy}>
            {same ? "בחירת מוצר אחר" : "בחירת כרטיסייה"}
          </button>
          <button type="button" className="btn btn--ghost btn--block" onClick={onClose} disabled={busy}>לא כעת</button>
        </div>
      )}
    </Sheet>
  );
}
