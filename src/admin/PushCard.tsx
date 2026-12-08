import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { disablePush, enablePush, getPushState, type PushState } from "../lib/push";
import { useToast, Collapse } from "../components/ui";
import { InstallHelpButton } from "../components/InstallGuide";

const TEXT = {
  admin: {
    on: "מכשיר זה מקבל התראות על בקשות הצטרפות והזמנות חדשות.",
    off: "הודעה לטלפון על כל בקשת הצטרפות חדשה והזמנה חדשה.",
  },
  member: {
    on: "מכשיר זה יקבל הודעה כשמתפנה מקום בשיעור שבו נרשמת לרשימת ההמתנה.",
    off: "הודעה לטלפון כשמתפנה מקום בשיעור מלא, כדי לא להחמיץ את התור.",
  },
};

/** כרטיס הפעלת התראות לטלפון. בחדר הבקרה (מנהלת) ובכרטיסייה שלי (מתאמנת). */
export function PushCard({ audience = "admin" }: { audience?: "admin" | "member" }) {
  const text = TEXT[audience];
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    getPushState().then(setState).catch(() => setState("unsupported"));
  }, []);

  async function turnOn() {
    setBusy(true);
    try {
      const s = await enablePush();
      setState(s);
      if (s === "on") {
        const r = await api.sendTestPush();
        toast(r.sent > 0 ? "ההתראות הופעלו, ונשלחה התראת בדיקה לטלפון." : "ההתראות הופעלו.");
      }
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      const r = await api.sendTestPush();
      toast(r.sent > 0 ? "נשלחה התראת בדיקה." : "לא נמצא מכשיר פעיל. מומלץ לכבות ולהפעיל מחדש.");
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    try {
      setState(await disablePush());
      toast("ההתראות כובו במכשיר זה.");
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (state === null || state === "unsupported") return null;

  return (
    <Collapse id="push" title="התראות לטלפון">
      <div className="card stack">
        {state === "on" && (
          <>
            <p style={{ margin: 0 }}>{text.on}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn btn--secondary" onClick={test} disabled={busy}>שליחת התראת בדיקה</button>
              <button type="button" className="btn btn--ghost" onClick={turnOff} disabled={busy}>כיבוי במכשיר זה</button>
            </div>
          </>
        )}
        {state === "off" && (
          <>
            <p style={{ margin: 0 }}>{text.off}</p>
            <button type="button" className="btn btn--primary btn--block" onClick={turnOn} disabled={busy}>
              {busy ? "רק רגע…" : "הפעלת התראות"}
            </button>
          </>
        )}
        {state === "needs-install" && (
          <>
            <p style={{ margin: 0 }}>באייפון, ההתראות פועלות רק כשהאפליקציה נפתחת מהסמל שבמסך הבית.</p>
            <InstallHelpButton label="הוספה למסך הבית: הסבר" />
          </>
        )}
        {state === "denied" && (
          <p className="notice notice--warn" style={{ margin: 0 }}>
            ההתראות חסומות בהגדרות הטלפון. כדי לאפשר אותן: הגדרות ← התראות ← יוגה עם ליאור, ולאחר מכן לרענן את הדף.
          </p>
        )}
      </div>
    </Collapse>
  );
}
