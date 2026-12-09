// שכבת הנתונים. כל פנייה ל-Supabase עוברת מכאן, כדי שהמסכים לא יכירו את פרטי השרת.
// ההרשאות נאכפות בבסיס הנתונים (RLS ופונקציות), לא כאן.
import { createClient, type Session } from "@supabase/supabase-js";
import type {
  AdminSession, AttendMode, ImportedBalance, PaymentIssue, Dashboard, Entitlement, HealthAnswers, Member, MyBooking, Order, PaymentMethod,
  OpenWorkshop, PendingOrder, PendingRefund, WorkshopCancelQuote, Product, Profile, ScheduleItem, ShopProduct, UserStatus,
  ClassRules, HealthRecord, OnlinePayments, Announcement, ClassTemplate, ProductInput, SessionInput, ShelfProduct, TemplateInput, Workshop, WorkshopInput,
} from "./types";
import { HEALTH_VERSION } from "./health";

const url = import.meta.env.VITE_SUPABASE_URL as string;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
});

const USERNAME_DOMAIN = "users.yoga.invalid";

function must<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data;
}

export type { Session };

function toOrder(o: Order & { provider_ref?: string | null }): Order {
  const { provider_ref, ...rest } = o;
  return { ...rest, amount_ils: Number(o.amount_ils), has_receipt: o.status === "paid" && !!provider_ref };
}

