"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { SessionsChart } from "./sessions-chart";
import { ClientsByCountyChart } from "./clients-by-county-chart";
import { ReferralsOutcomesReportModal } from "./referrals-outcomes-report-modal";
import { MentorPaymentsModal } from "./mentor-payments-modal";
import { getReportSource, buildReviewQueue } from "@/lib/referrals-outcomes";
import {
  getParticipants,
  getLiveOverviewStats,
  getLiveMentorActivityReport,
  getLiveMentorIncomeReport,
  getLiveOutcomeReport,
  getLiveClientsByCounty,
  getAllFinancialTransactions,
  addFinancialTransaction,
  deleteFinancialTransaction,
  subscribeToFinancialTransactions,
  computeFinancialSummary,
  subscribeToLiveDashboardData,
  type DashboardParticipant,
  type LiveOverviewStats,
  type LiveMentorActivityRow,
  type LiveMentorIncomeRow,
  type LiveOutcomeReport,
  type ChartRow,
  type FinancialTransactionRow,
  type FinancialTransactionCategory,
} from "@/lib/supabase/dashboard-data";
import {
  BarChart3,
  Users,
  UserCheck,
  Receipt,
  TrendingUp,
  ClipboardList,
  ArrowLeft,
  Download,
  Printer,
  Trash2,
  Plus,
  X,
  DollarSign,
  Handshake,
} from "lucide-react";
import { todayLocal } from "@/lib/date-utils";

interface ReportsTabProps {
  showToast: (
    message: string,
    type: "success" | "error" | "info" | "warning",
    duration?: number,
  ) => void;
  profileName: string;
}

type ReportView =
  | "list"
  | "monthly"
  | "participant"
  | "mentor"
  | "mentor-income"
  | "financial"
  | "outcome"
  | "county";

const REVENUE_CATEGORIES: { value: FinancialTransactionCategory; label: string }[] = [
  { value: "grants", label: "Grants" },
  { value: "donations", label: "Donations" },
];
const EXPENSE_CATEGORIES: { value: FinancialTransactionCategory; label: string }[] = [
  { value: "personnel", label: "Personnel" },
  { value: "programming", label: "Programming" },
  { value: "operations", label: "Operations" },
];
const CATEGORY_LABELS: Record<FinancialTransactionCategory, string> = {
  grants: "Grants",
  donations: "Donations",
  personnel: "Personnel",
  programming: "Programming",
  operations: "Operations",
};

