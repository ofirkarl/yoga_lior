import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { ageFrom, dayKey, formatDate, formatMoney, METHOD_LABEL, whatsappUrl } from "../lib/format";
import type { Entitlement, HealthAnswers, HealthRecord, Member, Order, PaymentMethod, Product } from "../lib/types";
import { answerText, fromStored, HEALTH_QUESTIONS, validateHealth, type HealthErrors } from "../lib/health";
import { HealthFields } from "../components/HealthFields";
import { ShareCredentials } from "./ShareCredentials";
import { Field, Loading, Sheet, useAsk, useToast } from "../components/ui";
import { downloadCsv, membersCsv, Migration } from "./Migration";

const today = () => dayKey(new Date().toISOString());
const activeCards = (m: Member) => m.entitlements.filter((e) => e.status === "active" && e.valid_until >= today());
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

type CardFilter = "all" | "valid" | "none";
const FILTERS: { id: CardFilter; label: string }[] = [
  { id: "all", label: "כולם" },
  { id: "valid", label: "בתוקף" },
  { id: "none", label: "לא בתוקף" },
];

/** חדר הבקרה פותח את הלשונית עם סינון מוכן (לחיצה על "כרטיסיות בתוקף") */
export function openMembersWith(filter: CardFilter) {
  sessionStorage.setItem("members-filter", filter);
}
function initialFilter(): CardFilter {
  const v = sessionStorage.getItem("members-filter");
  sessionStorage.removeItem("members-filter");
  return v === "valid" || v === "none" ? v : "all";
}