export const api = {
  async getSession(): Promise<Session | null> {
    const { data } = await supabase.auth.getSession();
    return data.session;
  },

  onAuthChange(cb: (session: Session | null) => void): () => void {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => cb(session));
    return () => data.subscription.unsubscribe();
  },

  async signInWithGoogle(): Promise<void> {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (error) throw error;
  },

  async signInWithUsername(username: string, password: string): Promise<void> {
    const u = username.trim().toLowerCase();
    const { error } = await supabase.auth.signInWithPassword({ email: `${u}@${USERNAME_DOMAIN}`, password });
    if (error) throw error;
  },

  async signOut(): Promise<void> {
    await supabase.auth.signOut();
  },

  async changePassword(newPassword: string): Promise<void> {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    // אחרי 0022 הסימון יורד בטריגר על החלפת הסיסמה; הקריאה נשארת לתאימות
    must(await supabase.rpc("mark_password_changed"));
  },

  async getMyProfile(): Promise<Profile | null> {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return null;
    return must(
      await supabase
        .from("profiles")
        .select("id, full_name, phone, email, username, role, status, must_change_password")
        .eq("id", u.user.id)
        .single(),
    ) as Profile;
  },

  async updateMyProfile(fields: { full_name: string; phone: string | null }): Promise<void> {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) throw new Error("not_allowed");
    must(await supabase.from("profiles").update(fields).eq("id", u.user.id));
  },

  async hasHealthDeclaration(): Promise<boolean> {
    return must(await supabase.rpc("has_health_declaration")) as boolean;
  },

  /** ההצהרה האחרונה של המשתמש המחובר, כדי למלא ממנה את הטופס כשמעדכנים */
  async getMyHealthDeclaration(): Promise<HealthRecord | null> {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return null;
    return this.getHealthDeclaration(u.user.id);
  },

  async submitHealthDeclaration(answers: HealthAnswers, signature: string): Promise<void> {
    must(await supabase.rpc("submit_health_declaration", { p_answers: answers, p_signature: signature, p_version: HEALTH_VERSION }));
  },

  async getSchedule(from: Date, to: Date): Promise<ScheduleItem[]> {
    return must(
      await supabase.rpc("get_schedule_v2", { p_from: from.toISOString(), p_to: to.toISOString() }),
    ) as ScheduleItem[];
  },

  async bookClass(sessionId: string, mode: AttendMode, autoEnroll = false): Promise<{ status: string }> {
    return must(await supabase.rpc("book_class", { p_session: sessionId, p_mode: mode, p_auto_enroll: autoEnroll })) as { status: string };
  },

  async cancelBooking(bookingId: string): Promise<{ new_status: string; refunded: boolean }> {
    const rows = must(await supabase.rpc("cancel_booking", { p_booking: bookingId })) as {
      new_status: string;
      refunded: boolean;
    }[];
    return rows[0];
  },

  async getWaitlistTiming(): Promise<{ hold: number; open: number }> {
    const row = must(await supabase.from("settings").select("offer_hold_minutes, offer_open_minutes").single()) as {
      offer_hold_minutes: number; offer_open_minutes: number;
    };
    return { hold: row.offer_hold_minutes, open: row.offer_open_minutes };
  },

  async setWaitlistTiming(hold: number, open: number): Promise<void> {
    const rows = must(
      await supabase.from("settings").update({ offer_hold_minutes: hold, offer_open_minutes: open }).eq("id", true).select("id"),
    ) as unknown[];
    if (!rows.length) throw new Error("admin_only");
  },

  async acceptOffer(bookingId: string): Promise<void> {
    must(await supabase.rpc("accept_offer", { p_booking: bookingId }));
  },

  async declineOffer(bookingId: string): Promise<void> {
    must(await supabase.rpc("decline_offer", { p_booking: bookingId }));
  },

  /* ---------- רכישה ---------- */
  async getShop(): Promise<ShopProduct[]> {
    return (must(await supabase.rpc("shop_products")) as ShopProduct[]).map((p) => ({ ...p, price_ils: Number(p.price_ils) }));
  },

  async createOrder(productId: string): Promise<Order> {
    const o = must(await supabase.rpc("create_order", { p_product: productId })) as Order;
    return { ...o, amount_ils: Number(o.amount_ils) };
  },

  /** דף תשלום מקוון (מורנינג). מחזיר את הכתובת שאליה עוברים לתשלום. */
  async startCheckout(productId: string): Promise<string> {
    const { data, error } = await supabase.functions.invoke("morning", { body: { action: "checkout", product_id: productId } });
    if (error) throw await functionError(error);
    return (data as { url: string }).url;
  },

  /** תשלום בדיקה של 1 ₪, למנהלת */
  async startTestPayment(): Promise<string> {
    const { data, error } = await supabase.functions.invoke("morning", { body: { action: "test" } });
    if (error) throw await functionError(error);
    return (data as { url: string }).url;
  },

  async getOrderStatus(orderId: string): Promise<Order["status"] | null> {
    const row = must(await supabase.from("orders").select("status").eq("id", orderId).maybeSingle()) as { status: Order["status"] } | null;
    return row?.status ?? null;
  },

  /** התשלום האחרון שהתקבל באפליקציה (מורנינג), לכרטיס "מצב המערכת" */
  async lastOnlinePayment(): Promise<string | null> {
    const row = must(await supabase.from("orders").select("paid_at").eq("status", "paid").not("provider_ref", "is", null)
      .order("paid_at", { ascending: false }).limit(1).maybeSingle()) as { paid_at: string | null } | null;
    return row?.paid_at ?? null;
  },

  async getOnlinePayments(): Promise<OnlinePayments> {
    const r = must(await supabase.from("settings").select("online_payments, morning_doc_type").single()) as { online_payments: boolean; morning_doc_type: number };
    return { on: r.online_payments, docType: r.morning_doc_type === 400 ? 400 : 320 };
  },

  async setOnlinePayments(v: OnlinePayments): Promise<void> {
    must(await supabase.rpc("admin_set_online_payments", { p_on: v.on, p_doc_type: v.docType }));
  },

  async cancelOrder(orderId: string): Promise<void> {
    must(await supabase.rpc("cancel_order", { p_order: orderId }));
  },

  async getMyOrders(): Promise<Order[]> {
    const rows = must(
      await supabase.from("orders")
        .select("id, product_id, title, amount_ils, status, payment_url, created_at, paid_at, provider_ref, receipt_sent_at")
        .order("created_at", { ascending: false }).limit(30),
    ) as (Order & { provider_ref: string | null })[];
    return rows.map(toOrder);
  },

  /** הזמנות ששולמו באפליקציה של מתאמנת מסוימת, למנהלת */
  async getMemberReceipts(userId: string): Promise<Order[]> {
    const rows = must(
      await supabase.from("orders")
        .select("id, product_id, title, amount_ils, status, payment_url, created_at, paid_at, provider_ref, receipt_sent_at")
        .eq("user_id", userId).eq("status", "paid").not("provider_ref", "is", null)
        .order("paid_at", { ascending: false }).limit(20),
    ) as (Order & { provider_ref: string | null })[];
    return rows.map(toOrder);
  },

  /** קישור ל-PDF של הקבלה */
  async getReceiptLink(orderId: string): Promise<string> {
    const { data, error } = await supabase.functions.invoke("morning", { body: { action: "receipt", order_id: orderId } });
    if (error) throw await functionError(error);
    return (data as { url: string }).url;
  },

  /** שליחת הקבלה למייל. בלי כתובת: למייל של המתאמן. */
  async sendReceipt(orderId: string, email?: string): Promise<string> {
    const { data, error } = await supabase.functions.invoke("morning", {
      body: { action: "receipt", order_id: orderId, send: true, ...(email ? { email } : {}) },
    });
    if (error) throw await functionError(error);
    return (data as { email: string }).email;
  },

  async getContactPhone(): Promise<string | null> {
    const row = must(await supabase.from("settings").select("contact_phone").single()) as { contact_phone: string | null };
    return row.contact_phone;
  },

  async setContactPhone(phone: string | null): Promise<void> {
    const rows = must(await supabase.from("settings").update({ contact_phone: phone }).eq("id", true).select("id")) as unknown[];
    if (!rows.length) throw new Error("admin_only");
  },

  async getPendingOrders(): Promise<PendingOrder[]> {
    return (must(await supabase.rpc("admin_pending_orders")) as PendingOrder[]).map((o) => ({ ...o, amount_ils: Number(o.amount_ils) }));
  },

  /** תשלומים שדורשים טיפול: תשלום כפול, או תשלום שעבר בלי שהכרטיסייה נפתחה */
  async getPaymentIssues(): Promise<PaymentIssue[]> {
    return (must(await supabase.rpc("admin_payment_issues")) as PaymentIssue[]).map((x) => ({ ...x, amount_ils: Number(x.amount_ils) }));
  },

  async resolvePaymentIssue(i: PaymentIssue): Promise<void> {
    must(await supabase.rpc("admin_resolve_payment_issue", { p_order: i.order_id, p_issue: i.issue, p_doc: i.detail }));
  },

  async confirmOrder(orderId: string, method: PaymentMethod): Promise<void> {
    must(await supabase.rpc("admin_confirm_order", { p_order: orderId, p_method: method }));
  },

  async workshopCancelQuote(bookingId: string): Promise<WorkshopCancelQuote> {
    const rows = must(await supabase.rpc("workshop_cancel_quote", { p_booking: bookingId })) as WorkshopCancelQuote[];
    const q = rows[0];
    return { ...q, paid: q.paid == null ? null : Number(q.paid), refund: q.refund == null ? null : Number(q.refund) };
  },

  /** מחזיר האם מגיע החזר */
  async cancelWorkshopBooking(bookingId: string): Promise<boolean> {
    return must(await supabase.rpc("cancel_workshop_booking", { p_booking: bookingId })) as boolean;
  },

  async getPendingRefunds(): Promise<PendingRefund[]> {
    return (must(await supabase.rpc("admin_pending_refunds")) as PendingRefund[])
      .map((r) => ({ ...r, paid: r.paid == null ? null : Number(r.paid), refund: r.refund == null ? null : Number(r.refund) }));
  },

  async markRefunded(bookingId: string): Promise<void> {
    must(await supabase.rpc("admin_mark_refunded", { p_booking: bookingId }));
  },

  async getMyEntitlements(): Promise<Entitlement[]> {
    return must(
      await supabase
        .from("entitlements")
        .select("id, title, mode, entries_total, entries_left, valid_from, valid_until, status, created_at, product_id, session_id")
        .order("valid_until", { ascending: false }),
    ) as Entitlement[];
  },

  async getMyUpcomingBookings(): Promise<MyBooking[]> {
    const rows = must(
      await supabase
        .from("bookings")
        .select("id, status, mode, offer_expires_at, offer_open, session:class_sessions!inner(id, title, starts_at, duration_min, cancel_deadline, status, kind)")
        .in("status", ["booked", "waitlist"])
        .gte("session.starts_at", new Date().toISOString()),
    ) as unknown as MyBooking[];
    return rows.sort((a, b) => a.session.starts_at.localeCompare(b.session.starts_at));
  },

  async getZoomLink(sessionId: string): Promise<string | null> {
    const row = must(
      await supabase.from("session_private").select("zoom_url").eq("session_id", sessionId).maybeSingle(),
    ) as { zoom_url: string | null } | null;
    return row?.zoom_url ?? null;
  },

  /* ---------- ניהול (כל פעולה נבדקת שוב בבסיס הנתונים) ---------- */

  async getDashboard(): Promise<Dashboard> {
    return must(await supabase.rpc("admin_dashboard")) as Dashboard;
  },

  async listMembers(): Promise<Member[]> {
    return must(
      await supabase
        .from("profiles")
        .select("id, full_name, phone, email, username, role, status, must_change_password, created_at, archived_at, deleted_at, entitlements(id, title, mode, entries_total, entries_left, valid_from, valid_until, status)")
        .eq("role", "trainee")
        .order("full_name"),
    ) as Member[];
  },

  async setMemberStatus(userId: string, status: UserStatus): Promise<void> {
    must(await supabase.rpc("admin_set_member_status", { p_user: userId, p_status: status }));
  },

  async listProducts(): Promise<Product[]> {
    return must(
      await supabase.from("products").select("id, name, kind, mode, price_ils, entries, validity_days, active").eq("active", true).order("sort_order"),
    ) as Product[];
  },

  async recordPayment(p: { userId: string; productId: string; method: PaymentMethod; amount: number; note?: string }): Promise<void> {
    must(
      await supabase.rpc("admin_record_payment", {
        p_user: p.userId, p_product: p.productId, p_method: p.method, p_amount: p.amount, p_note: p.note ?? null,
      }),
    );
  },

  /** איפוס כרטיסייה: אפס כניסות והכרטיסייה מבוטלת. הסיבה נשמרת ביומן. */
  async resetEntitlement(entId: string, reason: string): Promise<void> {
    must(await supabase.rpc("admin_reset_entitlement", { p_ent: entId, p_reason: reason }));
  },

  async adjustEntitlement(entId: string, entriesAdd: number, validUntil: string | null, reason: string): Promise<void> {
    must(
      await supabase.rpc("admin_adjust_entitlement", {
        p_ent: entId, p_entries_add: entriesAdd, p_valid_until: validUntil, p_reason: reason,
      }),
    );
  },

  async getHealthDeclaration(userId: string): Promise<HealthRecord | null> {
    return must(
      await supabase.from("health_declarations").select("answers, signed_at, form_version, edited_at").eq("user_id", userId)
        .order("signed_at", { ascending: false }).limit(1).maybeSingle(),
    ) as HealthRecord | null;
  },

  async updateHealthDeclaration(userId: string, answers: HealthAnswers): Promise<void> {
    must(await supabase.rpc("admin_update_health_declaration", { p_user: userId, p_answers: answers }));
  },

  async requestHealthRefill(userId: string): Promise<void> {
    must(await supabase.rpc("admin_request_health_refill", { p_user: userId }));
  },

  // ---------- מדף ----------
  async listShelf(): Promise<ShelfProduct[]> {
    const rows = must(
      await supabase.from("products")
        .select("id, name, kind, mode, price_ils, entries, validity_days, active, once_per_user, sort_order, description, session_id, workshop_id")
        .eq("is_system", false).order("sort_order").order("price_ils"),
    ) as ShelfProduct[];
    return rows.map((p) => ({ ...p, price_ils: Number(p.price_ils) }));
  },

  async saveProduct(id: string | null, p: ProductInput): Promise<void> {
    must(await supabase.rpc("admin_save_product", { p_id: id, p }));
  },

  async reorderProducts(ids: string[]): Promise<void> {
    must(await supabase.rpc("admin_reorder_products", { p_ids: ids }));
  },

  async deleteProduct(id: string): Promise<void> {
    must(await supabase.rpc("admin_delete_product", { p_id: id }));
  },

  // ---------- שיעורים קבועים ושיעור בודד ----------
  async listTemplates(): Promise<ClassTemplate[]> {
    return (must(await supabase.rpc("admin_list_templates")) as ClassTemplate[])
      .map((t) => ({ ...t, start_time: t.start_time.slice(0, 5) }));
  },

  async saveTemplate(id: string | null, t: TemplateInput): Promise<{ removed: number; kept: number; created: number }> {
    return must(await supabase.rpc("admin_save_template", { p_id: id, p: t })) as { removed: number; kept: number; created: number };
  },

  async saveSession(id: string | null, s: SessionInput): Promise<string> {
    const row = must(await supabase.rpc("admin_save_session", { p_id: id, p: s })) as { id: string };
    return row.id;
  },

  async getWorkshop(sessionId: string): Promise<Workshop | null> {
    return must(await supabase.rpc("admin_get_workshop", { p_session: sessionId })) as Workshop | null;
  },

  /** מחזיר את מזהה הסדנה */
  async saveWorkshop(id: string | null, w: WorkshopInput): Promise<string> {
    return must(await supabase.rpc("admin_save_workshop", { p_id: id, p: w })) as string;
  },

  /** הודעה לכל התלמידים על סדנה חדשה; false אם כבר נשלחה */
  async announceWorkshop(id: string): Promise<boolean> {
    return must(await supabase.rpc("admin_announce_workshop", { p_id: id })) as boolean;
  },

  async getOpenWorkshops(): Promise<OpenWorkshop[]> {
    return (must(await supabase.rpc("open_workshops")) as OpenWorkshop[])
      .map((w) => ({ ...w, price_day: Number(w.price_day), price_both: w.price_both == null ? null : Number(w.price_both) }));
  },

  async deleteWorkshop(id: string): Promise<void> {
    must(await supabase.rpc("admin_delete_workshop", { p_id: id }));
  },

  async deleteSession(id: string): Promise<void> {
    must(await supabase.rpc("admin_delete_session", { p_id: id }));
  },

  async getSessionZoomUrl(id: string): Promise<string> {
    return (must(await supabase.rpc("admin_get_zoom_url", { p_id: id })) as string | null) ?? "";
  },

  /** שיעורים עתידיים שאפשר לקשר אליהם כרטיס לסדנה */
  async listUpcomingSessions(): Promise<{ id: string; title: string; starts_at: string; kind: string }[]> {
    return must(
      await supabase.from("class_sessions").select("id, title, starts_at, kind")
        .eq("status", "scheduled").gt("starts_at", new Date().toISOString())
        .order("starts_at").limit(120),
    ) as { id: string; title: string; starts_at: string; kind: string }[];
  },

  // ---------- אילו התראות יוצאות ----------
  async getNotifyPrefs(): Promise<Record<string, boolean>> {
    const r = must(await supabase.from("settings").select("notify_prefs").single()) as { notify_prefs: Record<string, boolean> | null };
    return r.notify_prefs ?? {};
  },

  async setNotifyPrefs(p: Record<string, boolean>): Promise<void> {
    must(await supabase.rpc("admin_set_notify_prefs", { p }));
  },

  // ---------- הודעה מיוחדת ----------
  async getAnnouncement(): Promise<Announcement> {
    const r = must(await supabase.from("settings").select("announcement, announcement_until, announcement_on").single()) as { announcement: string | null; announcement_until: string | null; announcement_on: boolean };
    return { text: r.announcement, until: r.announcement_until, on: r.announcement_on };
  },

  async setAnnouncement(a: Announcement): Promise<void> {
    must(await supabase.rpc("admin_set_announcement", { p_text: a.text ?? "", p_until: a.until || null, p_on: a.on !== false }));
  },

  async getAdminSessions(from: Date, to: Date): Promise<AdminSession[]> {
    return must(
      await supabase
        .from("class_sessions")
        .select("id, title, kind, template_id, workshop_id, zoom_enabled, starts_at, duration_min, status, cancel_reason, min_participants, max_participants, cancel_deadline, bookings(id, status, mode, created_at, profile:profiles(id, full_name, phone))")
        .gte("starts_at", from.toISOString())
        .lt("starts_at", to.toISOString())
        .order("starts_at"),
    ) as unknown as AdminSession[];
  },

  /** כללי הקיום: ביטול אוטומטי, מינימום נרשמים (X) ומועד ההחלטה (Y) */
  async getClassRules(): Promise<ClassRules> {
    const r = must(await supabase.from("settings").select("auto_cancel, default_min, morning_cancel_time, evening_cancel_hours").single()) as {
      auto_cancel: boolean; default_min: number; morning_cancel_time: string; evening_cancel_hours: number;
    };
    return { auto: r.auto_cancel, min: r.default_min, morningTime: r.morning_cancel_time.slice(0, 5), eveningHours: r.evening_cancel_hours };
  },

  async setClassRules(r: ClassRules): Promise<void> {
    must(await supabase.rpc("admin_set_class_rules", { p_auto: r.auto, p_min: r.min, p_morning_time: r.morningTime, p_evening_hours: r.eveningHours }));
  },

  /** אילו מהשיעורים סומנו "לא לבטל" */
  async getKeepOpen(sessionIds: string[]): Promise<string[]> {
    if (sessionIds.length === 0) return [];
    const rows = must(await supabase.from("class_sessions").select("id").in("id", sessionIds).eq("keep_open", true)) as { id: string }[];
    return rows.map((x) => x.id);
  },

  async setKeepOpen(sessionId: string, keep: boolean): Promise<void> {
    must(await supabase.rpc("admin_set_keep_open", { p_session: sessionId, p_keep: keep }));
  },

  async cancelSession(sessionId: string, reason: string): Promise<number> {
    return must(await supabase.rpc("admin_cancel_session", { p_session: sessionId, p_reason: reason })) as number;
  },

  async markAttendance(bookingId: string, attended: boolean): Promise<void> {
    must(await supabase.rpc("admin_mark_attendance", { p_booking: bookingId, p_attended: attended }));
  },

  async generateSessions(from: string, to: string): Promise<number> {
    return must(await supabase.rpc("admin_generate_sessions", { p_from: from, p_to: to })) as number;
  },

  /** אימייל של לקוח, לשליחת קבלות ממורנינג. רק ליאור יכולה לשנות (טריגר protect_profile_fields). */
  async setMemberEmail(userId: string, email: string | null): Promise<void> {
    must(await supabase.from("profiles").update({ email }).eq("id", userId));
  },

  async setMemberEmailByUsername(username: string, email: string): Promise<void> {
    must(await supabase.from("profiles").update({ email }).eq("username", username));
  },

  async createUsernameUser(p: { username: string; full_name: string; phone: string }): Promise<{ username: string; temp_password: string }> {
    const { data, error } = await supabase.functions.invoke("admin-users", { body: { action: "create", ...p } });
    if (error) throw await functionError(error);
    return data as { username: string; temp_password: string };
  },

  async listBalances(): Promise<ImportedBalance[]> {
    return must(
      await supabase.from("imported_balances")
        .select("id, full_name, email, phone, entries_left, valid_until, created_at, claimed_by, claimed_at")
        .order("claimed_at", { ascending: true, nullsFirst: true }).order("full_name"),
    ) as ImportedBalance[];
  },

  async importBalances(rows: { full_name: string; email: string | null; phone: string | null; entries_left: number; valid_until: string }[]):
    Promise<{ inserted: number; skipped?: number; claimed: number }> {
    return must(await supabase.rpc("admin_import_balances", { p_rows: rows })) as { inserted: number; skipped?: number; claimed: number };
  },

  async claimBalance(balanceId: string, userId: string): Promise<void> {
    must(await supabase.rpc("admin_claim_balance", { p_balance: balanceId, p_user: userId }));
  },

  async deleteBalance(balanceId: string): Promise<void> {
    must(await supabase.rpc("admin_delete_balance", { p_balance: balanceId }));
  },

  async savePushSubscription(endpoint: string, p256dh: string, auth: string, userAgent: string): Promise<void> {
    must(await supabase.rpc("save_push_subscription", {
      p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_user_agent: userAgent,
    }));
  },

  async deletePushSubscription(endpoint: string): Promise<void> {
    must(await supabase.rpc("delete_push_subscription", { p_endpoint: endpoint }));
  },

  /** שולחת התראת בדיקה למכשירים של המנהלת המחוברת */
  async sendTestPush(): Promise<{ sent: number; devices?: number }> {
    const { data, error } = await supabase.functions.invoke("notify-admins", { body: { event: "test" } });
    if (error) throw await functionError(error);
    return data as { sent: number; devices?: number };
  },

  async backupStatus(): Promise<{ last_at: string | null }> {
    return must(await supabase.rpc("admin_backup_status")) as { last_at: string | null };
  },

  async getBackupToken(): Promise<string> {
    return must(await supabase.rpc("admin_get_backup_token")) as string;
  },

  async rotateBackupToken(): Promise<string> {
    return must(await supabase.rpc("admin_rotate_backup_token")) as string;
  },

  /** מחיקה: הלקוח עובר לארכיון, החשבון ננעל, ואפשר לשחזר */
  async deleteMember(userId: string): Promise<void> {
    must(await supabase.rpc("admin_delete_member", { p_user: userId }));
  },

  async restoreMember(userId: string): Promise<void> {
    must(await supabase.rpc("admin_restore_member", { p_user: userId }));
  },

  /** מחיקה לצמיתות, מתוך הארכיון. "deleted": נמחק לגמרי. "anonymized": יש לו תשלומים, אז רק הפרטים האישיים נמחקו. */
  async purgeMember(userId: string): Promise<"deleted" | "anonymized"> {
    const { data, error } = await supabase.functions.invoke("admin-users", { body: { action: "delete", user_id: userId } });
    if (error) throw await functionError(error);
    return (data as { result: "deleted" | "anonymized" }).result;
  },

  async setArchived(userId: string, archived: boolean): Promise<void> {
    must(await supabase.rpc("admin_set_archived", { p_user: userId, p_archived: archived }));
  },

  async resetPassword(userId: string): Promise<{ temp_password: string }> {
    const { data, error } = await supabase.functions.invoke("admin-users", { body: { action: "reset_password", user_id: userId } });
    if (error) throw await functionError(error);
    return data as { temp_password: string };
  },
};

/** מחלץ את קוד השגיאה שהפונקציה בשרת החזירה */
async function functionError(error: unknown): Promise<Error> {
  try {
    const ctx = (error as { context?: Response }).context;
    const body = ctx ? await ctx.json() : null;
    if (body?.error) return new Error(body.error);
  } catch {
    /* ignore */
  }
  return error instanceof Error ? error : new Error(String(error));
}

export type Api = typeof api;
