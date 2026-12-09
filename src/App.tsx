import { useCallback, useEffect, useState, type ReactElement } from "react";
import { api, type Session } from "./lib/api";
import { errorMessage } from "./lib/errors";
import { registerServiceWorker } from "./lib/push";
import { balanceText, summarize, type Balance } from "./lib/balance";
import type { Profile } from "./lib/types";
import { AskProvider, CalendarIcon, GaugeIcon, ListIcon, Loading, PeopleIcon, TicketIcon, ToastProvider } from "./components/ui";
import { Login } from "./screens/Login";
import { ChangePassword } from "./screens/ChangePassword";
import { Pending } from "./screens/Pending";
import { HealthForm } from "./screens/HealthForm";
import { Schedule } from "./screens/Schedule";
import { MyClasses } from "./screens/MyClasses";
import { MyCard } from "./screens/MyCard";
import { ControlRoom, type AdminTab } from "./admin/ControlRoom";
import { useNavTab } from "./lib/backNav";
import { AppHeader } from "./components/Brand";
import { FirstSetup } from "./components/FirstSetup";
import { Shop } from "./admin/Shop";
import { Members } from "./admin/Members";
import { Classes } from "./admin/Classes";

type Tab = "schedule" | "mine" | "card";
const TABS: { id: Tab; label: string; Icon: () => ReactElement }[] = [
  { id: "schedule", label: "לוח שיעורים", Icon: CalendarIcon },
  { id: "mine", label: "השיעורים שלי", Icon: ListIcon },
  { id: "card", label: "הכרטיסייה", Icon: TicketIcon },
];
/** בסרגל התחתון: הכרטיסייה היא לשונית פנימית בתוך "השיעורים שלי" */
const BAR_TABS = TABS.filter((t) => t.id !== "card");

export function App() {
  return (
    <ToastProvider>
      <AskProvider>
      <a className="skip-link" href="#main">דילוג לתוכן</a>
      <Gate />
      </AskProvider>
    </ToastProvider>
  );
}