export function Members() {
  const toast = useToast();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [filter, setFilter] = useState<CardFilter>(initialFilter);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [m, p] = await Promise.all([api.listMembers(), api.listProducts()]);
      setMembers(m);
      setProducts(p);
    } catch (e) {
      setError(errorMessage(e));
      setMembers([]);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = members ?? [];
    return s ? list.filter((m) => [m.full_name, m.phone, m.email, m.username].some((v) => v?.toLowerCase().includes(s))) : list;
  }, [members, q]);
  const pending = filtered.filter((m) => m.status === "pending");
  const activeAll = filtered.filter((m) => m.status === "active" && !m.archived_at);
  const active = filter === "all" ? activeAll
    : activeAll.filter((m) => (activeCards(m).length > 0) === (filter === "valid"));
  const allActive = (members ?? []).filter((m) => m.status === "active" && !m.archived_at);
  const withCard = allActive.filter((m) => activeCards(m).length > 0).length;
  const archived = filtered.filter((m) => m.archived_at && (m.status === "active" || m.deleted_at));
  const blocked = filtered.filter((m) => m.status === "blocked" && !m.deleted_at);
  const open = members?.find((m) => m.id === openId) ?? null;

  async function setStatus(m: Member, status: "active" | "blocked") {
    try {
      await api.setMemberStatus(m.id, status);
      toast(status === "active" ? `החשבון של ${m.full_name || "הלקוח"} אושר.` : `החשבון של ${m.full_name || "הלקוח"} נחסם.`);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  async function setArchived(m: Member, archivedNow: boolean) {
    const who = m.full_name || "הלקוח";
    try {
      await api.setArchived(m.id, archivedNow);
      toast(archivedNow ? `${who} עבר לארכיון.` : `${who} חזר לרשימת הפעילים.`);
      setOpenId(null);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  async function remove(m: Member) {
    const who = m.full_name || m.username || "הלקוח";
    try {
      await api.deleteMember(m.id);
      toast(`${who} נמחק והועבר לארכיון. ניתן לשחזר משם.`);
      setOpenId(null);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  async function restore(m: Member) {
    const who = m.full_name || m.username || "הלקוח";
    try {
      await api.restoreMember(m.id);
      toast(`${who} שוחזר והוחזר לרשימת הלקוחות.`);
      setOpenId(null);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  async function purge(m: Member) {
    const who = m.full_name || m.username || "הלקוח";
    try {
      const r = await api.purgeMember(m.id);
      toast(r === "deleted" ? `${who} נמחק לצמיתות.` : `הפרטים של ${who} נמחקו לצמיתות. התשלומים נשמרו ללא שם.`);
      setOpenId(null);
      await load();
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  return (
    <main id="main" className="page">
      <header className="hello">
        <div>
          <h1>לקוחות</h1>
          <p className="hello-date" style={{ margin: "4px 0 0" }}>
            {members ? `${allActive.length} לקוחות, ${withCard} עם כרטיסייה בתוקף${pending.length ? ` · ${pending.length} ממתינים לאישור` : ""}` : "\u00a0"}
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="icon-btn icon-btn--primary" onClick={() => setCreating(true)} aria-label="חשבון חדש" title="חשבון חדש">
            <svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
          <button type="button" className="icon-btn" onClick={() => setMoreOpen(true)} aria-label="פעולות נוספות" title="פעולות נוספות">
            <svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true" fill="currentColor"><circle cx="4" cy="10" r="1.8" /><circle cx="10" cy="10" r="1.8" /><circle cx="16" cy="10" r="1.8" /></svg>
          </button>
        </div>
      </header>

      <div className="search">
        <Field label="חיפוש לפי שם, טלפון או אימייל">
          {({ id }) => (
            <div className="search-box">
              <input id={id} className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
              {q && (
                <button type="button" className="search-clear" aria-label="ניקוי החיפוש" title="ניקוי החיפוש"
                  onClick={() => { setQ(""); document.getElementById(id)?.focus(); }}>
                  <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                </button>
              )}
            </div>
          )}
        </Field>
      </div>


      {error && <p className="notice notice--error" role="alert">{error}</p>}

      {members === null ? <Loading /> : (
        <>
          {pending.length > 0 && (
            <section aria-labelledby="pend">
              <div className="section-title"><h2 id="pend">ממתינות לאישור</h2></div>
              {pending.map((m) => (
                <article key={m.id} className="card" aria-labelledby={`p-${m.id}`}>
                  <h3 id={`p-${m.id}`} className="class-title">{m.full_name || "ללא שם"}</h3>
                  <p className="row-sub">{[m.email, m.phone].filter(Boolean).join(" · ") || "אין פרטי קשר"}</p>
                  <div className="btn-row">
                    <button type="button" className="btn btn--primary" onClick={() => setStatus(m, "active")}>
                      אישור<span className="visually-hidden"> של {m.full_name}</span>
                    </button>
                    <button type="button" className="btn btn--ghost" onClick={() => setOpenId(m.id)}>פרטים</button>
                  </div>
                </article>
              ))}
            </section>
          )}

          <section aria-labelledby="act">
            <h2 id="act" className="visually-hidden">רשימת הלקוחות</h2>
            <div className="segment segment--3" role="group" aria-label="סינון לפי כרטיסייה">
              {FILTERS.map((f) => (
                <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label}
                  <span className="segment-num">{f.id === "all" ? activeAll.length : f.id === "valid" ? activeAll.filter((m) => activeCards(m).length > 0).length : activeAll.filter((m) => activeCards(m).length === 0).length}</span>
                </button>
              ))}
            </div>
            <div className="card">
              {active.length === 0 ? <p className="empty">{q ? "לא נמצאו תוצאות." : filter === "valid" ? "אין לקוחות עם כרטיסייה בתוקף." : filter === "none" ? "לכל הלקוחות יש כרטיסייה בתוקף." : "טרם נוספו לקוחות."}</p> : (
                <ul className="row-list">
                  {active.map((m) => {
                    const cards = activeCards(m);
                    return (
                      <li key={m.id} style={{ padding: 0 }}>
                        <button type="button" className="member-btn" onClick={() => setOpenId(m.id)}>
                          <span className="member-name">{m.full_name || m.username || "ללא שם"}</span>
                          <span className="row-sub">
                            {cards.length === 0 ? lastCardText(m) : cards.map((c) =>
                              `${c.entries_left ?? "∞"} כניסות · עד ${formatDate(c.valid_until)}`).join(" | ")}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {archived.length > 0 && (
            <details className="card" open={!!q.trim()}>
              <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: 44, display: "flex", alignItems: "center" }}>ארכיון ({archived.length})</summary>
              <p className="row-sub" style={{ margin: "4px 0 8px" }}>לקוחות בארכיון אינם חסומים, ואם יירשמו שוב לשיעור יחזרו לרשימה אוטומטית. לקוחות שנמחקו אינם יכולים להתחבר, וניתן לשחזר אותם.</p>
              <ul className="row-list">
                {archived.map((m) => (
                  <li key={m.id} style={{ padding: 0 }}>
                    <button type="button" className="member-btn" onClick={() => setOpenId(m.id)}>
                      <span className="member-name">{m.full_name || m.username || "ללא שם"}</span>
                      <span className="row-sub">{m.deleted_at ? `נמחק ב-${formatDate(m.deleted_at.slice(0, 10))}` : `בארכיון מ-${formatDate(m.archived_at!.slice(0, 10))}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {blocked.length > 0 && (
            <details className="card">
              <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: 44, display: "flex", alignItems: "center" }}>חסומות ({blocked.length})</summary>
              <ul className="row-list">
                {blocked.map((m) => (
                  <li key={m.id} style={{ padding: 0 }}>
                    <button type="button" className="member-btn" onClick={() => setOpenId(m.id)}>
                      <span className="member-name">{m.full_name || "ללא שם"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      <Sheet open={!!open} onClose={() => setOpenId(null)} title={open?.full_name || open?.username || "לקוח"} titleNote={open?.full_name && open.username ? open.username : null}>
        {open && <MemberDetail m={open} products={products} onChanged={load} onStatus={(s) => setStatus(open, s)} onArchive={(v) => setArchived(open, v)} onDelete={() => remove(open)}
          onRestore={() => restore(open)} onPurge={() => purge(open)} />}
        <button type="button" className="btn btn--ghost btn--block" style={{ marginTop: "1rem" }} onClick={() => setOpenId(null)}>סגירה</button>
      </Sheet>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="פעולות נוספות">
        <div className="stack">
          <button type="button" className="btn btn--secondary btn--block" disabled={!members?.length}
            onClick={() => { downloadCsv(`yoga-lior-backup-${new Date().toISOString().slice(0, 10)}.csv`, membersCsv(members ?? [])); setMoreOpen(false); }}>
            גיבוי לקובץ אקסל
          </button>
          <button type="button" className="btn btn--secondary btn--block" onClick={() => { setMoreOpen(false); setMigrating(true); }}>העברת יתרות מארבוקס</button>
          <button type="button" className="btn btn--ghost btn--block" onClick={() => setMoreOpen(false)}>סגירה</button>
        </div>
      </Sheet>

      <Sheet open={migrating} onClose={() => setMigrating(false)} title="העברת יתרות מארבוקס">
        {migrating && <Migration members={members ?? []} onChanged={load} />}
        <button type="button" className="btn btn--ghost btn--block" style={{ marginTop: "1rem" }} onClick={() => setMigrating(false)}>סגירה</button>
      </Sheet>

      <Sheet open={creating} onClose={() => setCreating(false)} title="חשבון חדש">
        {creating && <CreateUser onDone={load} onClose={() => setCreating(false)} />}
      </Sheet>
    </main>
  );
}

function MemberDetail({ m, products, onChanged, onStatus, onArchive, onDelete, onRestore, onPurge }: {
  m: Member; products: Product[]; onChanged: () => Promise<void>; onStatus: (s: "active" | "blocked") => void;
  onArchive: (archived: boolean) => void; onDelete: () => void; onRestore: () => void; onPurge: () => void;
}) {
  const toast = useToast();
  const ask = useAsk();
  const [health, setHealth] = useState<HealthRecord | null | undefined>(undefined);
  const [editingHealth, setEditingHealth] = useState(false);
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [amount, setAmount] = useState(String(products[0]?.price_ils ?? ""));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [tempPw, setTempPw] = useState<string | null>(null);

  const [receipts, setReceipts] = useState<Order[]>([]);
  const [receiptFor, setReceiptFor] = useState<Order | null>(null);
  const [receiptEmail, setReceiptEmail] = useState("");

  const age = ageFrom(health?.answers.birth_date);
  const healthEmail = health?.answers.email && isEmail(health.answers.email) ? health.answers.email.trim() : null;
  const [editingEmail, setEditingEmail] = useState(false);
  const [emailDraft, setEmailDraft] = useState("");

  async function saveEmail(v: string) {
    if (!isEmail(v)) return;
    setBusy(true);
    try {
      await api.setMemberEmail(m.id, v.trim().toLowerCase());
      toast("האימייל נשמר. מעתה הקבלות יישלחו אליו.");
      setEditingEmail(false);
      setEmailDraft("");
      await onChanged();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    api.getHealthDeclaration(m.id).then(setHealth).catch(() => setHealth(null));
    api.getMemberReceipts(m.id).then(setReceipts).catch(() => setReceipts([]));
  }, [m.id]);

  async function sendReceipt(e: FormEvent) {
    e.preventDefault();
    if (!receiptFor) return;
    setBusy(true);
    try {
      const to = await api.sendReceipt(receiptFor.id, receiptEmail.trim() || undefined);
      toast(`הקבלה נשלחה ל-${to}.`);
      setReceiptFor(null);
      setReceipts(await api.getMemberReceipts(m.id));
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const cards = m.entitlements.filter((e) => e.status === "active" && e.valid_until >= today());
  const old = m.entitlements.filter((e) => !cards.includes(e));

  async function pay(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.recordPayment({ userId: m.id, productId, method, amount: Number(amount), note: note || undefined });
      const p = products.find((x) => x.id === productId);
      toast(`נרשם תשלום של ${formatMoney(Number(amount))}. ${p?.name ?? "הכרטיסייה"} נפתחה.`);
      setNote("");
      await onChanged();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetCard(ent: Entitlement) {
    const reason = await ask({
      title: "איפוס הכרטיסייה",
      message: `${c_title(ent)}. הכרטיסייה תיסגר עם אפס כניסות ולא תהיה זמינה להרשמה. הרשמות קיימות לא ישתנו.`,
      input: "סיבה (לא חובה)",
      optional: true,
      confirm: "איפוס",
      danger: true,
    });
    if (reason === null) return;
    try {
      await api.resetEntitlement(ent.id, reason);
      toast("הכרטיסייה אופסה.");
      await onChanged();
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  async function adjust(ent: Entitlement, delta: number) {
    const reason = await ask({
      title: delta > 0 ? "הוספת כניסה" : "הורדת כניסה",
      message: c_title(ent),
      input: "סיבה (לא חובה)",
      optional: true,
      confirm: delta > 0 ? "הוספה" : "הורדה",
    });
    if (reason === null) return;
    try {
      await api.adjustEntitlement(ent.id, delta, null, reason);
      toast("הכרטיסייה עודכנה.");
      await onChanged();
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  async function reset() {
    if (!(await ask({ title: "איפוס סיסמה", message: "החשבון ינותק מכל המכשירים, ותיווצר סיסמה זמנית חדשה.", confirm: "איפוס" }))) return;
    try {
      setTempPw((await api.resetPassword(m.id)).temp_password);
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  return (
    <div className="stack">
      {m.deleted_at && (
        <p className="notice notice--info">
          נמחק ב-{formatDate(m.deleted_at.slice(0, 10))}. החשבון נעול, וההרשמות לשיעורים הבאים בוטלו. הפרטים, הכרטיסיות וההיסטוריה נשמרו. ניתן לשחזר בתחתית הדף.
        </p>
      )}
      <div className="member-head">
        {age !== null && <p className="member-age">גיל {age}</p>}
        {m.phone && (
          <p className="member-contact">
            <a href={`tel:${m.phone}`} className="input--ltr">{m.phone}</a>
            <a className="wa-btn" href={whatsappUrl(m.phone)} target="_blank" rel="noopener noreferrer" aria-label={`וואטסאפ ל${m.full_name || "לקוח"}`} title="וואטסאפ">
              <WhatsappIcon />
            </a>
          </p>
        )}
        {m.email && !editingEmail && (
          <p className="member-contact">
            <a href={`mailto:${m.email}`} className="input--ltr">{m.email}</a>
            <button type="button" className="text-btn" onClick={() => { setEmailDraft(m.email ?? ""); setEditingEmail(true); }}>שינוי<span className="visually-hidden"> האימייל</span></button>
          </p>
        )}
        {(!m.email || editingEmail) && (
          <form className="email-edit" onSubmit={(e) => { e.preventDefault(); saveEmail(emailDraft); }} noValidate>
            {!m.email && <p className="notice notice--info" style={{ margin: 0 }}>לא הוזן אימייל, ולכן הקבלות אינן נשלחות אוטומטית. הקבלה עדיין מופקת במורנינג.</p>}
            {!m.email && healthEmail && (
              <p className="row-sub" style={{ margin: 0 }}>
                בהצהרת הבריאות מופיע <span className="input--ltr">{healthEmail}</span>.{" "}
                <button type="button" className="text-btn" onClick={() => saveEmail(healthEmail)} disabled={busy}>שימוש בכתובת זו לקבלות</button>
              </p>
            )}
            <Field label="אימייל לקבלות" error={emailDraft.trim() && !isEmail(emailDraft) ? "כתובת האימייל אינה תקינה" : undefined}>
              {({ id, describedBy }) => (
                <input id={id} className="input input--ltr" type="email" inputMode="email" autoCapitalize="off" value={emailDraft}
                  aria-describedby={describedBy} onChange={(e) => setEmailDraft(e.target.value)} />
              )}
            </Field>
            <div className="btn-row" style={{ marginTop: 0 }}>
              <button type="submit" className="btn btn--primary" disabled={busy || !isEmail(emailDraft)}>שמירת האימייל</button>
              {editingEmail && <button type="button" className="btn btn--ghost" onClick={() => setEditingEmail(false)}>ביטול</button>}
            </div>
          </form>
        )}
      </div>

      <section aria-labelledby="cards-h">
        <h3 id="cards-h">כרטיסיות</h3>
        {cards.length === 0 && <p className="row-sub">אין כרטיסייה בתוקף.</p>}
        {cards.map((c) => (
          <div key={c.id} className="card" style={{ marginBottom: ".5rem" }}>
            <p className="card-kind">{c.title}</p>
            <dl className="card-facts">
              <div>
                <dt>נשארו</dt>
                <dd>{c.entries_left === null ? "ללא הגבלה" : <><strong className="card-left">{c.entries_left}</strong> מתוך {c.entries_total} כניסות</>}</dd>
              </div>
              <div>
                <dt>בתוקף עד</dt>
                <dd>{formatDate(c.valid_until)}</dd>
              </div>
            </dl>
            {c.entries_left !== null && (
              <div className="btn-row">
                <button type="button" className="btn btn--ghost" onClick={() => adjust(c, 1)}>הוספת כניסה</button>
                <button type="button" className="btn btn--ghost" onClick={() => adjust(c, -1)} disabled={c.entries_left === 0}>הורדת כניסה</button>
                <button type="button" className="btn btn--danger" onClick={() => resetCard(c)}>איפוס הכרטיסייה</button>
              </div>
            )}
          </div>
        ))}
        {old.length > 0 && <p className="row-sub">{old.length} כרטיסיות קודמות</p>}
      </section>

      {receipts.length > 0 && (
        <section aria-labelledby="rc-h">
          <h3 id="rc-h">קבלות</h3>
          <ul className="row-list card">
            {receipts.map((o) => (
              <li key={o.id}>
                <div className="row-head">
                  <span>{o.title}<span className="row-sub" style={{ display: "block" }}>
                    {formatDate(o.paid_at ?? o.created_at)} · {o.receipt_sent_at ? `נשלחה במייל ${formatDate(o.receipt_sent_at)}` : "טרם נשלחה במייל"}
                  </span></span>
                  <span className="row-sub">{formatMoney(o.amount_ils)}</span>
                </div>
                {receiptFor?.id === o.id ? (
                  <form className="stack-sm" onSubmit={sendReceipt}>
                    <Field label="כתובת לשליחה" hint={m.email ? `ריק: ל-${m.email}` : "לחשבון זה לא הוזן אימייל. יש להזין כתובת."}>
                      {({ id, describedBy }) => (
                        <input id={id} className="input input--ltr" type="email" value={receiptEmail} aria-describedby={describedBy}
                          onChange={(ev) => setReceiptEmail(ev.target.value)} placeholder={m.email ?? "name@example.com"} />
                      )}
                    </Field>
                    <div className="btn-row">
                      <button type="submit" className="btn btn--primary" disabled={busy || (!m.email && !receiptEmail.trim())}>{busy ? "בשליחה…" : "שליחת הקבלה"}</button>
                      <button type="button" className="btn btn--ghost" onClick={() => setReceiptFor(null)}>חזרה</button>
                    </div>
                  </form>
                ) : (
                  <div className="btn-row" style={{ marginTop: 4 }}>
                    <button type="button" className="btn btn--ghost" onClick={() => { setReceiptEmail(""); setReceiptFor(o); }}>
                      שליחת קבלה במייל<span className="visually-hidden"> על {o.title}</span>
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <form className="card stack" onSubmit={pay} aria-labelledby="pay-h">
        <h3 id="pay-h">רישום תשלום</h3>
        <p className="row-sub">לתשלום שהתקבל מחוץ לאפליקציה. תשלומי Grow נרשמים אוטומטית.</p>
        <Field label="מוצר">
          {({ id }) => (
            <select id={id} className="select" value={productId} onChange={(e) => {
              setProductId(e.target.value);
              const p = products.find((x) => x.id === e.target.value);
              if (p) setAmount(String(p.price_ils));
            }}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatMoney(p.price_ils)}</option>)}
            </select>
          )}
        </Field>
        <Field label="אמצעי תשלום">
          {({ id }) => (
            <select id={id} className="select" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {(["cash", "paybox", "bit", "transfer", "other"] as const).map((k) => <option key={k} value={k}>{METHOD_LABEL[k]}</option>)}
            </select>
          )}
        </Field>
        <Field label="סכום ששולם (₪)">
          {({ id }) => <input id={id} className="input input--ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        </Field>
        <Field label="הערה (לא חובה)">
          {({ id }) => <input id={id} className="input" value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <button type="submit" className="btn btn--primary btn--block" disabled={busy || !productId || !(Number(amount) >= 0)}>
          {busy ? "רק רגע…" : "רישום ופתיחת הכרטיסייה"}
        </button>
      </form>

      <details className="card" open={editingHealth || undefined}>
        <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: 44, display: "flex", alignItems: "center" }}>
          {`הצהרת בריאות${health === undefined ? "" : health ? `, נחתמה ${formatDate(health.signed_at)}` : ", לא מולאה"}`}
        </summary>
        {health && !editingHealth && (
          <>
            {health.edited_at && <p className="row-sub">נערכה על ידי ליאור ב-{formatDate(health.edited_at)}</p>}
            <HealthView a={health.answers} />
          </>
        )}
        {health && editingHealth && (
          <HealthEditor
            m={m}
            record={health}
            onCancel={() => setEditingHealth(false)}
            onSaved={async () => {
              setEditingHealth(false);
              setHealth(await api.getHealthDeclaration(m.id));
              toast("הצהרת הבריאות עודכנה.");
            }}
          />
        )}
        {!editingHealth && health !== undefined && (
          <div className="btn-row">
            {health && <button type="button" className="btn btn--ghost" onClick={() => setEditingHealth(true)}>עריכה</button>}
            <button type="button" className="btn btn--ghost" onClick={async () => {
              const ok = await ask({
                title: health ? "מילוי מחדש של הצהרת הבריאות" : "בקשה למלא הצהרת בריאות",
                message: `בכניסה הבאה לאפליקציה, ${m.full_name || "הלקוח"} יתבקש לעבור על ההצהרה ולחתום עליה מחדש לפני ההמשך. התשובות הקודמות יופיעו ממולאות.`,
                confirm: "שליחת הבקשה",
              });
              if (!ok) return;
              try {
                await api.requestHealthRefill(m.id);
                toast("הבקשה נשמרה. הטופס ייפתח בכניסה הבאה.");
              } catch (e) {
                toast(errorMessage(e));
              }
            }}>{health ? "בקשה למלא מחדש" : "בקשה למלא"}</button>
          </div>
        )}
      </details>

      {tempPw && (
        <div className="notice notice--info">
          <p>סיסמה זמנית חדשה. מומלץ להעביר אותה כעת, כי היא לא תוצג שוב:</p>
          <p className="secret">{tempPw}</p>
          {m.username && <ShareCredentials kind="reset" name={m.full_name} username={m.username} password={tempPw} phone={m.phone} />}
        </div>
      )}

      {m.deleted_at ? (
        <>
          <button type="button" className="btn btn--primary btn--block" onClick={onRestore}>שחזור הלקוח</button>
          <div className="danger-zone">
            <ConfirmButton label="מחיקה לצמיתות" confirmLabel="אישור מחיקה לצמיתות" onConfirm={onPurge}
              note="פעולה זו אינה הפיכה. תשלומים, אם קיימים, יישמרו ללא שם, וכל יתר הפרטים יימחקו." />
          </div>
        </>
      ) : (
        <>
          <div className="btn-row">
            {m.username && <button type="button" className="btn btn--ghost" onClick={reset}>איפוס סיסמה</button>}
            {m.status === "active"
              ? <button type="button" className="btn btn--danger" onClick={async () => (await ask({ title: `חסימת ${m.full_name}`, message: "החשבון לא יוכל להירשם לשיעורים, וההרשמות העתידיות שלו יבוטלו: הכניסות יחזרו לכרטיסייה והמקום יעבור לבא בתור. ניתן לבטל את החסימה בכל רגע, אך ההרשמות לא יחודשו אוטומטית.", confirm: "חסימה", danger: true })) && onStatus("blocked")}>חסימה</button>
              : <button type="button" className="btn btn--primary" onClick={() => onStatus("active")}>{m.status === "pending" ? "אישור" : "ביטול חסימה"}</button>}
            {m.status === "active" && (
              <button type="button" className="btn btn--ghost" onClick={() => onArchive(!m.archived_at)}>
                {m.archived_at ? "החזרה מהארכיון" : "העברה לארכיון"}
              </button>
            )}
          </div>

          <div className="danger-zone">
            <ConfirmButton label="מחיקת הלקוח" confirmLabel="אישור מחיקה" onConfirm={onDelete}
              note="ההרשמות לשיעורים הבאים יבוטלו והחשבון יינעל. הלקוח יועבר לארכיון, וניתן יהיה לשחזר אותו משם." />
          </div>
        </>
      )}
    </div>
  );
}

/** לחיצה ראשונה מחליפה את הכפתור בכפתור אישור; בלי אישור תוך כמה שניות, הוא חוזר */
function ConfirmButton({ label, confirmLabel, note, onConfirm }: { label: string; confirmLabel: string; note: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  function arm() {
    setArmed(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setArmed(false), 6000);
    requestAnimationFrame(() => confirmRef.current?.focus());
  }
  if (!armed) return <button type="button" className="btn btn--danger btn--block" onClick={arm}>{label}</button>;
  return (
    <div role="group" aria-label={label}>
      <p className="row-sub" style={{ margin: "0 0 8px" }} aria-live="polite">{note}</p>
      <div className="btn-row">
        <button ref={confirmRef} type="button" className="btn btn--danger btn--solid" onClick={() => { window.clearTimeout(timer.current); setArmed(false); onConfirm(); }}>{confirmLabel}</button>
        <button type="button" className="btn btn--ghost" onClick={() => { window.clearTimeout(timer.current); setArmed(false); }}>ביטול</button>
      </div>
    </div>
  );
}

function HealthView({ a }: { a: Partial<HealthAnswers> }) {
  const rows: { label: string; value: string; details: string; flagged: boolean }[] = [];
  if (a.birth_date) rows.push({ label: "תאריך לידה", value: formatDate(a.birth_date), details: "", flagged: false });
  const practiced = answerText(a, "practiced_before");
  if (practiced) rows.push({ label: "תרגלה יוגה בעבר", ...practiced });
  for (const q of HEALTH_QUESTIONS) {
    const r = answerText(a, q.key);
    if (r) rows.push({ label: q.short, ...r });
  }
  return (
    <dl className="qa">
      {rows.map((r) => (
        <div key={r.label} className={r.flagged ? "qa-flag" : undefined}>
          <dt>{r.label}</dt>
          <dd>{r.value}{r.details && <span className="qa-details">{r.details}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** עריכה של ליאור. האישור והחתימה של המתאמן נשארים כמו שהם. */
function HealthEditor({ m, record, onCancel, onSaved }: {
  m: Member; record: HealthRecord; onCancel: () => void; onSaved: () => Promise<void>;
}) {
  const [a, setA] = useState<HealthAnswers>(() => ({ ...fromStored(record.answers, m), declaration_accepted: record.answers.declaration_accepted }));
  const [errors, setErrors] = useState<HealthErrors>({});
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const set = <K extends keyof HealthAnswers>(k: K, v: HealthAnswers[K]) => {
    setA((s) => ({ ...s, [k]: v }));
    if (errors[k as string]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  async function save(ev: FormEvent) {
    ev.preventDefault();
    const e = validateHealth(a, { requireDeclaration: false });
    setErrors(e);
    const firstBad = Object.keys(e)[0];
    if (firstBad) { document.getElementById(`he-${firstBad}`)?.focus(); return; }
    setBusy(true);
    try {
      await api.updateHealthDeclaration(m.id, a);
      await onSaved();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="stack" noValidate style={{ marginTop: 12 }}>
      {record.form_version !== "v2" && (
        <p className="notice notice--info">זו הצהרה בפורמט הקודם. התשובות הקודמות מופיעות למטה לעיון, ויש לסמן כן או לא בכל שאלה.</p>
      )}
      {record.form_version !== "v2" && <HealthView a={record.answers} />}
      <HealthFields a={a} set={set} errors={errors} idPrefix="he" />
      <div className="btn-row">
        <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? "בשמירה…" : "שמירת השינויים"}</button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>ביטול</button>
      </div>
    </form>
  );
}

function CreateUser({ onDone, onClose }: { onDone: () => Promise<void>; onClose: () => void }) {
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ username: string; temp_password: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.createUsernameUser({ username, full_name: fullName, phone });
      if (email.trim()) await api.setMemberEmailByUsername(r.username, email.trim().toLowerCase()).catch(() => {});
      setResult(r);
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (result)
    return (
      <div className="stack">
        <p className="notice notice--ok">החשבון נוצר ואושר. מומלץ לשלוח את הפרטים כעת, כי הסיסמה לא תוצג שוב.</p>
        <p>שם משתמש:</p>
        <p className="secret">{result.username}</p>
        <p>סיסמה זמנית:</p>
        <p className="secret">{result.temp_password}</p>
        <ShareCredentials kind="new" name={fullName} username={result.username} password={result.temp_password} phone={phone.trim() || null} />
        <p className="row-sub">בכניסה הראשונה תתבקש בחירת סיסמה חדשה.</p>
        <button type="button" className="btn btn--primary btn--block" onClick={onClose}>סיום</button>
      </div>
    );

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Field label="שם מלא">
        {({ id }) => <input id={id} className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required />}
      </Field>
      <Field label="שם משתמש" hint="באותיות לועזיות, לדוגמה michal.l">
        {({ id, describedBy }) => (
          <input id={id} className="input input--ltr" value={username} onChange={(e) => setUsername(e.target.value)}
                 aria-describedby={describedBy} autoCapitalize="off" spellCheck={false} required />
        )}
      </Field>
      <Field label="טלפון (לא חובה)">
        {({ id }) => <input id={id} className="input input--ltr" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />}
      </Field>
      <Field label="אימייל (מומלץ)" hint="לכתובת זו יישלחו הקבלות על תשלומים באפליקציה. ללא אימייל, הקבלה נשמרת במורנינג בלבד."
        error={email.trim() && !isEmail(email) ? "כתובת האימייל אינה תקינה" : undefined}>
        {({ id, describedBy }) => (
          <input id={id} className="input input--ltr" type="email" inputMode="email" autoCapitalize="off" value={email}
            aria-describedby={describedBy} onChange={(e) => setEmail(e.target.value)} />
        )}
      </Field>
      {error && <p className="notice notice--error" role="alert">{error}</p>}
      <div className="btn-row">
        <button type="submit" className="btn btn--primary" disabled={busy || !username.trim() || fullName.trim().length < 2 || (!!email.trim() && !isEmail(email))}>
          {busy ? "רק רגע…" : "יצירת חשבון"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>ביטול</button>
      </div>
    </form>
  );
}

const c_title = (e: Entitlement) => `${e.title}, נותרו ${e.entries_left} כניסות`;

function WhatsappIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
    </svg>
  );
}

/** ללקוח בלי כרטיסייה בתוקף: מתי נגמרה האחרונה */
function lastCardText(m: Member): string {
  const last = [...m.entitlements].sort((a, b) => b.valid_until.localeCompare(a.valid_until))[0];
  if (!last) return "טרם נרכשה כרטיסייה";
  if (last.status === "used_up") return `הכרטיסייה נוצלה (עד ${formatDate(last.valid_until)})`;
  return `הכרטיסייה הסתיימה ב-${formatDate(last.valid_until)}`;
}
