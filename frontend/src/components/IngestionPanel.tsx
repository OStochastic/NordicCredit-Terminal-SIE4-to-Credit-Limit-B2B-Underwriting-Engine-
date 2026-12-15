"use client";

import React, { useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import { FortnoxStatus, UnderwritingDecision } from "@/lib/api";

interface IngestionPanelProps {
  decision: UnderwritingDecision | null;
  uploading: boolean;
  syncingFortnox: boolean;
  fortnoxStatus: FortnoxStatus | null;
  error: string | null;
  onUploadFile: (file: File) => Promise<void>;
  onSyncFortnox: () => Promise<void>;
}

export function IngestionPanel({
  decision,
  uploading,
  syncingFortnox,
  fortnoxStatus,
  error,
  onUploadFile,
  onSyncFortnox,
}: IngestionPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await onUploadFile(files[0]);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    await handleFiles(e.dataTransfer.files);
  };

  const hasIntegrityError =
    decision !== null &&
    (decision.unbalanced_vouchers > 0 ||
      Math.abs(decision.statements.balance_sheet.balance_check_diff) > 0.01);

  return (
    <section className="terminal-panel rounded-md p-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Drag-and-Drop SIE4 Zone */}
        <div
          id="sie4-dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
          }}
          className={`flex flex-1 cursor-pointer items-center justify-between gap-3 rounded border border-dashed px-3.5 py-2.5 transition-colors ${
            isDragging
              ? "border-sky-400 bg-sky-500/10"
              : "border-[#334155] bg-[#0F151D] hover:border-sky-500/60 hover:bg-[#131A22]"
          }`}
        >
          <input
            ref={inputRef}
            id="sie4-file-input"
            type="file"
            accept=".se,.si,.sie,.txt"
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[#1E293B] bg-[#131A22] text-sky-400">
              {uploading ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <UploadCloud className="h-4 w-4" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <span>
                  {uploading
                    ? "Parsing SIE4 bytes & reconstructing BAS accounts..."
                    : "Drop Swedish SIE4 file (.se / .si) or click to ingest"}
                </span>
                {decision?.source_filename && !uploading && (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded bg-[#131A22] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                    <FileCode2 className="h-3 w-3 text-sky-400" />
                    {decision.source_filename}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400">
                Auto-detects CP437 (PC8) / UTF-8 / Latin-1 • Enforces #VER double-entry balance
                check • Zero LLM guesswork
              </div>
            </div>
          </div>

          <span className="shrink-0 rounded border border-[#1E293B] bg-[#131A22] px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
            Browse .SE
          </span>
        </div>

        {/* Parser Integrity Telemetry Readout */}
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          {decision && (
            <div className="terminal-subpanel flex flex-wrap items-center gap-3 rounded px-3 py-2 font-mono text-[11px]">
              <div>
                <span className="text-slate-500">ENC </span>
                <span className="font-semibold uppercase text-sky-300">
                  {decision.encoding_detected}
                </span>
              </div>
              <span className="text-slate-700">|</span>
              <div>
                <span className="text-slate-500">#VER </span>
                <span className="font-semibold text-slate-200 tabular-nums">
                  {decision.total_vouchers}
                </span>
              </div>
              <span className="text-slate-700">|</span>
              <div className="flex items-center gap-1">
                {hasIntegrityError ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span className="text-slate-500">DIFF </span>
                <span
                  className={`font-semibold tabular-nums ${
                    hasIntegrityError ? "text-rose-400" : "text-emerald-400"
                  }`}
                >
                  {decision.max_voucher_diff.toFixed(2)} SEK
                </span>
              </div>
              <span className="text-slate-700">|</span>
              <div>
                <span className="text-slate-500">SRC </span>
                <span className="text-slate-300">
                  {decision.statements.balance_sheet.balance_source === "UB_REPORTED"
                    ? "#UB/#RES"
                    : "#IB+#TRANS"}
                </span>
              </div>
            </div>
          )}

          {fortnoxStatus?.connected && (
            <button
              type="button"
              disabled={syncingFortnox}
              onClick={onSyncFortnox}
              className="flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 font-mono text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingFortnox ? "animate-spin" : ""}`} />
              <span>PULL /3/SIE/4</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-2.5 flex items-center gap-2 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}
    </section>
  );
}