function Gate() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [hasHealth, setHasHealth] = useState<boolean | null>(null);
  const [showHealth, setShowHealth] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getSession().then(setSession);
    return api.onAuthChange(setSession);
  }, []);

  const loadProfile = useCallback(async () => {
    setError(null);
    try {
      const [p, h] = await Promise.all([api.getMyProfile(), api.hasHealthDeclaration()]);
      setProfile(p);
      setHasHealth(h);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  // Supabase שולחת אירוע גם ברענון טוקן ובחזרה ללשונית. טוענים מחדש רק כשהמשתמש עצמו מתחלף,
  // אחרת טופס שבאמצע מילוי (הצהרת בריאות) מתאפס.
  const uid = session ? session.user.id : null;
  useEffect(() => {
    if (uid) loadProfile();
    else {
      setProfile(null);
      setHasHealth(null);
    }
  }, [uid, loadProfile]);

  // מסך הפתיחה (ב-index.html) נעלם כשיש מה להציג
  const ready = session !== undefined && (!session || !!error || (!!profile && hasHealth !== null));
  useEffect(() => { if (ready) (window as { hideSplash?: () => void }).hideSplash?.(); }, [ready]);

  if (session === undefined) return <Loading />;
  if (!session) return <Login />;
  if (error)
    return (
      <main id="main" className="page page--plain">
        <p className="notice notice--error" role="alert">{error}</p>
        <button type="button" className="btn btn--primary btn--block" onClick={loadProfile}>לנסות שוב</button>
      </main>
    );
  if (!profile || hasHealth === null) return <Loading />;
  if (profile.must_change_password) return <ChangePassword onDone={loadProfile} />;
  if (profile.role === "admin" && profile.status === "active") return <AdminMain profile={profile} />;
  if (showHealth || (profile.status === "active" && !hasHealth))
    return (
      <HealthForm
        profile={profile}
        onDone={() => { setShowHealth(false); loadProfile(); }}
        onCancel={hasHealth ? () => setShowHealth(false) : undefined}
      />
    );
  if (profile.status !== "active") return <Pending profile={profile} hasHealth={hasHealth} onFillHealth={() => setShowHealth(true)} />;
  return <Main profile={profile} onProfileSaved={loadProfile} onUpdateHealth={() => setShowHealth(true)} />;
}

const isTab = (t: string) => TABS.some((x) => x.id === t);
const isAdminTab = (t: string) => ADMIN_TABS.some((x) => x.id === t);

/** לשונית פתיחה מהקישור (לחיצה על התראה על מקום שהתפנה מובילה ל-?tab=mine) */
let startTab: string | null | undefined;
/** הלשונית מהקישור נקראת פעם אחת, גם אם React קורא לפונקציה פעמיים */
function tabFromUrl(): string | null {
  if (startTab === undefined) startTab = new URLSearchParams(window.location.search).get("tab");
  return startTab;
}

function initialTab(): Tab {
  const t = tabFromUrl();
  if (t) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  return TABS.some((x) => x.id === t) ? (t as Tab) : "schedule";
}

function Main({ profile, onProfileSaved, onUpdateHealth }: { profile: Profile; onProfileSaved: () => void; onUpdateHealth: () => void }) {
  const [tab, setTab] = useNavTab<Tab>(initialTab, isTab, "schedule");
  const [refreshKey, setRefreshKey] = useState(0);
  const [balance, setBalance] = useState<Balance | null>(null);
  const bump = () => setRefreshKey((k) => k + 1);

  // כמה כניסות נשארו: מוצג בראש כל מסך ועל הלשונית
  useEffect(() => {
    api.getMyEntitlements().then((e) => setBalance(summarize(e))).catch(() => {});
  }, [refreshKey]);
  const chip = balance && <BalanceChip balance={balance} onOpen={() => setTab("card")} />;

  useEffect(() => {
    const t = TABS.find((x) => x.id === tab)!;
    document.title = `${t.label} · יוגה עם ליאור`;
    window.scrollTo(0, 0);
  }, [tab]);

  // "השיעורים שלי" ו"הכרטיסייה" באותו מקום, עם מתג ביניהן
  const switcher = (
    <div className="segment" role="tablist" aria-label="השיעורים שלי">
      <button type="button" role="tab" aria-selected={tab === "mine"} onClick={() => setTab("mine")}>שיעורים</button>
      <button type="button" role="tab" aria-selected={tab === "card"} onClick={() => setTab("card")}>
        כרטיסייה
        {balance && balance.entries !== null && <span className={`segment-count${balance.entries === 0 ? " is-empty" : ""}`}>{balance.entries}</span>}
      </button>
    </div>
  );

  return (
    <>
      <AppHeader />
      {tab === "schedule" && <Schedule onChanged={bump} balance={chip} name={profile.full_name} onBuy={(target) => {
        sessionStorage.setItem("scroll-to", "shop");
        sessionStorage.removeItem("shop-workshop");
        if (typeof target === "object") { sessionStorage.setItem("shop-mode", "workshop"); sessionStorage.setItem("shop-workshop", target.workshop); }
        else if (target) sessionStorage.setItem("shop-mode", target); else sessionStorage.removeItem("shop-mode");
        setTab("card");
      }} />}
      {tab === "mine" && <MyClasses refreshKey={refreshKey} onChanged={bump} balance={chip} name={profile.full_name} switcher={switcher} />}
      {tab === "card" && <MyCard profile={profile} refreshKey={refreshKey} onProfileSaved={onProfileSaved} onChanged={bump} onUpdateHealth={onUpdateHealth} switcher={switcher} balance={chip} onLeaveBuy={() => setTab("schedule")} />}
      <FirstSetup />
      <nav className="tabbar" aria-label="ניווט ראשי">
        <ul>
          {BAR_TABS.map(({ id, label, Icon }) => {
            const here = tab === id || (id === "mine" && tab === "card");
            return (
              <li key={id}>
                <button type="button" aria-current={here ? "page" : undefined} onClick={() => setTab(id)}>
                  <span className="tab-icon">
                    <Icon />
                    {id === "mine" && balance && balance.entries !== null && (
                      <span className={`tab-count${balance.entries === 0 ? " is-empty" : ""}`} aria-hidden="true">{balance.entries}</span>
                    )}
                  </span>
                  {label}
                  {id === "mine" && balance && <span className="visually-hidden">, {balanceText(balance)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

const ADMIN_TABS: { id: AdminTab; label: string; Icon: () => ReactElement }[] = [
  { id: "room", label: "חדר בקרה", Icon: GaugeIcon },
  { id: "members", label: "לקוחות", Icon: PeopleIcon },
  { id: "classes", label: "שיעורים", Icon: CalendarIcon },
  { id: "shop", label: "חנות", Icon: TicketIcon },
];

/** לשונית פתיחה מהקישור (למשל לחיצה על התראה מובילה ל-?tab=members) */
function initialAdminTab(): AdminTab {
  const t = tabFromUrl();
  if (t) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  return ADMIN_TABS.some((x) => x.id === t) ? (t as AdminTab) : "room";
}

function AdminMain({ profile }: { profile: Profile }) {
  const [tab, setTab] = useNavTab<AdminTab>(initialAdminTab, isAdminTab, "room");

  useEffect(() => {
    registerServiceWorker();
  }, []);

  useEffect(() => {
    const t = ADMIN_TABS.find((x) => x.id === tab)!;
    document.title = `${t.label} · יוגה עם ליאור`;
    window.scrollTo(0, 0);
  }, [tab]);

  return (
    <>
      <AppHeader />
      {tab === "room" && <ControlRoom name={profile.full_name} go={setTab} />}
      {tab === "members" && <Members />}
      {tab === "classes" && <Classes />}
      {tab === "shop" && <Shop />}
      <nav className="tabbar" aria-label="ניווט ניהול">
        <ul>
          {ADMIN_TABS.map(({ id, label, Icon }) => (
            <li key={id}>
              <button type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
                <Icon />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

/** שורת יתרה קטנה בראש המסך. לחיצה פותחת את הכרטיסייה. */
function BalanceChip({ balance, onOpen }: { balance: Balance; onOpen: () => void }) {
  const empty = balance.entries === 0;
  // בלוק שעם: המספר גדול והמילה מתחתיו. בלי מספר (מנוי וכד') מוצג הטקסט המלא.
  return (
    <button type="button" className={`balance-chip${empty ? " is-empty" : ""}`} onClick={onOpen}>
      {balance.entries !== null ? (
        <>
          <span className="balance-big" aria-hidden="true">{balance.entries}</span>
          <span className="balance-n" aria-hidden="true">{balance.entries === 1 ? "כניסה" : "כניסות"}</span>
          <span className="visually-hidden">{balanceText(balance)}</span>
        </>
      ) : (
        <span className="balance-n">{balanceText(balance)}</span>
      )}
      <span className="visually-hidden">. מעבר לכרטיסייה</span>
    </button>
  );
}
