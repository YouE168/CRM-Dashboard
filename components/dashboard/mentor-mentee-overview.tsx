"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Target, MessageCircle, Calendar, Copy, Check, ChevronRight, ChevronLeft, Send, Search, X } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import {
  getMentorProfileByEmail,
  getMenteesForMentor,
  getAllSessionsForMentor,
  getNotesForParticipants,
  toggleGoalCompleted,
  addMenteeNote,
  subscribeToMenteeData,
  type MenteeGoalRow,
  type MenteeNoteRow,
} from "@/lib/supabase/dashboard-data";
import { todayLocal, formatDateOnly } from "@/lib/date-utils";

interface MenteeLite {
  id: string;
  name: string;
  email: string;
  program: string;
  sessionsCompleted: number;
}

// Two mentee cards per page (side by side on wide screens).
const PAGE_SIZE = 2;

const colors = [
  "bg-emerald-100 text-emerald-700",
  "bg-blue-100 text-blue-700",
  "bg-purple-100 text-purple-700",
  "bg-amber-100 text-amber-700",
];

function initials(name: string) {
  return (
    name.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?"
  );
}

// "Your mentees at a glance" for the mentor's first page: every mentee's
// goals, notes and next session without opening a detail window.
export function MentorMenteeOverview({
  mentorEmail,
  authorName,
}: {
  mentorEmail: string;
  authorName: string;
}) {
  const router = useRouter();
  const [mentees, setMentees] = useState<MenteeLite[]>([]);
  const [goals, setGoals] = useState<Record<string, MenteeGoalRow[]>>({});
  const [notes, setNotes] = useState<Record<string, MenteeNoteRow[]>>({});
  const [nextSession, setNextSession] = useState<Record<string, { date: string; topic: string }>>({});
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [showAllGoals, setShowAllGoals] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const load = useCallback(async () => {
    try {
      const mentor = await getMentorProfileByEmail(mentorEmail);
      if (!mentor) {
        setMentees([]);
        return;
      }
      const rows = await getMenteesForMentor(mentor.name);
      const list: MenteeLite[] = rows.map((m) => ({
        id: m.id,
        name: m.name ?? "",
        email: m.email ?? "",
        program: m.program_name ?? "",
        sessionsCompleted: m.sessions_completed ?? 0,
      }));
      setMentees(list);
      const ids = list.map((m) => m.id);
      if (ids.length === 0) return;

      const [goalRes, noteRows, sessions] = await Promise.all([
        supabase
          .from("mentee_goals")
          .select("*")
          .in("participant_id", ids)
          .order("created_at", { ascending: true }),
        getNotesForParticipants(ids),
        getAllSessionsForMentor(mentor.name),
      ]);
      if (goalRes.error) throw goalRes.error;

      const g: Record<string, MenteeGoalRow[]> = {};
      for (const r of goalRes.data ?? []) {
        if (r.participant_id) (g[r.participant_id] ||= []).push(r as MenteeGoalRow);
      }
      setGoals(g);

      const n: Record<string, MenteeNoteRow[]> = {};
      for (const r of noteRows) {
        if (r.participant_id) (n[r.participant_id] ||= []).push(r);
      }
      setNotes(n);

      const today = todayLocal();
      const next: Record<string, { date: string; topic: string }> = {};
      for (const s of [...sessions].sort((a, b) => (a.date < b.date ? -1 : 1))) {
        if (s.participant_id && s.date >= today && !next[s.participant_id]) {
          next[s.participant_id] = { date: s.date, topic: s.topic || "Mentoring session" };
        }
      }
      setNextSession(next);
      setError(null);
    } catch (err) {
      console.error("Failed to load mentee overview:", err);
      setError("Couldn't load your mentees' goals and notes. Please refresh.");
    } finally {
      setLoading(false);
    }
  }, [mentorEmail]);

  useEffect(() => {
    load();
    return subscribeToMenteeData(load);
  }, [load]);

  const toggleGoal = async (goal: MenteeGoalRow) => {
    setBusy(goal.id);
    try {
      await toggleGoalCompleted(goal.id, !goal.completed);
      await load();
    } catch (err) {
      console.error(err);
      setError("Couldn't update that goal.");
    } finally {
      setBusy(null);
    }
  };

  const sendNote = async (menteeId: string) => {
    const text = (drafts[menteeId] || "").trim();
    if (!text) return;
    setBusy(`note-${menteeId}`);
    try {
      await addMenteeNote(menteeId, text, authorName);
      setDrafts((d) => ({ ...d, [menteeId]: "" }));
      await load();
    } catch (err) {
      console.error(err);
      setError("Couldn't save that note. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const copyEmail = async (id: string, email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      setError("Couldn't copy the email. Select it and copy manually.");
    }
  };

  const today = useMemo(() => todayLocal(), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return mentees;
    return mentees.filter(
      (m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q),
    );
  }, [mentees, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  if (loading) return null;
  if (mentees.length === 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between flex-wrap gap-2">
        <div>
          <h3 className="text-lg font-semibold text-gray-900">Your mentees at a glance</h3>
          <p className="text-sm text-gray-500">
            Goals, notes and next session for each mentee, all in one place.
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative">
            <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Search by name or email"
              aria-label="Search mentees by name or email"
              className="w-64 border border-gray-200 rounded-lg pl-9 pr-8 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
            {query && (
              <button
                onClick={() => {
                  setQuery("");
                  setPage(0);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-600"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            onClick={() => router.push("/mentor/dashboard")}
            className="text-sm text-emerald-700 hover:underline flex items-center gap-1"
          >
            Open full mentee view <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      {filtered.length === 0 && (
        <p className="text-sm text-gray-500 bg-white border border-gray-100 rounded-xl px-4 py-6 text-center">
          No mentees match &ldquo;{query}&rdquo;.
        </p>
      )}

      <div className="relative">
        <button
          onClick={() => setPage(Math.max(0, safePage - 1))}
          disabled={safePage === 0}
          className="absolute -left-4 sm:-left-6 top-[48%] -translate-y-1/2 z-10 h-12 w-12 flex items-center justify-center rounded-full bg-emerald-600 text-white shadow-md hover:bg-emerald-700 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-emerald-600"
          aria-label="Previous mentees"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
        <button
          onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}
          disabled={safePage >= pageCount - 1}
          className="absolute -right-4 sm:-right-6 top-[48%] -translate-y-1/2 z-10 h-12 w-12 flex items-center justify-center rounded-full bg-emerald-600 text-white shadow-md hover:bg-emerald-700 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-emerald-600"
          aria-label="Next mentees"
        >
          <ChevronRight className="h-6 w-6" />
        </button>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {visible.map((m, idx) => {
          const mg = goals[m.id] ?? [];
          const done = mg.filter((g) => g.completed).length;
          const pct = mg.length ? Math.round((done / mg.length) * 100) : 0;
          const open = showAllGoals.has(m.id);
          const shownGoals = open ? mg : mg.slice(0, 4);
          const mn = (notes[m.id] ?? []).slice(0, 3);
          const ns = nextSession[m.id];
          return (
            <div key={m.id} className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-semibold shrink-0 ${colors[idx % colors.length]}`}
                  >
                    {initials(m.name)}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 truncate">{m.name}</p>
                    <p className="text-xs text-gray-500 truncate">
                      {m.program || "No program"} · {m.sessionsCompleted} session
                      {m.sessionsCompleted === 1 ? "" : "s"} logged
                    </p>
                    {m.email && (
                      <button
                        onClick={() => copyEmail(m.id, m.email)}
                        className="mt-0.5 inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline"
                        title="Copy email address"
                      >
                        {copied === m.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copied === m.id ? "Copied" : m.email}
                      </button>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => router.push(`/mentor/settings?mentee=${m.id}&tab=sessions`)}
                  className="shrink-0 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-100"
                >
                  Log session
                </button>
              </div>

              <div className="px-5 py-3 border-b border-gray-50 text-sm flex items-center gap-2 text-gray-600">
                <Calendar className="h-4 w-4 text-gray-400" />
                {ns ? (
                  <span>
                    Next session: <span className="font-medium text-gray-800">{formatDateOnly(ns.date)}</span>
                    {" · "}
                    {ns.topic}
                  </span>
                ) : (
                  <span className="text-gray-400">No upcoming session scheduled</span>
                )}
              </div>

              <div className="px-5 py-4 border-b border-gray-50">
                <div className="flex items-center justify-between mb-2">
                  <button
                    onClick={() => router.push(`/mentor/dashboard?mentee=${m.id}&tab=goals`)}
                    className="group text-sm font-semibold text-gray-900 flex items-center gap-1.5 hover:text-emerald-700"
                    title={`Open ${m.name.split(" ")[0] || "mentee"}'s goals`}
                  >
                    <Target className="h-4 w-4 text-emerald-600" /> Goals
                    <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-emerald-600" />
                  </button>
                  <span className="text-xs text-gray-500">
                    {mg.length === 0 ? "None yet" : `${done} of ${mg.length} done · ${pct}%`}
                  </span>
                </div>
                {mg.length > 0 && (
                  <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden mb-3">
                    <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                  </div>
                )}
                {mg.length === 0 ? (
                  <p className="text-xs text-gray-400">
                    {m.name.split(" ")[0]} hasn&apos;t added any goals yet.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {shownGoals.map((g) => {
                      const overdue = !g.completed && g.due_date && g.due_date < today;
                      return (
                        <li key={g.id} className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={g.completed}
                            disabled={busy === g.id}
                            onChange={() => toggleGoal(g)}
                            className="mt-1 accent-emerald-600"
                          />
                          <div className="min-w-0">
                            <p className={g.completed ? "line-through text-gray-400" : "text-gray-800"}>
                              {g.title}
                            </p>
                            <p className="text-xs text-gray-400">
                              {g.category ? `${g.category}` : ""}
                              {g.category && g.due_date ? " · " : ""}
                              {g.due_date && (
                                <span className={overdue ? "text-red-500" : ""}>
                                  Due {formatDateOnly(g.due_date)}
                                  {overdue ? " (overdue)" : ""}
                                </span>
                              )}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {mg.length > 4 && (
                  <button
                    onClick={() =>
                      setShowAllGoals((s) => {
                        const n = new Set(s);
                        n.has(m.id) ? n.delete(m.id) : n.add(m.id);
                        return n;
                      })
                    }
                    className="mt-2 text-xs text-emerald-700 hover:underline"
                  >
                    {open ? "Show fewer" : `Show all ${mg.length} goals`}
                  </button>
                )}
              </div>

              <div className="px-5 py-4">
                <button
                  onClick={() => router.push(`/mentor/dashboard?mentee=${m.id}&tab=notes`)}
                  className="group text-sm font-semibold text-gray-900 flex items-center gap-1.5 mb-1 hover:text-emerald-700"
                  title={`Open ${m.name.split(" ")[0] || "mentee"}'s notes`}
                >
                  <MessageCircle className="h-4 w-4 text-amber-600" /> Notes
                  <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-emerald-600" />
                </button>
                <p className="text-[11px] text-gray-400 mb-2">
                  Notes here are shared with {m.name.split(" ")[0] || "the mentee"}.
                </p>
                {mn.length === 0 ? (
                  <p className="text-xs text-gray-400 mb-2">No notes yet.</p>
                ) : (
                  <ul className="space-y-2 mb-3">
                    {mn.map((n) => (
                      <li key={n.id} className="bg-gray-50 rounded-lg px-3 py-2">
                        <p className="text-sm text-gray-700 whitespace-pre-wrap">{n.note}</p>
                        <p className="text-[11px] text-gray-400 mt-1">
                          {n.author ? `${n.author} · ` : ""}
                          {new Date(n.created_at).toLocaleDateString()}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex gap-2">
                  <input
                    value={drafts[m.id] || ""}
                    onChange={(e) => setDrafts((d) => ({ ...d, [m.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") sendNote(m.id);
                    }}
                    placeholder="Add a note…"
                    className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                  <button
                    onClick={() => sendNote(m.id)}
                    disabled={busy === `note-${m.id}` || !(drafts[m.id] || "").trim()}
                    className="px-3 py-2 bg-amber-600 text-white rounded-lg text-sm hover:bg-amber-700 disabled:opacity-40"
                    aria-label="Add note"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      </div>

      <p className="text-xs text-gray-500 text-center pt-1">
        {filtered.length === 0
          ? "0 mentees"
          : `${safePage * PAGE_SIZE + 1}\u2013${Math.min(
              filtered.length,
              safePage * PAGE_SIZE + PAGE_SIZE,
            )} of ${filtered.length} mentees`}
      </p>
    </div>
  );
}
