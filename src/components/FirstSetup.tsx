// הכנה בכניסה: שמירת האפליקציה במסך הבית והפעלת התראות.
// מוצג למתאמנת כל עוד אחד מהשניים חסר, עד שהיא בוחרת "מאוחר יותר" (ואז שוב אחרי יום).
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { isAndroid, isIos, isStandalone, promptInstall } from "../lib/platform";
import { enablePush, getPushState, type PushState } from "../lib/push";
import { InstallSteps, useInstallPrompt } from "./InstallGuide";
import { Sheet, useToast } from "./ui";

const SNOOZE_KEY = "yoga.setup.snoozeUntil";
const SNOOZE_MS = 24 * 3600_000;

function snoozed(): boolean {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
}

const Check = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="var(--strap)" /><path d="M7 12.5l3.2 3L17 9" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

export function FirstSetup() {
  const toast = useToast();
  const mobile = isIos() || isAndroid();
  const [installed, setInstalled] = useState(() => !mobile || isStandalone());
  const [push, setPush] = useState<PushState | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // כמה שלבים היו חסרים כשהחלון נפתח: שניים מוצגים ממוספרים, אחד מוצג לבד
  const [both, setBoth] = useState(true);
  const canPrompt = useInstallPrompt();

  useEffect(() => {
    getPushState().then((p) => {
      setPush(p);
      const pushMissing = p !== "on" && p !== "unsupported";
      setBoth(!installed && pushMissing);
      if ((!installed || pushMissing) && !snoozed()) setOpen(true);
    }).catch(() => {});
    const mq = window.matchMedia("(display-mode: standalone)");
    const onChange = () => setInstalled(!mobile || isStandalone());
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pushDone = push === "on" || push === "unsupported";

  function later() {
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS)); } catch { /* אין אחסון */ }
    setOpen(false);
  }

  async function turnOnPush() {
    setBusy(true);
    try {
      const s = await enablePush();
      setPush(s);
      if (s === "on") {
        await api.sendTestPush().catch(() => {});
        toast("ההתראות הופעלו, ונשלחה התראת בדיקה.");
        if (installed) setOpen(false);
      }
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function install() {
    const ok = await promptInstall();
    if (ok) toast("האפליקציה נשמרה במסך הבית. מעתה פותחים אותה מהסמל.");
  }

  const installBody = installed ? (
    <p className="row-sub">האפליקציה שמורה במסך הבית.</p>
  ) : isAndroid() && canPrompt ? (
    <button type="button" className="btn btn--primary btn--block" onClick={install}>התקנה למסך הבית</button>
  ) : (
    <>
      <InstallSteps />
      {isIos() && <p className="install-note">באייפון יש להתחבר שוב מהסמל החדש, ולאחר מכן ההתראות יפעלו.</p>}
    </>
  );

  const pushBody = push === "on" ? (
    <p className="row-sub">ההתראות פועלות במכשיר הזה.</p>
  ) : push === "unsupported" ? (
    <p className="row-sub">דפדפן זה אינו תומך בהתראות.</p>
  ) : push === "needs-install" ? (
    <p className="row-sub">באייפון ניתן להפעיל התראות רק מהאפליקציה שבמסך הבית. לאחר השמירה, יש לפתוח אותה מהסמל, וחלון זה יחזור לשלב הזה.</p>
  ) : push === "denied" ? (
    <p className="row-sub">ההתראות חסומות בהגדרות הדפדפן. כדי להפעיל אותן: הגדרות האתר ← התראות ← לאפשר, ולאחר מכן לרענן את הדף.</p>
  ) : (
    <button type="button" className={both ? "btn btn--secondary btn--block" : "btn btn--primary btn--block"} onClick={turnOnPush} disabled={busy}>
      {busy ? "רק רגע…" : "הפעלת התראות"}
    </button>
  );

  // החלון תמיד קיים (סגור), כדי שפתיחה שלו לא תהיה גם הרכבה שלו
  return (
    <Sheet open={open} onClose={later} title={both ? "שני צעדים קטנים לפני שמתחילים" : "צעד אחרון לפני שמתחילים"}>
      <p style={{ marginTop: 0 }}>
        {both
          ? "כדי לא להחמיץ מקום שמתפנה, שינוי שעה או שיעור שבוטל, מומלץ לשמור את האפליקציה במסך הבית ולהפעיל התראות."
          : installed
            ? "כדי לא להחמיץ מקום שמתפנה, שינוי שעה או שיעור שבוטל, מומלץ להפעיל התראות לטלפון."
            : "כדי שההתראות יגיעו בזמן והאפליקציה תהיה תמיד בהישג יד, מומלץ לשמור אותה במסך הבית."}
      </p>
      {both ? (
        <ol className="setup-steps">
          <li className={installed ? "is-done" : ""}>
            <div className="setup-head">
              {installed ? <Check /> : <span className="setup-num" aria-hidden="true">1</span>}
              <strong>שמירה במסך הבית</strong>
            </div>
            {installBody}
          </li>
          <li className={pushDone ? "is-done" : ""}>
            <div className="setup-head">
              {pushDone ? <Check /> : <span className="setup-num" aria-hidden="true">2</span>}
              <strong>התראות לטלפון</strong>
            </div>
            {pushBody}
          </li>
        </ol>
      ) : (
        <div className="setup-steps setup-steps--single">
          <div className={(installed ? pushDone : installed) ? "setup-one is-done" : "setup-one"}>
            <div className="setup-head">
              {(installed ? pushDone : installed) && <Check />}
              <strong>{installed ? "התראות לטלפון" : "שמירה במסך הבית"}</strong>
            </div>
            {installed ? pushBody : installBody}
          </div>
        </div>
      )}
      <div className="btn-row">
        {installed && pushDone ? (
          <button type="button" className="btn btn--primary btn--block" onClick={() => setOpen(false)}>אפשר להתחיל</button>
        ) : (
          <button type="button" className="btn btn--ghost btn--block" onClick={later}>מאוחר יותר</button>
        )}
      </div>
    </Sheet>
  );
}
