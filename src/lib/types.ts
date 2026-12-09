export type AttendMode = "studio" | "zoom";
export type BookingStatus = "booked" | "waitlist" | "cancelled" | "late_cancel" | "attended" | "no_show";
export type UserStatus = "pending" | "active" | "blocked";

export interface Profile {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  username: string | null;
  role: "trainee" | "admin";
  status: UserStatus;
  must_change_password: boolean;
}

export interface ScheduleItem {
  session_id: string;
  title: string;
  kind: "regular" | "workshop" | "private";
  starts_at: string;
  duration_min: number;
  status: "scheduled" | "cancelled";
  min_participants: number;
  max_participants: number;
  zoom_enabled: boolean;
  cancel_deadline: string;
  booked_studio: number;
  booked_zoom: number;
  waitlist_count: number;
  my_booking_id: string | null;
  my_status: BookingStatus | null;
  my_mode: AttendMode | null;
  /** מקומות ששמורים כרגע להצעה בתור. נחשבים תפוסים */
  held_studio: number;
  /** הצעה פעילה אליי ממקום שהתפנה */
  my_offer_expires_at: string | null;
  my_offer_open: boolean;
}

export interface Entitlement {
  id: string;
  title: string;
  mode: AttendMode;
  entries_total: number | null;
  entries_left: number | null;
  valid_from: string;
  valid_until: string;
  status: "active" | "used_up" | "expired" | "cancelled";
  created_at?: string;
  product_id?: string | null;
  /** כרטיס לסדנה מסוימת (לא כרטיסייה רגילה) */
  session_id?: string | null;
}

export interface ShopProduct {
  id: string;
  name: string;
  kind: "trial" | "single" | "punch" | "membership";
  mode: AttendMode;
  price_ils: number;
  entries: number | null;
  validity_days: number;
  available: boolean;
  pending_order: string | null;
  description?: string | null;
  session_id?: string | null;
  session_starts_at?: string | null;
  /** כרטיס לסדנה שבאחד מימיה כבר אין מקום */
  sold_out?: boolean;
  /** הסדנה שהכרטיס שייך אליה */
  workshop_id?: string | null;
}

/** סדנה פתוחה לרכישה, לבאנר בראש לוח השיעורים */
export interface OpenWorkshop {
  id: string;
  title: string;
  description: string | null;
  price_day: number;
  price_both: number | null;
  days: { session_id: string; starts_at: string; duration_min: number; places_left: number }[];
  /** בכמה מימי הסדנה התלמיד רשום */
  mine: number;
}

/** לאן מגיעים לרכישה: מסלול (סטודיו/זום) או כרטיסים של סדנה מסוימת */
export type BuyTarget = AttendMode | { workshop: string };

export interface Order {
  id: string;
  product_id: string;
  title: string;
  amount_ils: number;
  status: "pending" | "paid" | "cancelled";
  payment_url: string | null;
  created_at: string;
  paid_at: string | null;
  /** יש קבלה במורנינג (תשלום באפליקציה) */
  has_receipt?: boolean;
  receipt_sent_at?: string | null;
}

export interface PendingOrder {
  id: string;
  user_id: string;
  full_name: string;
  phone: string | null;
  title: string;
  amount_ils: number;
  created_at: string;
}

export interface MyBooking {
  id: string;
  status: BookingStatus;
  mode: AttendMode;
  offer_expires_at: string | null;
  offer_open: boolean;
  session: {
    id: string;
    title: string;
    starts_at: string;
    duration_min: number;
    cancel_deadline: string;
    status: "scheduled" | "cancelled";
    kind?: "regular" | "workshop" | "private";
  };
}

/** מה יקרה בביטול השתתפות בסדנה */
export interface WorkshopCancelQuote {
  refund_due: boolean;
  paid: number | null;
  refund: number | null;
  ticket_days: number;
}

/** החזר שליאור צריכה לבצע אחרי ביטול השתתפות בסדנה */
export interface PendingRefund {
  booking_id: string;
  user_id: string;
  full_name: string;
  phone: string | null;
  title: string;
  starts_at: string;
  cancelled_at: string;
  paid: number | null;
  refund: number | null;
  ticket: string | null;
  ticket_days: number;
}

/** תשובות הצהרת הבריאות, לפי הטופס של ליאור */
export type YesNo = "yes" | "no" | "";

/** שאלות הבריאות שעונים עליהן בכן/לא */
export type HealthKey =
  | "back_joint_pain" | "health_issue" | "regular_medication" | "surgery"
  | "menstrual_irregularity" | "gynecological_issue" | "anything_else";

/**
 * תשובות הצהרת הבריאות. בגרסה 2 כל שאלה היא כן/לא עם פירוט רשות (<שאלה>_details).
 * בהצהרות ישנות (גרסה 1) שאלות הבריאות הן טקסט חופשי.
 */
export type HealthAnswers = {
  first_name: string;
  last_name: string;
  birth_date: string;
  phone: string;
  email: string;
  practiced_before: YesNo;
  practice_details: string;
  declaration_accepted: boolean;
} & Record<HealthKey, string> & Record<`${HealthKey}_details`, string>;

export interface HealthRecord {
  answers: HealthAnswers;
  signed_at: string;
  form_version: string;
  edited_at: string | null;
}

/* ---------- ניהול ---------- */
export type PaymentMethod = "grow" | "cash" | "paybox" | "bit" | "transfer" | "other";

export interface Product {
  id: string;
  name: string;
  kind: "trial" | "single" | "punch" | "membership";
  mode: AttendMode;
  price_ils: number;
  entries: number | null;
  validity_days: number;
  active: boolean;
}

