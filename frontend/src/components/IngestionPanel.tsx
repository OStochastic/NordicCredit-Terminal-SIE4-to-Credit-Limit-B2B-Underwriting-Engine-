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
    <section className="ramp-card rounded-2xl p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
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
          className={`flex flex-1 cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 transition-colors ${
            isDragging
              ? "border-[#111111] bg-[#E4F629]/20"
              : "border-zinc-300 bg-[#F7F7F5] hover:border-[#111111]"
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
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-[#111111]">
              {uploading ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <UploadCloud className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#111111]">
                <span>
                  {uploading
                    ? "Läser SIE4-bytes & rekonstruerar BAS-konton..."
                    : "Dra & släpp svensk SIE4-fil (.se / .si) eller klicka för att ladda upp"}
                </span>
                {decision?.source_filename && !uploading && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2 py-0.5 font-mono text-[10px] text-zinc-600">
                    <FileCode2 className="h-3 w-3" />
                    {decision.source_filename}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-zinc-500">
                CP437 (PC8) / UTF-8 / Latin-1 · Dubbel bokföringskontroll på varje #VER · 100 %
                deterministiskt
              </div>
            </div>
          </div>

          <span className="ramp-btn-secondary shrink-0 rounded-lg px-3 py-1.5 text-xs">
            Välj .SE
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          {decision && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-[#F7F7F5] px-3.5 py-2 font-mono text-[11px]">
              <div>
                <span className="text-zinc-400">ENC </span>
                <span className="font-semibold uppercase text-[#111111]">
                  {decision.encoding_detected}
                </span>
              </div>
              <span className="text-zinc-300">|</span>
              <div>
                <span className="text-zinc-400">#VER </span>
                <span className="font-semibold text-[#111111] tabular-nums">
                  {decision.total_vouchers}
                </span>
              </div>
              <span className="text-zinc-300">|</span>
              <div className="flex items-center gap-1">
                {hasIntegrityError ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-[#991B1B]" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#065F46]" />
                )}
                <span
                  className={`font-semibold tabular-nums ${
                    hasIntegrityError ? "text-[#991B1B]" : "text-[#065F46]"
                  }`}
                >
                  {decision.max_voucher_diff.toFixed(2)} SEK
                </span>
              </div>
            </div>
          )}

          {fortnoxStatus?.connected && (
            <button
              type="button"
              disabled={syncingFortnox}
              onClick={onSyncFortnox}
              className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingFortnox ? "animate-spin" : ""}`} />
              <span>Hämta /3/sie/4</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </section>
  );
}
