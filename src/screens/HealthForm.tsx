import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import type { HealthAnswers, Profile } from "../lib/types";
import { emptyAnswers, fromStored, validateHealth, type HealthErrors } from "../lib/health";
import { HealthFields } from "../components/HealthFields";
import { Loading } from "../components/ui";

// השאלות מהטופס הקיים של ליאור. תעודת זהות לא נאספת כאן בכוונה: היא לא נחוצה להרשמה לשיעור,
// ועדיף לא להחזיק מידע רגיש שאין בו צורך.

/**
 * הצהרת בריאות. נפתחת לפני השיעור הראשון, כשליאור מבקשת למלא מחדש,
 * או כשמתאמן בוחר לעדכן (אז יש כפתור חזרה). אם יש הצהרה קודמת, הטופס ממולא ממנה.
 */
export function HealthForm({ profile, onDone, onCancel }: { profile: Profile; onDone: () => void; onCancel?: () => void }) {
  const [a, setA] = useState<HealthAnswers | null>(null);
  const [hadBefore, setHadBefore] = useState(false);
  const [errors, setErrors] = useState<HealthErrors>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    api.getMyHealthDeclaration()
      .then((prev) => { setHadBefore(!!prev); setA(fromStored(prev?.answers, profile)); })
      .catch(() => setA(emptyAnswers(profile)));
  // רק כשהמשתמש מתחלף: עדכון של אובייקט הפרופיל לא מאפס את מה שכבר מולא
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  if (!a) return <Loading />;

  const set = <K extends keyof HealthAnswers>(k: K, v: HealthAnswers[K]) => {
    setA((s) => (s ? { ...s, [k]: v } : s));
    if (errors[k as string]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e = validateHealth(a!, { requireDeclaration: true });
    setErrors(e);
    const firstBad = Object.keys(e)[0];
    if (firstBad) {
      document.getElementById(`hf-${firstBad}`)?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await api.submitHealthDeclaration(a!, `${a!.first_name.trim()} ${a!.last_name.trim()}`);
      onDone();
    } catch (err) {
      setFailure(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="page page--plain">
      <div className="page-header">
        <h1>הצהרת בריאות</h1>
        <p>
          {hadBefore
            ? "התשובות הקודמות כבר ממולאות. מומלץ לעבור עליהן ולעדכן את מה שהשתנה. רק ליאור רואה את התשובות."
            : "ממלאים פעם אחת, לפני השיעור הראשון. רק ליאור רואה את התשובות."}
        </p>
      </div>

      <form onSubmit={submit} className="stack" noValidate>
        <HealthFields a={a} set={set} errors={errors} />

        <div className="card">
          <label className="checkbox-line">
            <input
              id="hf-declaration_accepted"
              type="checkbox"
              checked={a.declaration_accepted}
              onChange={(e) => set("declaration_accepted", e.target.checked)}
              aria-describedby={errors.declaration_accepted ? "hf-declaration_accepted-err" : undefined}
            />
            <span>
              הנני מצהיר/ה בזאת שכל הפרטים שמסרתי נכונים וכי אשמע לנהלי השיעור ולבקשות המורה. כמו כן, אם יחול שינוי
              במצב בריאותי אעדכן את המורה לפני השיעור בו אשתתף. ידוע לי כי יוגה אינה מהווה תחליף לייעוץ ו/או טיפול
              רפואי או פסיכולוגי וכי תוצאות התרגול הינן על אחריותי הבלעדית.
            </span>
          </label>
          {errors.declaration_accepted && <p className="error" id="hf-declaration_accepted-err">{errors.declaration_accepted}</p>}
        </div>

        {failure && <p className="notice notice--error" role="alert">{failure}</p>}
        <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
          {busy ? "בשליחה…" : hadBefore ? "שמירת ההצהרה המעודכנת" : "שליחת ההצהרה"}
        </button>
        {onCancel && (
          <button type="button" className="btn btn--ghost btn--block" onClick={onCancel} disabled={busy}>חזרה ללא שינוי</button>
        )}
      </form>
    </main>
  );
}
