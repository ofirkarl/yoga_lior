// הצעה ממקום שהתפנה ברשימת ההמתנה: להירשם או לוותר.
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { formatDeadline } from "../lib/format";
import { useAsk, useToast } from "./ui";

export function OfferBox(props: {
  bookingId: string;
  title: string;
  expiresAt: string;
  open: boolean;
  cancelDeadline: string;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const ask = useAsk();
  const late = new Date(props.cancelDeadline).getTime() < Date.now();

  // כשזמן ההצעה נגמר בזמן שהמסך פתוח, טוענים מחדש במקום להציג כפתור שכבר לא יעבוד
  const { expiresAt, onDone } = props;
  useEffect(() => {
    const ms = new Date(expiresAt).getTime() - Date.now() + 1000;
    if (ms <= 0 || ms > 24 * 3600_000) return;
    const t = window.setTimeout(onDone, ms);
    return () => window.clearTimeout(t);
  }, [expiresAt, onDone]);

  async function accept() {
    setBusy(true);
    try {
      await api.acceptOffer(props.bookingId);
      toast(`ההרשמה ל${props.title} נקלטה.`);
      props.onDone();
    } catch (e) {
      toast(errorMessage(e));
      props.onDone();
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    const ok = await ask({
      title: "ויתור על המקום",
      message: "היציאה מרשימת ההמתנה תעביר את המקום לבא בתור.",
      confirm: "ויתור",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.declineOffer(props.bookingId);
      toast("המקום הועבר לבא בתור. תודה על העדכון.");
      props.onDone();
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="offer-box" role="group" aria-label="התפנה מקום">
      <p className="offer-title">{props.open ? "התפנה מקום בשיעור" : "התפנה לך מקום"}</p>
      <p style={{ margin: 0 }}>
        {props.open
          ? "ההודעה נשלחה לכל הרשימה. המקום יינתן לפי סדר האישור."
          : <>המקום שמור לך עד <strong>{formatDeadline(props.expiresAt)}</strong>. אחר כך הוא עובר לבאה בתור.</>}
      </p>
      {late && (
        <p className="offer-note">מועד הביטול ללא חיוב כבר עבר, כך שהכניסה תנוצל גם במקרה של ביטול.</p>
      )}
      <div className="btn-row">
        <button type="button" className="btn btn--primary" onClick={accept} disabled={busy}>
          {busy ? "רגע…" : "להירשם"}
          <span className="visually-hidden"> ל{props.title}</span>
        </button>
        <button type="button" className="btn btn--ghost" onClick={decline} disabled={busy}>לוותר</button>
      </div>
    </div>
  );
}
