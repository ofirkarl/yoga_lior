// שדות הצהרת הבריאות. משמשים את הטופס של המתאמנים ואת העריכה של ליאור.
import type { HealthAnswers, YesNo } from "../lib/types";
import { HEALTH_QUESTIONS, type HealthErrors } from "../lib/health";

type Set = <K extends keyof HealthAnswers>(k: K, v: HealthAnswers[K]) => void;

export function HealthFields({ a, set, errors, idPrefix = "hf" }: {
  a: HealthAnswers; set: Set; errors: HealthErrors; idPrefix?: string;
}) {
  const id = (k: string) => `${idPrefix}-${k}`;
  const err = (k: string) => errors[k] && <p className="error" id={`${id(k)}-err`}>{errors[k]}</p>;
  const described = (k: string) => (errors[k] ? `${id(k)}-err` : undefined);

  const text = (key: keyof HealthAnswers, label: string, opts: { type?: string; multiline?: boolean; ltr?: boolean; auto?: string } = {}) => (
    <div className="field">
      <label htmlFor={id(key)}>{label}</label>
      {opts.multiline ? (
        <textarea id={id(key)} className="textarea" value={String(a[key] ?? "")}
          onChange={(e) => set(key, e.target.value as never)}
          aria-invalid={!!errors[key] || undefined} aria-describedby={described(key)} />
      ) : (
        <input id={id(key)} className={`input${opts.ltr ? " input--ltr" : ""}`} type={opts.type ?? "text"} autoComplete={opts.auto}
          value={String(a[key] ?? "")} onChange={(e) => set(key, e.target.value as never)}
          aria-invalid={!!errors[key] || undefined} aria-describedby={described(key)} />
      )}
      {err(key)}
    </div>
  );

  /** שאלת כן/לא. שום תשובה לא מסומנת מראש. */
  const yesNo = (key: "practiced_before" | (typeof HEALTH_QUESTIONS)[number]["key"], label: string) => (
    <fieldset className="field yes-no" aria-describedby={described(key)} aria-invalid={!!errors[key] || undefined}>
      <legend>{label}</legend>
      <div className="choice-row">
        {(["yes", "no"] as const).map((v, i) => (
          <label className="choice" key={v}>
            <input id={i === 0 ? id(key) : undefined} type="radio" name={id(key)} required
              checked={a[key] === v} onChange={() => set(key, v as YesNo as never)} />
            {v === "yes" ? "כן" : "לא"}
          </label>
        ))}
      </div>
      {err(key)}
    </fieldset>
  );

  return (
    <>
      <h2>פרטים אישיים</h2>
      {text("first_name", "שם פרטי", { auto: "given-name" })}
      {text("last_name", "שם משפחה", { auto: "family-name" })}
      {text("birth_date", "תאריך לידה", { type: "date", auto: "bday" })}
      {text("phone", "טלפון", { type: "tel", ltr: true, auto: "tel" })}
      {text("email", "אימייל (לא חובה)", { type: "email", ltr: true, auto: "email" })}

      <h2>תרגול ובריאות</h2>
      {yesNo("practiced_before", "האם תרגלת יוגה בעבר?")}
      {a.practiced_before === "yes" && text("practice_details", "איזה סוג יוגה, ולמשך כמה זמן?", { multiline: true })}

      {HEALTH_QUESTIONS.map((q) => (
        <div key={q.key} className="stack-sm">
          {yesNo(q.key, q.label)}
          {a[q.key] === "yes" && text(`${q.key}_details`, "פירוט (לא חובה)", { multiline: true })}
        </div>
      ))}
    </>
  );
}
