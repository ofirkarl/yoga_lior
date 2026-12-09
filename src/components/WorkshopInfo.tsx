import { formatDdMm, formatDuration, formatMoney, formatTimeRange, formatWeekday } from "../lib/format";

export interface WsDay { session_id?: string; starts_at: string; duration_min: number; places_left?: number }

/** טבלת ימי הסדנה: יום ותאריך מימין, שעות משמאל. שורה אחת לכל יום, בלי שבירה */
export function WsDays({ days }: { days: WsDay[] }) {
  const sameLen = days.length > 0 && days.every((d) => d.duration_min === days[0].duration_min);
  return (
    <>
      <ul className="ws-days">
        {days.map((d) => (
          <li key={d.starts_at}>
            <span className="ws-days-date"><strong>{formatWeekday(d.starts_at)}</strong> {formatDdMm(d.starts_at)}</span>
            {d.places_left === 0 && <span className="ws-days-full">אזל</span>}
            <span className="ws-days-time">{formatTimeRange(d.starts_at, d.duration_min)}</span>
          </li>
        ))}
      </ul>
      {sameLen && (
        <p className="ws-days-note">{days.length > 1 ? "כל מפגש" : "משך המפגש"}: {formatDuration(days[0].duration_min)}</p>
      )}
    </>
  );
}

/** מחירים בתיבות שוות: "יום אחד" ו"שני הימים", או מחיר אחד */
export function WsPrices({ day, both }: { day: number; both: number | null }) {
  return (
    <dl className="ws-prices">
      <div><dt>{both != null ? "יום אחד" : "מחיר"}</dt><dd>{formatMoney(day)}</dd></div>
      {both != null && <div><dt>שני הימים</dt><dd>{formatMoney(both)}</dd></div>}
    </dl>
  );
}
