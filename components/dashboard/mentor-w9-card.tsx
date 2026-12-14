"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Upload, Download, Eye, ShieldCheck } from "lucide-react";
import {
  type MentorW9,
  getMentorW9,
  uploadMentorW9,
  openMentorW9,
} from "@/lib/mentor-payments";

// Mentor's own W-9: upload (or replace) and download. Stored in a private
// bucket; only this mentor and admin/staff can open it.
export function MentorW9Card({
  mentorId,
  uploaderName,
}: {
  mentorId: string;
  uploaderName: string;
}) {
  const [w9, setW9] = useState<MentorW9 | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setW9(await getMentorW9(mentorId));
    } catch (e) {
      console.error("Failed to load W-9:", e);
    } finally {
      setLoading(false);
    }
  }, [mentorId]);

  useEffect(() => {
    load();
  }, [load]);

  const handle = async (files: FileList | null) => {
    if (!files?.[0]) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await uploadMentorW9(mentorId, files[0], uploaderName);
      await load();
      setDone(true);
    } catch (e: any) {
      setError(e?.message || "Couldn't upload that file. Please try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <FileText className="h-5 w-5 text-emerald-600" />
            W-9 Form
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            Upload your signed W-9 so you can be paid for mentoring. It is stored privately and
            only you and the RCP administrator can see it.
          </p>
        </div>
        <ShieldCheck className="h-5 w-5 text-gray-300 shrink-0" />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {loading ? (
          <span className="text-sm text-gray-400">Loading…</span>
        ) : w9 ? (
          <span className="text-sm text-gray-700">
            <span className="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-700 mr-2">
              On file
            </span>
            {w9.file_name} · uploaded {new Date(w9.uploaded_at).toLocaleDateString()}
          </span>
        ) : (
          <span className="text-sm text-amber-700">
            <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-700 mr-2">
              Needed
            </span>
            No W-9 uploaded yet
          </span>
        )}

        <input
          ref={input}
          type="file"
          className="hidden"
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          onChange={(e) => handle(e.target.files)}
        />
        <button
          onClick={() => input.current?.click()}
          disabled={busy}
          className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 disabled:opacity-50"
        >
          <Upload className="h-4 w-4" />
          {busy ? "Uploading…" : w9 ? "Replace W-9" : "Upload W-9"}
        </button>
        {w9 && (
          <button
            onClick={() => openMentorW9(w9, false).catch(() => setError("Couldn't open that file."))}
            className="flex items-center gap-1.5 px-3 py-2 text-sm text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200"
          >
            <Eye className="h-4 w-4" /> Preview
          </button>
        )}
        {w9 && (
          <button
            onClick={() => openMentorW9(w9, true).catch(() => setError("Couldn't open that file."))}
            className="flex items-center gap-1.5 px-3 py-2 text-sm text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200"
          >
            <Download className="h-4 w-4" /> Download
          </button>
        )}
      </div>
      <p className="text-xs text-gray-400 mt-2">PDF, PNG or JPG, up to 10 MB.</p>
      {done && <p className="text-sm text-emerald-700 mt-2">W-9 uploaded. Thank you!</p>}
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </div>
  );
}
