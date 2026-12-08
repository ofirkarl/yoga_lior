import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { formatDay, formatMoney, formatTime, timeAgo } from "../lib/format";
import type { CancelDecision, CancelRequest } from "../lib/types";
import { useAsk, useToast } from "../components/ui";

/**
 * בקשות ביטול לסדנאות. התלמיד לא מבטל בעצמו: ליאור מחליטה כאן.
 * ההחזר הכספי עצמו נעשה ידנית במורנינג; כאן רק רושמים את ההחלטה ומעדכנים את התלמיד.
 */
export function CancelRequests({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<CancelRequest[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const ask = useAsk();

  const load = useCallback(() => {
    api.getCancelRequests().then(setRows).catch(() => setRows([]));
  }, []);
  useEffect(load, [load]);

  async function decide(r: CancelRequest, action: CancelDecision) {
    const who = `${r.full_name}: ${r.title}, ${formatDay(r.starts_at)}.`;
    const opts = {
      refund: { title: "ביטול עם החזר", message: `${who} ההשתתפות תבוטל והמקום יתפנה. את ההחזר יש לבצע במורנינג.`, confirm: "ביטול עם החזר" },
      no_refund: { title: "ביטול ללא החזר", message: `${who} ההשתתפות תבוטל והמקום יתפנה, ללא החזר.`, confirm: "ביטול ללא החזר" },
      keep: { title: "השארת ההשתתפות", message: `${who} הבקשה תידחה, וההשתתפות תישאר בתוקף.`, confirm: "השארת ההשתתפות" },
    }[action];
    if ((await ask(opts)) === null) return;
    setBusy(r.booking_id);
    try {
      await api.resolveCancelRequest(r.booking_id, action);
      toast(action === "refund" ? "ההשתתפות בוטלה. נותר לבצע את ההחזר במורנינג."
        : action === "no_refund" ? "ההשתתפות בוטלה ללא החזר."
        : "ההשתתפות נשארה בתוקף.");
      load();
      onChanged?.();
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  if (!rows || rows.length === 0) return null;

  return (
    <section aria-labelledby="cancel-requests">
      <div className="section-title"><h2 id="cancel-requests">בקשות ביטול לסדנאות ({rows.length})</h2></div>
      <ul className="card row-list">
        {rows.map((r) => (
          <li key={r.booking_id}>
            <div className="row-head">
              <strong>{r.full_name}</strong>
              <span className="row-sub">{timeAgo(r.requested_at)}</span>
            </div>
            <p className="row-sub">{r.title}, {formatDay(r.starts_at)}, {formatTime(r.starts_at)}</p>
            <p className="row-sub">
              {r.paid != null ? <>שולם {formatMoney(r.paid)}{r.ticket ? ` על ״${r.ticket}״` : ""}. </> : null}
              {r.refund_due
                ? <>הבקשה נשלחה עד 7 ימים לפני הסדנה: לפי התנאים מגיע החזר בניכוי 5%{r.paid != null ? ` (${formatMoney(Math.round(r.paid * 0.95))})` : ""}.</>
                : "הבקשה נשלחה בתוך 7 הימים שלפני הסדנה: לפי התנאים לא מגיע החזר."}
            </p>
            <div className="slot-actions">
              <button type="button" className={`btn btn--sm ${r.refund_due ? "btn--primary" : "btn--ghost"}`} disabled={busy === r.booking_id} onClick={() => decide(r, "refund")}>
                ביטול עם החזר
              </button>
              <button type="button" className={`btn btn--sm ${r.refund_due ? "btn--ghost" : "btn--primary"}`} disabled={busy === r.booking_id} onClick={() => decide(r, "no_refund")}>
                ביטול ללא החזר
              </button>
              {r.phone && (
                <a className="btn btn--sm btn--ghost" href={`https://wa.me/${r.phone.replace(/^\+/, "").replace(/^0/, "972")}`} target="_blank" rel="noopener noreferrer">
                  וואטסאפ
                </a>
              )}
              <button type="button" className="text-btn" disabled={busy === r.booking_id} onClick={() => decide(r, "keep")}>השארת ההשתתפות</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
