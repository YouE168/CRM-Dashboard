// Mentor hours report, payments (paid vs unpaid) and W-9 files.
// Sessions live in mentee_sessions (duration is in minutes); a session is
// "paid" when its payment_id points at a mentor_payments row.
import { supabase } from "@/lib/supabase/client";

const db = supabase as any;

export interface MentorLite {
  id: string;
  name: string;
  email: string | null;
  hourly_rate: number;
  status: string | null;
}

export interface ReportDoc {
  id: string;
  file_name: string;
  file_path: string;
}

export interface MentorSessionLine {
  id: string;
  mentorName: string;
  menteeName: string;
  date: string;
  topic: string;
  notes: string;
  minutes: number;
  hours: number;
  rate: number;
  amount: number;
  docs: ReportDoc[];
  paymentId: string | null;
  paidOn: string | null;
}

export interface MentorPaymentRow {
  id: string;
  mentor_name: string;
  amount: number;
  hours: number;
  paid_on: string;
  method: string | null;
  reference: string | null;
  notes: string | null;
  recorded_by_name: string | null;
  created_at: string;
}

export const roundHours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
export const money = (n: number) =>
  `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function listMentorsLite(): Promise<MentorLite[]> {
  const { data, error } = await db
    .from("mentors")
    .select("id, name, email, hourly_rate, status")
    .order("name");
  if (error) throw error;
  return ((data ?? []) as MentorLite[]).map((m) => ({ ...m, hourly_rate: m.hourly_rate ?? 50 }));
}

// Every logged session for one mentor (or all mentors when mentorName is
// empty) in the date range, with the mentee's name, attached documents and
// paid status. Dates are YYYY-MM-DD strings (inclusive).
export async function getMentorSessionLines(opts: {
  mentorName: string;
  from: string;
  to: string;
  mentors: MentorLite[];
}): Promise<MentorSessionLine[]> {
  let q = db
    .from("mentee_sessions")
    .select("id, participant_id, date, topic, notes, duration, mentor_name, payment_id")
    .order("date", { ascending: true });
  if (opts.mentorName) q = q.eq("mentor_name", opts.mentorName);
  if (opts.from) q = q.gte("date", opts.from);
  if (opts.to) q = q.lte("date", opts.to);
  const { data: sessions, error } = await q;
  if (error) throw error;
  const rows = (sessions ?? []) as any[];
  if (rows.length === 0) return [];

  const participantIds = [...new Set(rows.map((r) => r.participant_id).filter(Boolean))];
  const sessionIds = rows.map((r) => r.id);
  const paymentIds = [...new Set(rows.map((r) => r.payment_id).filter(Boolean))];

  const [partRes, docRes, payRes] = await Promise.all([
    participantIds.length
      ? db.from("participants").select("id, name").in("id", participantIds)
      : Promise.resolve({ data: [], error: null }),
    db.from("session_documents").select("id, session_id, file_name, file_path").in("session_id", sessionIds),
    paymentIds.length
      ? db.from("mentor_payments").select("id, paid_on").in("id", paymentIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (partRes.error) throw partRes.error;
  if (docRes.error) throw docRes.error;
  if (payRes.error) throw payRes.error;

  const nameById = new Map<string, string>(
    (partRes.data ?? []).map((p: any) => [p.id, p.name || "Unknown"]),
  );
  const docsBySession = new Map<string, ReportDoc[]>();
  for (const d of docRes.data ?? []) {
    const list = docsBySession.get(d.session_id) ?? [];
    list.push({ id: d.id, file_name: d.file_name, file_path: d.file_path });
    docsBySession.set(d.session_id, list);
  }
  const paidOnById = new Map<string, string>(
    (payRes.data ?? []).map((p: any) => [p.id, p.paid_on]),
  );
  const rateByName = new Map(opts.mentors.map((m) => [m.name, m.hourly_rate]));

  return rows.map((r) => {
    const minutes = r.duration || 0;
    const hours = roundHours(minutes);
    const rate = rateByName.get(r.mentor_name) ?? 50;
    return {
      id: r.id,
      mentorName: r.mentor_name || "",
      menteeName: (r.participant_id && nameById.get(r.participant_id)) || "Unknown mentee",
      date: r.date,
      topic: r.topic || "",
      notes: r.notes || "",
      minutes,
      hours,
      rate,
      amount: Math.round(hours * rate * 100) / 100,
      docs: docsBySession.get(r.id) ?? [],
      paymentId: r.payment_id ?? null,
      paidOn: r.payment_id ? paidOnById.get(r.payment_id) ?? null : null,
    };
  });
}

export async function recordMentorPayment(input: {
  mentorName: string;
  sessions: MentorSessionLine[];
  paidOn: string;
  method: string;
  reference: string;
  notes: string;
  amountOverride?: number | null;
}): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Not signed in");
  const { data: me } = await db.from("users").select("name").eq("id", auth.user.id).maybeSingle();

  const hours = Math.round(input.sessions.reduce((s, x) => s + x.hours, 0) * 100) / 100;
  const calc = Math.round(input.sessions.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  const amount = input.amountOverride != null && !Number.isNaN(input.amountOverride)
    ? input.amountOverride
    : calc;

  const { data: pay, error } = await db
    .from("mentor_payments")
    .insert({
      mentor_name: input.mentorName,
      amount,
      hours,
      paid_on: input.paidOn,
      method: input.method || null,
      reference: input.reference || null,
      notes: input.notes || null,
      recorded_by: auth.user.id,
      recorded_by_name: me?.name ?? auth.user.email ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;

  const { error: updErr } = await db
    .from("mentee_sessions")
    .update({ payment_id: pay.id })
    .in("id", input.sessions.map((s) => s.id));
  if (updErr) {
    // Don't leave a payment that covers nothing.
    await db.from("mentor_payments").delete().eq("id", pay.id);
    throw updErr;
  }
}

export async function listMentorPayments(mentorName: string): Promise<MentorPaymentRow[]> {
  let q = db.from("mentor_payments").select("*").order("paid_on", { ascending: false });
  if (mentorName) q = q.eq("mentor_name", mentorName);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as MentorPaymentRow[];
}

// Undo a payment entered by mistake: its sessions go back to unpaid.
export async function deleteMentorPayment(id: string): Promise<void> {
  const { error } = await db.from("mentor_payments").delete().eq("id", id);
  if (error) throw error;
}

// ---------------- Session documents (for the report) ----------------
export async function openReportDocument(doc: ReportDoc): Promise<void> {
  const { data, error } = await supabase.storage
    .from("session-documents")
    .createSignedUrl(doc.file_path, 60);
  if (error || !data?.signedUrl) throw error ?? new Error("Couldn't open file");
  window.open(data.signedUrl, "_blank", "noopener");
}

// ---------------- W-9 ----------------
export interface MentorW9 {
  mentor_id: string;
  file_name: string;
  file_path: string;
  file_size: number | null;
  mime_type: string | null;
  uploaded_by_name: string | null;
  uploaded_at: string;
}

export const MAX_W9_BYTES = 10 * 1024 * 1024;
const W9_EXT = ["pdf", "png", "jpg", "jpeg", "webp"];

export async function getMentorW9(mentorId: string): Promise<MentorW9 | null> {
  const { data, error } = await db.from("mentor_w9").select("*").eq("mentor_id", mentorId).maybeSingle();
  if (error) throw error;
  return (data as MentorW9) ?? null;
}

export async function getW9Statuses(): Promise<Map<string, MentorW9>> {
  const { data, error } = await db.from("mentor_w9").select("*");
  if (error) throw error;
  return new Map(((data ?? []) as MentorW9[]).map((r) => [r.mentor_id, r]));
}

export function validateW9File(file: File): string | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!W9_EXT.includes(ext)) return "Please upload a PDF, or a photo/scan (PNG or JPG).";
  if (file.size > MAX_W9_BYTES) return "That file is larger than 10 MB. Please upload a smaller file.";
  return null;
}

export async function uploadMentorW9(mentorId: string, file: File, uploaderName: string): Promise<void> {
  const problem = validateW9File(file);
  if (problem) throw new Error(problem);
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Not signed in");

  const existing = await getMentorW9(mentorId);
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const path = `${mentorId}/${crypto.randomUUID()}-${safeName}`;

  const { error: upErr } = await supabase.storage
    .from("mentor-w9")
    .upload(path, file, { contentType: file.type || undefined });
  if (upErr) throw upErr;

  const { error: rowErr } = await db.from("mentor_w9").upsert({
    mentor_id: mentorId,
    file_name: file.name,
    file_path: path,
    file_size: file.size,
    mime_type: file.type || null,
    uploaded_by: auth.user.id,
    uploaded_by_name: uploaderName,
    uploaded_at: new Date().toISOString(),
  });
  if (rowErr) {
    await supabase.storage.from("mentor-w9").remove([path]);
    throw rowErr;
  }
  // Replace: remove the previous file now that the new one is saved.
  if (existing?.file_path) {
    await supabase.storage.from("mentor-w9").remove([existing.file_path]);
  }
}

export async function openMentorW9(w9: MentorW9, download = false): Promise<void> {
  const { data, error } = await supabase.storage
    .from("mentor-w9")
    .createSignedUrl(w9.file_path, 60, download ? { download: w9.file_name } : undefined);
  if (error || !data?.signedUrl) throw error ?? new Error("Couldn't open file");
  window.open(data.signedUrl, "_blank", "noopener");
}

// ---------------- CSV ----------------
export function sessionLinesToCsv(lines: MentorSessionLine[]): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const header = [
    "Mentor", "Mentee", "Session date", "Topic", "Minutes", "Hours", "Rate",
    "Amount", "Documents", "Status", "Paid on",
  ];
  const body = lines.map((l) => [
    l.mentorName, l.menteeName, l.date, l.topic, l.minutes, l.hours, l.rate,
    l.amount.toFixed(2), l.docs.map((d) => d.file_name).join("; "),
    l.paymentId ? "Paid" : "Unpaid", l.paidOn ?? "",
  ]);
  return [header, ...body].map((r) => r.map(esc).join(",")).join("\n");
}