/** מוצר במדף, כפי שליאור עורכת אותו */
export interface ShelfProduct extends Product {
  once_per_user: boolean;
  sort_order: number;
  description: string | null;
  /** כרטיס לסדנה: השיעור שהכרטיס פותח */
  session_id: string | null;
  /** כרטיס של סדנה שנבנתה בעורך הסדנאות (נערך שם, לא בחנות) */
  workshop_id?: string | null;
}

/** סדנה של יום אחד או יומיים, כפי שליאור עורכת אותה */
export interface Workshop {
  /** ריק בסדנה ישנה שעוד לא הוסבה (legacy) */
  id: string | null;
  title: string;
  description: string | null;
  capacity: number;
  price_day: number | null;
  price_both: number | null;
  /** מפגש מסוג סדנה שנוצר לפני מערכת הסדנאות: אין לו עדיין כרטיס בחנות */
  legacy?: boolean;
  /** מתי נשלחה הודעה לכל התלמידים על הסדנה */
  announced_at?: string | null;
  days: { id: string; starts_at: string; duration_min: number; status: "scheduled" | "cancelled"; booked: number }[];
  sold: number;
}

export interface WorkshopInput {
  title: string;
  description: string;
  capacity: number;
  price_day: number;
  price_both: number | null;
  days: { id: string | null; starts_at: string; duration_min: number }[];
}

export interface ProductInput {
  name: string;
  kind: Product["kind"];
  mode: AttendMode;
  price_ils: number;
  entries: number | null;
  validity_days: number;
  once_per_user: boolean;
  active: boolean;
  description: string;
  session_id: string | null;
}

export interface ClassTemplate {
  id: string;
  title: string;
  weekday: number;
  start_time: string;
  duration_min: number;
  min_participants: number;
  max_participants: number;
  zoom_enabled: boolean;
  active: boolean;
}

export type TemplateInput = Omit<ClassTemplate, "id">;

export interface SessionInput {
  title: string;
  kind: "regular" | "workshop";
  starts_at: string;
  duration_min: number;
  min_participants: number;
  max_participants: number;
  zoom_enabled: boolean;
  zoom_url?: string;
}

export interface Announcement {
  text: string | null;
  until: string | null;
  on?: boolean;
}

export interface DashboardSession {
  session_id: string;
  title: string;
  starts_at: string;
  status: "scheduled" | "cancelled";
  cancel_deadline: string;
  min: number;
  max: number;
  studio: number;
  zoom: number;
  waitlist: number;
}

export type ActivityItem =
  | { kind: "booked" | "waitlist"; at: string; who: string; what: string; when: string; mode: AttendMode }
  | { kind: "cancelled" | "late_cancel"; at: string; who: string; what: string; when: string }
  | { kind: "payment"; at: string; who: string; what: string; amount: number; method: PaymentMethod }
  | { kind: "joined"; at: string; who: string };

export interface Dashboard {
  generated_at: string;
  kpis: {
    active_members: number;
    pending_members: number;
    active_cards: number;
    revenue_month: number;
    visits_month: number;
    classes_week: number;
  };
  revenue_months: { month: string; total: number }[];
  revenue_by_method: { method: PaymentMethod; total: number }[];
  upcoming: DashboardSession[];
  pending: { id: string; full_name: string; email: string | null; phone: string | null; created_at: string; has_health: boolean }[];
  expiring: { entitlement_id: string; user_id: string; full_name: string; phone: string | null; title: string; entries_left: number | null; valid_until: string }[];
  activity: ActivityItem[];
}

export interface Member extends Profile {
  created_at: string;
  /** בארכיון: לא חסום, רק מוסתר מהרשימה הראשית */
  archived_at: string | null;
  /** נמחק: בארכיון, החשבון נעול, ואפשר לשחזר */
  deleted_at?: string | null;
  entitlements: Entitlement[];
}

export interface AdminSession {
  id: string;
  title: string;
  kind?: "regular" | "workshop" | "private";
  template_id?: string | null;
  workshop_id?: string | null;
  zoom_enabled?: boolean;
  starts_at: string;
  duration_min: number;
  status: "scheduled" | "cancelled";
  cancel_reason: string | null;
  min_participants: number;
  max_participants: number;
  cancel_deadline: string;
  bookings: {
    id: string;
    status: BookingStatus;
    mode: AttendMode;
    created_at: string;
    profile: { id: string; full_name: string; phone: string | null };
  }[];
}

export interface ImportedBalance {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  entries_left: number;
  valid_until: string;
  created_at: string;
  claimed_by: string | null;
  claimed_at: string | null;
}

/** כללי הקיום של שיעור: X נרשמים עד Y */
export interface ClassRules {
  auto: boolean;
  min: number;
  /** שיעור בוקר: עד השעה הזו בערב שלפני, "HH:MM" */
  morningTime: string;
  /** שיעור ערב: כך וכך שעות לפני */
  eveningHours: number;
}

/** תשלום מקוון דרך מורנינג */
export interface OnlinePayments {
  on: boolean;
  /** 320 = חשבונית מס/קבלה (עוסק מורשה), 400 = קבלה (עוסק פטור) */
  docType: 320 | 400;
}

/** תשלום שדורש טיפול של ליאור (admin_payment_issues) */
export interface PaymentIssue {
  order_id: string;
  user_id: string;
  full_name: string;
  phone: string | null;
  title: string;
  amount_ils: number;
  issue: "duplicate_payment" | "no_entitlement";
  /** מזהה המסמך במורנינג (תשלום כפול) או סיבת הכישלון */
  detail: string | null;
  at: string;
}
