"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime } from "@/lib/format";
import type { AttendanceLog } from "@/types/database";
import { Clock, Loader2, LogIn, LogOut, X } from "lucide-react";

interface AttendanceHistoryModalProps {
  memberId: string;
  onClose: () => void;
}

export function AttendanceHistoryModal({
  memberId,
  onClose,
}: AttendanceHistoryModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const { data } = await supabase
          .from("attendance_logs")
          .select("*")
          .eq("member_id", memberId)
          .order("clocked_at", { ascending: false })
          .limit(30);
        setLogs((data ?? []) as AttendanceLog[]);
      } finally {
        setLoading(false);
      }
    })();
  }, [memberId, supabase]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[75vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Clock className="h-4 w-4 text-indigo-400" />
            個人上下班打卡紀錄
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex justify-center py-10 text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : logs.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              尚無打卡紀錄
            </p>
          ) : (
            <div className="space-y-2.5">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    {log.action === "clock_in" ? (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-1 font-semibold text-emerald-300">
                        <LogIn className="h-3.5 w-3.5" />
                        上班打卡
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 font-semibold text-rose-300">
                        <LogOut className="h-3.5 w-3.5" />
                        下班打卡
                      </span>
                    )}
                    {log.note && (
                      <span className="text-slate-400">{log.note}</span>
                    )}
                  </div>
                  <span className="font-mono text-slate-300">
                    {formatDateTime(log.clocked_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
