import { BrandWord } from "../components/Brand";
import { api } from "../lib/api";
import type { Profile } from "../lib/types";

export function Pending({ profile, hasHealth, onFillHealth }: { profile: Profile; hasHealth: boolean; onFillHealth: () => void }) {
  const blocked = profile.status === "blocked";
  return (
    <main id="main" className="page page--plain">
      <div className="brand">
        <img src="/logo-sage.svg" alt="" />
        <BrandWord as="p" />
      </div>
      {blocked ? (
        <>
          <h1>החשבון אינו פעיל כרגע</h1>
          <p>אם נראה לך שמדובר בטעות, ניתן לפנות לליאור.</p>
        </>
      ) : (
        <>
          <h1>{profile.full_name ? `שלום ${profile.full_name.split(" ")[0]},` : "שלום,"} תודה שנרשמת</h1>
          <p>ליאור תאשר את החשבון בקרוב, ולאחר מכן ניתן יהיה להירשם לשיעורים.</p>
          {hasHealth ? (
            <p className="notice notice--ok">הצהרת הבריאות התקבלה. אין צורך בפעולה נוספת.</p>
          ) : (
            <>
              <p className="notice notice--info">בינתיים ניתן כבר למלא את הצהרת הבריאות, כדי שהכול יהיה מוכן.</p>
              <button type="button" className="btn btn--primary btn--block" onClick={onFillHealth}>
                מילוי הצהרת בריאות
              </button>
            </>
          )}
        </>
      )}
      <button type="button" className="btn btn--ghost btn--block" style={{ marginTop: "1rem" }} onClick={() => api.signOut()}>
        יציאה
      </button>
    </main>
  );
}
