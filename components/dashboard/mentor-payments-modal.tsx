"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  X, Download, Eye, FileText, Plus, CheckCircle2, Paperclip, Upload, Undo2, ChevronDown, ChevronRight,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { addMenteeSession, getMenteesForMentor } from "@/lib/supabase/dashboard-data";
import { todayLocal, formatDateOnly } from "@/lib/date-utils";
import { SessionDocuments } from "./session-documents";
import {
  type MentorLite,
  type MentorSessionLine,
  type MentorPaymentRow,
  type MentorW9,
  listMentorsLite,
  getMentorSessionLines,
  recordMentorPayment,
  listMentorPayments,
  deleteMentorPayment,
  openReportDocument,
  getMentorW9,
  getW9Statuses,
  uploadMentorW9,
  openMentorW9,
  sessionLinesToCsv,
  money,
} from "@/lib/mentor-payments";

type StatusFilter = "all" | "unpaid" | "paid";

function firstOfMonth(): string {
  const t = todayLocal();
  return `${t.slice(0, 8)}01`;
}

function downloadCsv(name: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// Admin view: pick a mentor and a date range, review their hours and
// documents, record payments (paid vs unpaid), add hours on their behalf,
// and download their W-9.
export function MentorPaymentsModal({
  onClose,
  initialMentorName = "",
}: {
  onClose: () => void;
  initialMentorName?: string;
}) {
  const [mentors, setMentors] = useState<MentorLite[]>([]);
  const [mentorName, setMentorName] = useState(initialMentorName);
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayLocal());
  const [status, setStatus] = useState<StatusFilter>("all");
  const [lines, setLines] = useState<MentorSessionLine[]>([]);
  const [payments, setPayments] = useState<MentorPaymentRow[]>([]);
  const [w9, setW9] = useState<MentorW9 | null>(null);
  const [allW9, setAllW9] = useState<Map<string, MentorW9>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showPay, setShowPay] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [myName, setMyName] = useState("");
  const w9Input = useRef<HTMLInputElement>(null);
  const [w9Busy, setW9Busy] = useState(false);

  const mentor = useMemo(() => mentors.find((m) => m.name === mentorName) || null, [mentors, mentorName]);

  useEffect(() => {
    listMentorsLite().then(setMentors).catch((e) => setError(e.message));
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: row } = await supabase.from("users").select("name").eq("id", data.user.id).maybeSingle();
      setMyName(row?.name || data.user.email || "");
    });
  }, []);

  const load = useCallback(async () => {
    if (mentors.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const [l, p] = await Promise.all([
        getMentorSessionLines({ mentorName, from, to, mentors }),
        listMentorPayments(mentorName),
      ]);
      setLines(l);
      setPayments(p);
      setSelected(new Set());
      const m = mentors.find((x) => x.name === mentorName);
      setW9(m ? await getMentorW9(m.id) : null);
      setAllW9(await getW9Statuses());
    } catch (e: any) {
      console.error(e);
      setError(e?.message || "Couldn't load this report.");
    } finally {
      setLoading(false);
    }
  }, [mentorName, from, to, mentors]);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(
    () =>
      lines.filter((l) =>
        status === "all" ? true : status === "paid" ? !!l.paymentId : !l.paymentId,
      ),
    [lines, status],
  );

  const totals = useMemo(() => {
    const sum = (xs: MentorSessionLine[], k: "hours" | "amount") =>
      Math.round(xs.reduce((s, x) => s + x[k], 0) * 100) / 100;
    const paid = lines.filter((l) => l.paymentId);
    const unpaid = lines.filter((l) => !l.paymentId);
    return {
      hours: sum(lines, "hours"),
      paidHours: sum(paid, "hours"),
      unpaidHours: sum(unpaid, "hours"),
      unpaidAmount: sum(unpaid, "amount"),
      paidAmount: sum(paid, "amount"),
    };
  }, [lines]);

  const selectedLines = lines.filter((l) => selected.has(l.id) && !l.paymentId);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const unpaidShown = shown.filter((l) => !l.paymentId);
  const allUnpaidSelected = unpaidShown.length > 0 && unpaidShown.every((l) => selected.has(l.id));

  const handleW9Upload = async (files: FileList | null) => {
    if (!files?.[0] || !mentor) return;
    setW9Busy(true);
    setError(null);
    try {
      await uploadMentorW9(mentor.id, files[0], myName);
      setW9(await getMentorW9(mentor.id));
    } catch (e: any) {
      setError(e?.message || "Couldn't upload the W-9.");
    } finally {
      setW9Busy(false);
      if (w9Input.current) w9Input.current.value = "";
    }
  };

  const undoPayment = async (id: string) => {
    if (!confirm("Undo this payment? Its sessions will go back to unpaid.")) return;
    try {
      await deleteMentorPayment(id);
      await load();
    } catch (e: any) {
      setError(e?.message || "Couldn't undo that payment.");
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-3">
      <div className="bg-white rounded-2xl w-full max-w-6xl h-[92vh] flex flex-col shadow-2xl">
        <div className="flex items-start justify-between px-6 py-4 border-b border-gray-100 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-gray-900">Mentor Hours &amp; Payments</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Review hours and documents, record payments, and keep each mentor&apos;s W-9.
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-gray-100 rounded-lg" aria-label="Close">
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        {/* Filters */}
        <div className="px-6 py-3 border-b border-gray-100 flex flex-wrap items-end gap-3 shrink-0">
          <label className="text-xs text-gray-600">
            Mentor
            <select
              value={mentorName}
              onChange={(e) => setMentorName(e.target.value)}
              className="block mt-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm min-w-[180px]"
            >
              <option value="">All mentors</option>
              {mentors.map((m) => (
                <option key={m.id} value={m.name}>{m.name}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-gray-600">
            From
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)}
              className="block mt-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-gray-600">
            To
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)}
              className="block mt-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-gray-600">
            Show
            <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}
              className="block mt-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm">
              <option value="all">All hours</option>
              <option value="unpaid">Unpaid only</option>
              <option value="paid">Paid only</option>
            </select>
          </label>
          <div className="flex gap-2 text-xs">
            <button onClick={() => { setFrom(firstOfMonth()); setTo(todayLocal()); }}
              className="px-2.5 py-1.5 bg-gray-100 rounded-lg hover:bg-gray-200">This month</button>
            <button onClick={() => { setFrom("2000-01-01"); setTo(todayLocal()); }}
              className="px-2.5 py-1.5 bg-gray-100 rounded-lg hover:bg-gray-200">All time</button>
          </div>
          <div className="ml-auto flex gap-2">
            {mentorName && (
              <button onClick={() => setShowAdd(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-100">
                <Plus className="h-4 w-4" /> Add hours for {mentorName.split(" ")[0]}
              </button>
            )}
            <button
              onClick={() => downloadCsv(`mentor-hours-${mentorName || "all"}-${from}-to-${to}.csv`, sessionLinesToCsv(shown))}
              disabled={shown.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-40">
              <Download className="h-4 w-4" /> Download CSV
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

          {/* Totals */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              ["Total hours", totals.hours.toString(), "text-gray-900"],
              ["Paid hours", totals.paidHours.toString(), "text-emerald-700"],
              ["Unpaid hours", totals.unpaidHours.toString(), "text-amber-700"],
              ["Paid amount", money(totals.paidAmount), "text-emerald-700"],
              ["Unpaid amount", money(totals.unpaidAmount), "text-amber-700"],
            ].map(([label, value, color]) => (
              <div key={label} className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3">
                <p className="text-[11px] uppercase tracking-wide text-gray-500">{label}</p>
                <p className={`text-xl font-bold mt-0.5 ${color}`}>{value}</p>
              </div>
            ))}
          </div>

          {/* W-9 */}
          {mentor && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 px-4 py-3">
              <div className="flex items-center gap-2 text-sm">
                <FileText className="h-4 w-4 text-gray-500" />
                <span className="font-medium text-gray-800">W-9:</span>
                {w9 ? (
                  <span className="text-gray-600">
                    {w9.file_name} · uploaded {new Date(w9.uploaded_at).toLocaleDateString()}
                    {w9.uploaded_by_name ? ` by ${w9.uploaded_by_name}` : ""}
                  </span>
                ) : (
                  <span className="text-amber-700">Not uploaded yet</span>
                )}
              </div>
              <div className="flex gap-2">
                {w9 && (
                  <button onClick={() => openMentorW9(w9, false).catch(() => setError("Couldn't open the W-9."))}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200">
                    <Eye className="h-3.5 w-3.5" /> Preview
                  </button>
                )}
                {w9 && (
                  <button onClick={() => openMentorW9(w9, true).catch(() => setError("Couldn't open the W-9."))}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-100">
                    <Download className="h-3.5 w-3.5" /> Download W-9
                  </button>
                )}
                <input ref={w9Input} type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => handleW9Upload(e.target.files)} />
                <button onClick={() => w9Input.current?.click()} disabled={w9Busy}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-50">
                  <Upload className="h-3.5 w-3.5" /> {w9Busy ? "Uploading…" : w9 ? "Replace" : "Upload for mentor"}
                </button>
              </div>
            </div>
          )}

          {/* W-9 status for everyone (when no single mentor is chosen) */}
          {!mentor && mentors.length > 0 && (
            <div className="rounded-xl border border-gray-200 overflow-hidden">
              <div className="px-4 py-3 bg-gray-50 border-b border-gray-100">
                <p className="text-sm font-semibold text-gray-900">W-9 forms</p>
              </div>
              <ul className="divide-y divide-gray-50">
                {mentors.map((m) => {
                  const f = allW9.get(m.id);
                  return (
                    <li key={m.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex items-center gap-3">
                        <span className="font-medium text-gray-900 min-w-[140px]">{m.name}</span>
                        {f ? (
                          <span className="text-xs text-gray-600">
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 mr-2">On file</span>
                            {f.file_name} · {new Date(f.uploaded_at).toLocaleDateString()}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-700">Not uploaded</span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {f && (
                          <>
                            <button onClick={() => openMentorW9(f, false).catch(() => setError("Couldn't open the W-9."))}
                              className="flex items-center gap-1 px-2.5 py-1 text-xs text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200">
                              <Eye className="h-3.5 w-3.5" /> Preview
                            </button>
                            <button onClick={() => openMentorW9(f, true).catch(() => setError("Couldn't open the W-9."))}
                              className="flex items-center gap-1 px-2.5 py-1 text-xs text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-100">
                              <Download className="h-3.5 w-3.5" /> Download
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Sessions table */}
          <div className="rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-4 py-3 bg-gray-50 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-gray-900">
                Sessions ({shown.length}){mentor ? ` · ${money(mentor.hourly_rate)}/hr` : ""}
              </p>
              {mentorName ? (
                <button
                  onClick={() => setShowPay(true)}
                  disabled={selectedLines.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Record payment{selectedLines.length ? ` (${selectedLines.length})` : ""}
                </button>
              ) : (
                <span className="text-xs text-gray-400">Choose one mentor to record a payment.</span>
              )}
            </div>
            {loading ? (
              <p className="px-4 py-6 text-sm text-gray-400">Loading…</p>
            ) : shown.length === 0 ? (
              <p className="px-4 py-6 text-sm text-gray-400">No sessions for this selection.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-white border-b border-gray-100 text-xs text-gray-500 uppercase tracking-wide">
                    <tr>
                      <th className="px-3 py-2 w-8">
                        {mentorName && (
                          <input type="checkbox" checked={allUnpaidSelected}
                            onChange={() =>
                              setSelected(allUnpaidSelected ? new Set() : new Set(unpaidShown.map((l) => l.id)))
                            } />
                        )}
                      </th>
                      <th className="px-3 py-2 text-left">Date</th>
                      {!mentorName && <th className="px-3 py-2 text-left">Mentor</th>}
                      <th className="px-3 py-2 text-left">Mentee</th>
                      <th className="px-3 py-2 text-left">Topic</th>
                      <th className="px-3 py-2 text-right">Hours</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2 text-left">Documents</th>
                      <th className="px-3 py-2 text-left">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {shown.map((l) => {
                      const open = expanded.has(l.id);
                      return (
                        <Fragment key={l.id}>
                          <tr className="hover:bg-gray-50 align-top">
                            <td className="px-3 py-2">
                              {mentorName && !l.paymentId && (
                                <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id)} />
                              )}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">{formatDateOnly(l.date)}</td>
                            {!mentorName && <td className="px-3 py-2 whitespace-nowrap">{l.mentorName}</td>}
                            <td className="px-3 py-2 whitespace-nowrap">{l.menteeName}</td>
                            <td className="px-3 py-2 text-gray-600 max-w-[220px] truncate" title={l.topic}>{l.topic || "—"}</td>
                            <td className="px-3 py-2 text-right">
                              {l.minutes === 0 ? (
                                <span className="text-red-600 text-xs">No hours</span>
                              ) : (
                                l.hours
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">{money(l.amount)}</td>
                            <td className="px-3 py-2">
                              <button
                                onClick={() =>
                                  setExpanded((s) => {
                                    const n = new Set(s);
                                    n.has(l.id) ? n.delete(l.id) : n.add(l.id);
                                    return n;
                                  })
                                }
                                className="flex items-center gap-1 text-xs text-emerald-700 hover:underline"
                              >
                                {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                <Paperclip className="h-3 w-3" />
                                {l.docs.length === 0 ? "None · attach" : `${l.docs.length} file${l.docs.length > 1 ? "s" : ""}`}
                              </button>
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {l.paymentId ? (
                                <span className="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-700">
                                  Paid{l.paidOn ? ` ${formatDateOnly(l.paidOn)}` : ""}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-700">Unpaid</span>
                              )}
                            </td>
                          </tr>
                          {open && (
                            <tr className="bg-gray-50">
                              <td />
                              <td colSpan={mentorName ? 7 : 8} className="px-3 pb-3">
                                {l.docs.length > 0 && (
                                  <div className="flex flex-wrap gap-2 pt-2">
                                    {l.docs.map((d) => (
                                      <button key={d.id}
                                        onClick={() => openReportDocument(d).catch(() => setError("Couldn't open that file."))}
                                        className="text-xs px-2 py-1 bg-white border border-gray-200 rounded-lg hover:bg-emerald-50">
                                        {d.file_name}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <SessionDocuments sessionId={l.id} canUpload />
                                {l.notes && <p className="text-xs text-gray-500 mt-2">Notes: {l.notes}</p>}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Payment history */}
          <div className="rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-4 py-3 bg-gray-50 border-b border-gray-100">
              <p className="text-sm font-semibold text-gray-900">Payments recorded{mentorName ? ` for ${mentorName}` : ""}</p>
            </div>
            {payments.length === 0 ? (
              <p className="px-4 py-5 text-sm text-gray-400">No payments recorded yet.</p>
            ) : (
              <ul className="divide-y divide-gray-50">
                {payments.map((p) => (
                  <li key={p.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <p className="font-medium text-gray-900">
                        {money(p.amount)} · {p.hours} h
                        {!mentorName ? ` · ${p.mentor_name}` : ""}
                      </p>
                      <p className="text-xs text-gray-500">
                        {formatDateOnly(p.paid_on)}
                        {p.method ? ` · ${p.method}` : ""}
                        {p.reference ? ` · ${p.reference}` : ""}
                        {p.recorded_by_name ? ` · by ${p.recorded_by_name}` : ""}
                      </p>
                      {p.notes && <p className="text-xs text-gray-400">{p.notes}</p>}
                    </div>
                    <button onClick={() => undoPayment(p.id)} title="Undo this payment"
                      className="flex items-center gap-1 text-xs text-gray-500 hover:text-red-600">
                      <Undo2 className="h-3.5 w-3.5" /> Undo
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {showPay && mentorName && (
        <RecordPaymentDialog
          mentorName={mentorName}
          sessions={selectedLines}
          onClose={() => setShowPay(false)}
          onDone={async () => {
            setShowPay(false);
            await load();
          }}
        />
      )}
      {showAdd && mentorName && (
        <AddHoursDialog
          mentorName={mentorName}
          onClose={() => setShowAdd(false)}
          onDone={async () => {
            setShowAdd(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

function RecordPaymentDialog({
  mentorName, sessions, onClose, onDone,
}: {
  mentorName: string;
  sessions: MentorSessionLine[];
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const hours = Math.round(sessions.reduce((s, x) => s + x.hours, 0) * 100) / 100;
  const calc = Math.round(sessions.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  const [paidOn, setPaidOn] = useState(todayLocal());
  const [method, setMethod] = useState("Check");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [amount, setAmount] = useState(calc.toFixed(2));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const n = parseFloat(amount);
      await recordMentorPayment({
        mentorName, sessions, paidOn, method, reference, notes,
        amountOverride: Number.isFinite(n) ? n : null,
      });
      await onDone();
    } catch (e: any) {
      setErr(e?.message || "Couldn't record that payment.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-md p-6 space-y-3">
        <h3 className="text-base font-bold text-gray-900">Record payment for {mentorName}</h3>
        <p className="text-sm text-gray-600">
          {sessions.length} session{sessions.length > 1 ? "s" : ""} · {hours} hours · calculated {money(calc)}
        </p>
        <label className="block text-xs text-gray-600">Amount paid
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal"
            className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs text-gray-600">Date paid
            <input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)}
              className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
          </label>
          <label className="block text-xs text-gray-600">Method
            <select value={method} onChange={(e) => setMethod(e.target.value)}
              className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm">
              {["Check", "ACH / direct deposit", "Cash", "Other"].map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
        </div>
        <label className="block text-xs text-gray-600">Check number or reference (optional)
          <input value={reference} onChange={(e) => setReference(e.target.value)}
            className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
        </label>
        <label className="block text-xs text-gray-600">Notes (optional)
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm resize-y" />
        </label>
        {err && <p className="text-xs text-red-600">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
          <button onClick={save} disabled={saving}
            className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
            {saving ? "Saving…" : "Mark as paid"}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddHoursDialog({
  mentorName, onClose, onDone,
}: {
  mentorName: string;
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const [mentees, setMentees] = useState<{ id: string; name: string | null }[]>([]);
  const [menteeId, setMenteeId] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [hours, setHours] = useState("1");
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    getMenteesForMentor(mentorName)
      .then((rows) => {
        setMentees(rows);
        if (rows[0]) setMenteeId(rows[0].id);
      })
      .catch((e) => setErr(e.message));
  }, [mentorName]);

  const save = async () => {
    const h = parseFloat(hours);
    if (!menteeId) return setErr("Choose a mentee.");
    if (!Number.isFinite(h) || h <= 0) return setErr("Enter the hours, for example 1 or 1.5.");
    if (!topic.trim()) return setErr("Add a short topic.");
    setSaving(true);
    setErr(null);
    try {
      await addMenteeSession({
        participant_id: menteeId,
        date,
        topic: topic.trim(),
        notes: notes.trim() || undefined,
        duration: Math.round(h * 60),
        mentor_name: mentorName,
      });
      await onDone();
    } catch (e: any) {
      setErr(e?.message || "Couldn't save the hours.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-md p-6 space-y-3">
        <h3 className="text-base font-bold text-gray-900">Add hours for {mentorName}</h3>
        <p className="text-xs text-gray-500">
          This creates a normal session, so it also shows on the mentee&apos;s record. You can attach documents
          to it afterward.
        </p>
        {mentees.length === 0 ? (
          <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
            No mentees are assigned to {mentorName} yet. Assign one in Program Management first.
          </p>
        ) : (
          <label className="block text-xs text-gray-600">Mentee
            <select value={menteeId} onChange={(e) => setMenteeId(e.target.value)}
              className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm">
              {mentees.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs text-gray-600">Session date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
              className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
          </label>
          <label className="block text-xs text-gray-600">Hours
            <input value={hours} onChange={(e) => setHours(e.target.value)} inputMode="decimal"
              className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
          </label>
        </div>
        <label className="block text-xs text-gray-600">Topic
          <input value={topic} onChange={(e) => setTopic(e.target.value)}
            className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
        </label>
        <label className="block text-xs text-gray-600">Notes (optional)
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            className="block w-full mt-1 border border-gray-200 rounded-lg px-3 py-2 text-sm resize-y" />
        </label>
        {err && <p className="text-xs text-red-600">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
          <button onClick={save} disabled={saving || mentees.length === 0}
            className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
            {saving ? "Saving…" : "Save hours"}
          </button>
        </div>
      </div>
    </div>
  );
}