// Log a real transaction (grant received, donation received, or an
// expense) - this is what the Financial Summary report is actually
// computed from now, instead of a hand-typed total.
function LogTransactionModal({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (input: {
    category: FinancialTransactionCategory;
    amount: number;
    description: string;
    status: "pending" | "approved";
    transaction_date: string;
  }) => Promise<void>;
}) {
  const [category, setCategory] = useState<FinancialTransactionCategory>("grants");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<"pending" | "approved">("approved");
  const [date, setDate] = useState(() => todayLocal());
  const [saving, setSaving] = useState(false);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto">
        <div className="p-5 border-b border-gray-100 flex justify-between items-center">
          <h2 className="text-lg font-semibold text-gray-900">Log Transaction</h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-xl">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as FinancialTransactionCategory)}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
            >
              <optgroup label="Revenue">
                {REVENUE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Expenses">
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">
                Amount ($)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">
                Date
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. USDA Rural Development grant"
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Status
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as "pending" | "approved")}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
            >
              <option value="approved">Approved - counts toward totals</option>
              <option value="pending">Pending - shown separately, not counted yet</option>
            </select>
          </div>
        </div>
        <div className="p-5 border-t border-gray-100 flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-2 border border-gray-200 rounded-xl text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            disabled={saving || !amount || Number(amount) <= 0}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave({
                  category,
                  amount: Number(amount),
                  description,
                  status,
                  transaction_date: date,
                });
                onClose();
              } finally {
                setSaving(false);
              }
            }}
            className="flex-1 px-4 py-2 bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ReportsTab({ showToast, profileName }: ReportsTabProps) {
  const [currentView, setCurrentView] = useState<ReportView>("list");
  const [showRefOut, setShowRefOut] = useState(false);
  const [showMentorPay, setShowMentorPay] = useState(false);
  const [refOutPending, setRefOutPending] = useState(0);
  const loadRefOutPending = useCallback(() => {
    getReportSource()
      .then((src) => setRefOutPending(buildReviewQueue(src).length))
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadRefOutPending();
  }, [loadRefOutPending]);
  const [participants, setParticipants] = useState<DashboardParticipant[]>([]);
  const [overviewStats, setOverviewStats] = useState<LiveOverviewStats | null>(null);
  const [mentorActivity, setMentorActivity] = useState<LiveMentorActivityRow[]>([]);
  const [mentorIncome, setMentorIncome] = useState<LiveMentorIncomeRow[]>([]);
  const [outcomeReport, setOutcomeReport] = useState<LiveOutcomeReport | null>(null);
  const [countyChartData, setCountyChartData] = useState<ChartRow[]>([]);
  const [transactions, setTransactions] = useState<FinancialTransactionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showLogTransaction, setShowLogTransaction] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const reportContentRef = useRef<HTMLDivElement>(null);

  const loadData = useCallback(async () => {
    try {
      const [parts, overview, mentors, income, outcome, txns] = await Promise.all([
        getParticipants(),
        getLiveOverviewStats(),
        getLiveMentorActivityReport(),
        getLiveMentorIncomeReport(),
        getLiveOutcomeReport(),
        getAllFinancialTransactions(),
      ]);
      setParticipants(parts);
      setOverviewStats(overview);
      setMentorActivity(mentors);
      setMentorIncome(income);
      setOutcomeReport(outcome);
      setTransactions(txns);
      setCountyChartData(await getLiveClientsByCounty(parts));
    } catch (err) {
      console.error("Failed to load report data:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const unsubTxns = subscribeToFinancialTransactions(loadData);
    const unsubLive = subscribeToLiveDashboardData(loadData);
    return () => {
      unsubTxns();
      unsubLive();
    };
  }, [loadData]);

  if (loading || !overviewStats || !outcomeReport) {
    return <div className="p-6 text-sm text-gray-400">Loading reports…</div>;
  }

  const now = new Date();
  const monthYearLabel = now.toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });
  const quarterLabel = `Q${Math.floor(now.getMonth() / 3) + 1} ${now.getFullYear()}`;
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const financialSummary = computeFinancialSummary(transactions, monthStart, monthEnd);
  const monthTransactions = transactions.filter((t) => {
    const d = new Date(t.transaction_date);
    return d >= monthStart && d < monthEnd;
  });

  const logTransaction = async (input: {
    category: FinancialTransactionCategory;
    amount: number;
    description: string;
    status: "pending" | "approved";
    transaction_date: string;
  }) => {
    await addFinancialTransaction({ ...input, created_by: profileName });
    showToast("Transaction logged", "success");
  };

  const removeTransaction = async (id: string) => {
    try {
      await deleteFinancialTransaction(id);
      showToast("Transaction removed", "info");
    } catch (err) {
      console.error("Failed to delete transaction:", err);
      showToast("Couldn't remove that transaction. Please try again.", "error");
    }
  };

  const reports = [
    {
      id: "monthly",
      title: "Monthly Program Report",
      desc: "Overview of all programs for the current month",
      date: monthYearLabel,
      icon: BarChart3,
      color: "bg-emerald-100 text-emerald-600",
    },
    {
      id: "participant",
      title: "Participant Progress Report",
      desc: "Every participant currently in the system",
      date: monthYearLabel,
      icon: Users,
      color: "bg-blue-100 text-blue-600",
    },
    {
      id: "mentor",
      title: "Mentor Activity Report",
      desc: "Sessions, hours and ratings for all mentors",
      date: monthYearLabel,
      icon: UserCheck,
      color: "bg-purple-100 text-purple-600",
    },
    {
      id: "mentor-income",
      title: "Mentor Income Report",
      desc: "Each mentor's accrued earnings from logged sessions",
      date: monthYearLabel,
      icon: DollarSign,
      color: "bg-green-100 text-green-600",
    },
    {
      id: "financial",
      title: "Financial Summary",
      desc: "Invoices, pending approvals and budget overview",
      date: monthYearLabel,
      icon: Receipt,
      color: "bg-amber-100 text-amber-600",
    },
    {
      id: "outcome",
      title: "Outcome Metrics Report",
      desc: "Business launches, capital access and satisfaction",
      date: quarterLabel,
      icon: TrendingUp,
      color: "bg-rose-100 text-rose-600",
    },
    {
      id: "county",
      title: "County Distribution Report",
      desc: "Participant breakdown by county",
      date: monthYearLabel,
      icon: ClipboardList,
      color: "bg-teal-100 text-teal-600",
    },
  ];

  // Report detail components
  const MonthlyReport = () => (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h2 className="text-lg font-bold text-gray-900 mb-4">
          Monthly Program Report
        </h2>
        <p className="text-sm text-gray-500 mb-6">{monthYearLabel}</p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-emerald-50 rounded-lg p-4 text-center">
            <div className="text-2xl font-bold text-emerald-600">
              {overviewStats.total_participants}
            </div>
            <div className="text-sm text-gray-600">Total Participants</div>
            <div className="text-xs text-gray-400">
              {overviewStats.total_participants_growth_pct !== null
                ? `${overviewStats.total_participants_growth_pct >= 0 ? "+" : ""}${overviewStats.total_participants_growth_pct}% new this quarter`
                : "No prior quarter to compare"}
            </div>
          </div>
          <div className="bg-blue-50 rounded-lg p-4 text-center">
            <div className="text-2xl font-bold text-blue-600">
              {overviewStats.sessions_this_month}
            </div>
            <div className="text-sm text-gray-600">Sessions</div>
            <div className="text-xs text-gray-400">this month</div>
          </div>
          <div className="bg-purple-50 rounded-lg p-4 text-center">
            <div className="text-2xl font-bold text-purple-600">
              {overviewStats.avg_satisfaction_pct !== null
                ? `${overviewStats.avg_satisfaction_pct}%`
                : "—"}
            </div>
            <div className="text-sm text-gray-600">Satisfaction</div>
            <div className="text-xs text-gray-400">
              {overviewStats.avg_satisfaction_pct !== null
                ? "based on mentor ratings"
                : "no ratings yet"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  const ParticipantReport = () => (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
      <h2 className="text-lg font-bold text-gray-900 mb-4">
        Participant Progress Report
      </h2>
      <p className="text-sm text-gray-500 mb-6">{monthYearLabel}</p>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="text-left px-4 py-3 font-semibold text-gray-600">
                Name
              </th>
              <th className="text-left px-4 py-3 font-semibold text-gray-600">
                Program
              </th>
              <th className="text-left px-4 py-3 font-semibold text-gray-600">
                Status
              </th>
              <th className="text-left px-4 py-3 font-semibold text-gray-600">
                Mentor
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {participants.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-gray-400">
                  No participants yet.
                </td>
              </tr>
            ) : (
              participants.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3">{p.name || "—"}</td>
                  <td className="px-4 py-3">{p.program_name || "—"}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-1 rounded-full text-xs capitalize ${
                        p.status === "active"
                          ? "bg-emerald-100 text-emerald-700"
                          : p.status === "pending"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-blue-100 text-blue-700"
                      }`}
                    >
                      {p.status || "unknown"}
                    </span>
                  </td>
                  <td className="px-4 py-3">{p.mentor || "Unassigned"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  const MentorReport = () => (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
      <h2 className="text-lg font-bold text-gray-900 mb-4">
        Mentor Activity Report
      </h2>
      <p className="text-sm text-gray-500 mb-6">{monthYearLabel}</p>

      <div className="space-y-4">
        {mentorActivity.length === 0 ? (
          <p className="text-sm text-gray-400">No mentors yet.</p>
        ) : (
          mentorActivity.map((mentor) => (
            <div
              key={mentor.name}
              className="flex items-center justify-between p-3 bg-gray-50 rounded-lg"
            >
              <div>
                <p className="font-medium text-gray-900">{mentor.name}</p>
                <p className="text-xs text-gray-500">
                  {mentor.mentees} active mentees
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-medium text-gray-900">
                  {mentor.sessions} sessions
                </p>
                <p className="text-xs text-gray-500">
                  {mentor.hours} hours •{" "}
                  {mentor.rating !== null ? `${mentor.rating}★` : "not yet rated"}
                </p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );

  const MentorIncomeReport = () => {
    const totalIncome = mentorIncome.reduce((sum, m) => sum + m.income, 0);
    return (
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h2 className="text-lg font-bold text-gray-900 mb-1">
          Mentor Income Report
        </h2>
        <p className="text-sm text-gray-500 mb-6">
          Accrued earnings from logged sessions to date - not a payout,
          nothing here has actually been paid out yet.
        </p>

        {mentorIncome.length === 0 ? (
          <p className="text-sm text-gray-400">No mentors yet.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">
                      Mentor
                    </th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-600">
                      Hours
                    </th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-600">
                      Rate
                    </th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-600">
                      Accrued Income
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {mentorIncome.map((m) => (
                    <tr key={m.name}>
                      <td className="px-4 py-3">{m.name}</td>
                      <td className="px-4 py-3 text-right">{m.hours}</td>
                      <td className="px-4 py-3 text-right">
                        ${m.hourlyRate.toLocaleString()}/hr
                      </td>
                      <td className="px-4 py-3 text-right font-medium">
                        ${m.income.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 pt-4 border-t border-gray-100 flex justify-between text-sm">
              <span className="font-semibold text-gray-900">
                Total Accrued Income
              </span>
              <span className="font-semibold text-green-600">
                ${totalIncome.toLocaleString()}
              </span>
            </div>
          </>
        )}
      </div>
    );
  };

  const FinancialReport = () => (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-lg font-bold text-gray-900">Financial Summary</h2>
            <p className="text-sm text-gray-500 mt-1">{monthYearLabel}</p>
          </div>
          <button
            onClick={() => setShowLogTransaction(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Log Transaction
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <h3 className="font-semibold text-gray-900 mb-3">Revenue</h3>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-600">Grants</span>
                <span className="font-medium">
                  ${financialSummary.grants.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-600">Donations</span>
                <span className="font-medium">
                  ${financialSummary.donations.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-sm border-t pt-2 mt-2">
                <span className="font-semibold">Total Revenue</span>
                <span className="font-semibold">
                  ${financialSummary.totalRevenue.toLocaleString()}
                </span>
              </div>
            </div>
          </div>
          <div>
            <h3 className="font-semibold text-gray-900 mb-3">Expenses</h3>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-600">Personnel</span>
                <span className="font-medium">
                  ${financialSummary.personnel.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-600">Programming</span>
                <span className="font-medium">
                  ${financialSummary.programming.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-600">Operations</span>
                <span className="font-medium">
                  ${financialSummary.operations.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-sm border-t pt-2 mt-2">
                <span className="font-semibold">Total Expenses</span>
                <span className="font-semibold">
                  ${financialSummary.totalExpenses.toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-gray-100">
          <div className="flex justify-between text-sm">
            <span className="font-semibold text-gray-900">Net Surplus</span>
            <span className="font-semibold text-emerald-600">
              ${financialSummary.netSurplus.toLocaleString()}
            </span>
          </div>
          <div className="mt-2 text-xs text-gray-500">
            {financialSummary.pendingCount} invoice
            {financialSummary.pendingCount === 1 ? "" : "s"} pending approval ($
            {financialSummary.pendingAmount.toLocaleString()})
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h3 className="font-semibold text-gray-900 mb-3">
          {monthYearLabel} Transactions
        </h3>
        {monthTransactions.length === 0 ? (
          <p className="text-sm text-gray-400">
            No transactions logged for {monthYearLabel} yet.
          </p>
        ) : (
          <div className="space-y-1">
            {monthTransactions.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between py-2 border-b border-gray-50 last:border-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-gray-900">
                      {CATEGORY_LABELS[t.category]}
                    </span>
                    {t.status === "pending" && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-amber-100 text-amber-700">
                        Pending
                      </span>
                    )}
                  </div>
                  {t.description && (
                    <p className="text-xs text-gray-500 truncate">{t.description}</p>
                  )}
                  <p className="text-xs text-gray-400">
                    {new Date(t.transaction_date).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })}
                    {t.created_by ? ` · ${t.created_by}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-sm font-semibold text-gray-900">
                    ${Number(t.amount).toLocaleString()}
                  </span>
                  <button
                    onClick={() => removeTransaction(t.id)}
                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const OutcomeReport = () => (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
      <h2 className="text-lg font-bold text-gray-900 mb-4">
        Outcome Metrics Report
      </h2>
      <p className="text-sm text-gray-500 mb-6">{quarterLabel}</p>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="text-center p-3 bg-green-50 rounded-lg">
          <div className="text-2xl font-bold text-green-600">
            {outcomeReport.businessLaunches}
          </div>
          <div className="text-xs text-gray-600">Business Launches</div>
        </div>
        <div className="text-center p-3 bg-blue-50 rounded-lg">
          <div className="text-2xl font-bold text-blue-600">
            {outcomeReport.satisfactionPct !== null
              ? `${outcomeReport.satisfactionPct}%`
              : "—"}
          </div>
          <div className="text-xs text-gray-600">Satisfaction</div>
        </div>
        <div className="text-center p-3 bg-purple-50 rounded-lg">
          <div className="text-2xl font-bold text-purple-600">
            {outcomeReport.mentorMatches}
          </div>
          <div className="text-xs text-gray-600">Mentor Matches</div>
        </div>
        <div className="text-center p-3 bg-amber-50 rounded-lg">
          <div className="text-2xl font-bold text-amber-600">
            {outcomeReport.referrals}
          </div>
          <div className="text-xs text-gray-600">Referrals</div>
        </div>
        <div className="text-center p-3 bg-teal-50 rounded-lg">
          <div className="text-2xl font-bold text-teal-600">
            {outcomeReport.mentoringSessions}
          </div>
          <div className="text-xs text-gray-600">Mentoring Sessions</div>
        </div>
        <div className="text-center p-3 bg-sky-50 rounded-lg">
          <div className="text-2xl font-bold text-sky-600">
            {outcomeReport.mentoringHours}
          </div>
          <div className="text-xs text-gray-600">Mentoring Hours</div>
        </div>
      </div>
    </div>
  );

  const countyTotal = countyChartData.reduce((sum, c) => sum + c.value, 0);

  const CountyReport = () => (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
      <div className="flex items-start justify-between mb-4">
        <div>
          <h2 className="text-lg font-bold text-gray-900">
            County Distribution Report
          </h2>
          <p className="text-sm text-gray-500 mt-1">{monthYearLabel}</p>
        </div>
      </div>

      <div className="space-y-3">
        {countyChartData.length === 0 ? (
          <p className="text-sm text-gray-400">No county data yet.</p>
        ) : (
          countyChartData.map((item) => {
            const percentage =
              countyTotal > 0 ? Math.round((item.value / countyTotal) * 100) : 0;
            return (
              <div key={item.label}>
                <div className="flex justify-between text-sm mb-1">
                  <span className="font-medium text-gray-700">{item.label}</span>
                  <span className="text-gray-500">
                    {item.value} participants ({percentage}%)
                  </span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-2">
                  <div
                    className="bg-emerald-600 h-2 rounded-full"
                    style={{ width: `${percentage}%` }}
                  ></div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const generatePDF = async () => {
    if (!reportContentRef.current) return;
    setExportingPdf(true);
    try {
      const [{ toCanvas }, { default: jsPDF }] = await Promise.all([
        import("html-to-image"),
        import("jspdf"),
      ]);
      // Without an explicit width/height, toCanvas falls back to its own
      // measurement of the node, which came out narrower than the real
      // rendered content on reports using a two-column layout (Financial
      // Summary) - the right-aligned $ amounts in the Expenses column and
      // every transaction row got silently clipped off the edge of the
      // exported PDF even though they display fine on screen. Passing the
      // real on-screen size from getBoundingClientRect (rounded up so a
      // fractional pixel doesn't get truncated) forces it to capture
      // exactly what's visible instead of guessing.
      const rect = reportContentRef.current.getBoundingClientRect();
      const canvas = await toCanvas(reportContentRef.current, {
        backgroundColor: "#ffffff",
        pixelRatio: 2,
        width: Math.ceil(rect.width),
        height: Math.ceil(rect.height),
      });
      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "px",
        format: [canvas.width, canvas.height],
      });
      pdf.addImage(imgData, "PNG", 0, 0, canvas.width, canvas.height);
      const reportTitle = reports.find((r) => r.id === currentView)?.title || "report";
      const fileSlug = reportTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const dateLabel = todayLocal();
      pdf.save(`${fileSlug}-${dateLabel}.pdf`);
      showToast("PDF downloaded", "success");
    } catch (err) {
      console.error("Failed to export report to PDF:", err);
      showToast("Couldn't export that report to PDF. Please try again.", "error");
    } finally {
      setExportingPdf(false);
    }
  };

  const renderReportContent = () => {
    switch (currentView) {
      case "monthly":
        return <MonthlyReport />;
      case "participant":
        return <ParticipantReport />;
      case "mentor":
        return <MentorReport />;
      case "mentor-income":
        return <MentorIncomeReport />;
      case "financial":
        return <FinancialReport />;
      case "outcome":
        return <OutcomeReport />;
      case "county":
        return <CountyReport />;
      default:
        return null;
    }
  };

  // If viewing a specific report
  if (currentView !== "list") {
    const currentReport = reports.find((r) => r.id === currentView);
    return (
      <div>
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setCurrentView("list")}
              className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
            >
              <ArrowLeft className="h-5 w-5 text-gray-600" />
            </button>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">
                {currentReport?.title}
              </h1>
              <p className="text-sm text-gray-500 mt-1">
                {currentReport?.date}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => {
                window.print();
                showToast(
                  "🖨️ Print dialog opened. Use browser print to save as PDF.",
                  "info",
                  3000,
                );
              }}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 flex items-center gap-2"
            >
              <Printer className="h-4 w-4" />
              Print
            </button>
            <button
              onClick={generatePDF}
              disabled={exportingPdf}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 flex items-center gap-2 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {exportingPdf ? "Exporting…" : "Export PDF"}
            </button>
          </div>
        </div>
        <div ref={reportContentRef}>{renderReportContent()}</div>

        {showLogTransaction && (
          <LogTransactionModal
            onClose={() => setShowLogTransaction(false)}
            onSave={logTransaction}
          />
        )}
      </div>
    );
  }

  // Main reports list view
  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Reports</h1>
        <p className="text-sm text-gray-500 mt-1">View program reports</p>
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {reports.map((r) => (
            <button
              key={r.id}
              onClick={() => setCurrentView(r.id as ReportView)}
              className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 flex items-start gap-4 hover:border-emerald-300 hover:shadow-md transition-all text-left w-full cursor-pointer"
            >
              <div className={`p-2.5 rounded-lg shrink-0 ${r.color}`}>
                <r.icon className="h-5 w-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-semibold text-gray-900">
                  {r.title}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">{r.desc}</p>
              </div>
              <span className="text-emerald-600 text-sm">→</span>
            </button>
          ))}
          <button
            onClick={() => setShowRefOut(true)}
            className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 flex items-start gap-4 hover:border-emerald-300 hover:shadow-md transition-all text-left w-full cursor-pointer"
          >
            <div className="p-2.5 rounded-lg shrink-0 bg-indigo-100 text-indigo-600">
              <Handshake className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">
                Referrals and Outcomes Report
                {refOutPending > 0 && (
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-semibold align-middle">
                    {refOutPending} pending review
                  </span>
                )}
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Referrals made, outcomes achieved, capital and jobs. Review mentor entries.
              </p>
            </div>
            <span className="text-emerald-600 text-sm">→</span>
          </button>
          <button
            onClick={() => setShowMentorPay(true)}
            className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 flex items-start gap-4 hover:border-emerald-300 hover:shadow-md transition-all text-left w-full cursor-pointer"
          >
            <div className="p-2.5 rounded-lg shrink-0 bg-emerald-100 text-emerald-600">
              <Handshake className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">
                Mentor Hours &amp; Payments
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Hours, documents and paid vs unpaid by mentor and date range.
              </p>
            </div>
            <span className="text-emerald-600 text-sm">→</span>
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <SessionsChart />
          <ClientsByCountyChart data={countyChartData} />
        </div>
      </div>
      {showMentorPay && (
        <MentorPaymentsModal onClose={() => setShowMentorPay(false)} />
      )}
      {showRefOut && (
        <ReferralsOutcomesReportModal
          onClose={() => {
            setShowRefOut(false);
            loadRefOutPending();
          }}
        />
      )}
    </>
  );
}
