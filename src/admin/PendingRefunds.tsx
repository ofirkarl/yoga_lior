import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { formatDay, formatMoney, timeAgo } from "../lib/format";
import type { PendingRefund } from "../lib/types";
import { useAsk, useToast } from "../components/ui";

/**
 * החזרים לביצוע: תלמידים שביטלו השתתפות בסדנה עד 7 ימים לפני, ומגיע להם החזר.
 * ההחזר עצמו נעשה ב-Grow (ומשם במורנינג). כאן רק מסמנים שבוצע, והתלמיד מקבל הודעה.
 */
export function PendingRefunds({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<PendingRefund[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const ask = useAsk();

  const load = useCallback(() => {
    api.getPendingRefunds().then(setRows).catch(() => setRows([]));
  }, []);
  useEffect(load, [load]);

  async function done(r: PendingRefund) {
    const sum = r.refund != null ? ` ${formatMoney(r.refund)}` : "";
    if ((await ask({
      title: "ההחזר בוצע",
      message: `${r.full_name}:${sum}. תישלח הודעה שההחזר בוצע.`,
      confirm: "סימון שההחזר בוצע",
    })) === null) return;
    setBusy(r.booking_id);
    try {
      await api.markRefunded(r.booking_id);
      toast("ההחזר סומן כבוצע.");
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
    <section aria-labelledby="refunds">
      <div className="section-title"><h2 id="refunds">החזרים לביצוע ({rows.length})</h2></div>
      <ul className="card row-list">
        {rows.map((r) => (
          <li key={r.booking_id}>
            <div className="row-head">
              <strong>{r.full_name}</strong>
              <span style={{ fontVariantNumeric: "tabular-nums" }}>{r.refund != null ? formatMoney(r.refund) : ""}</span>
            </div>
            <p className="row-sub">ביטל/ה השתתפות ב{r.title}, {formatDay(r.starts_at)}. {timeAgo(r.cancelled_at)}.</p>
            {r.paid != null && (
              <p className="row-sub">
                שולם {formatMoney(r.paid)}{r.ticket ? ` על ״${r.ticket}״` : ""}.
                {" "}להחזיר {r.ticket_days > 1 ? "את החלק של יום זה " : ""}בניכוי 5% דמי ביטול.
              </p>
            )}
            <div className="slot-actions">
              <button type="button" className="btn btn--sm btn--primary" disabled={busy === r.booking_id} onClick={() => done(r)}>
                ההחזר בוצע
              </button>
              {r.phone && (
                <a className="btn btn--sm btn--ghost" href={`https://wa.me/${r.phone.replace(/^\+/, "").replace(/^0/, "972")}`} target="_blank" rel="noopener noreferrer">
                  וואטסאפ
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="quiet">את ההחזר מבצעים ב-Grow (ביטול או זיכוי של העסקה), ואחר כך מסמנים כאן שבוצע.</p>
    </section>
  );
}
