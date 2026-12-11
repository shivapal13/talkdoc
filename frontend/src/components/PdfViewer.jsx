import { useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api } from "../services/api";

export default function PdfViewer({
  document,
  targetPage = 1,
  onPageChange,
}) {
  const [blobUrl, setBlobUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [zoom, setZoom] = useState(100);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const totalPages = document?.metadata_?.page_count || 1;
  const page = Math.min(Math.max(targetPage, 1), totalPages);

  useEffect(() => {
    let active = true;
    let objectUrl;
    const controller = new AbortController();

    const loadDocument = async () => {
      if (!document?.id) {
        setLoading(false);
        return;
      }

      try {
        const blob = await api.downloadDocumentBlob(document.id, {
          signal: controller.signal,
        });
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      } catch (loadError) {
        if (loadError.name !== "AbortError" && active) {
          setError(loadError.message || "Unable to load preview.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadDocument();
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [document?.id, loadAttempt]);

  const changePage = (nextPage) => {
    if (nextPage < 1 || nextPage > totalPages) return;
    onPageChange?.(nextPage);
  };

  const fileActionsDisabled = loading || !blobUrl;

  return (
    <section
      aria-label={`Preview of ${document?.filename || "document"}`}
      className="relative flex h-full flex-1 flex-col overflow-hidden border-r border-[#1f1b16]/[0.08] bg-[#ebe6dc]"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#1f1b16]/[0.08] bg-[#fdfbf7] px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <FileText
            className="h-4 w-4 shrink-0 text-[#5e554a]"
            strokeWidth={1.5}
          />
          <div className="flex min-w-0 items-baseline gap-2.5">
            <p className="truncate text-sm font-medium text-[#1f1b16]">
              {document?.filename}
            </p>
            <span className="shrink-0 font-mono text-xs tabular-nums text-[#7b7266]">
              {totalPages} {totalPages === 1 ? "page" : "pages"}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <a
            href={blobUrl || undefined}
            download={document?.filename}
            aria-label="Download document"
            aria-disabled={fileActionsDisabled}
            tabIndex={fileActionsDisabled ? -1 : undefined}
            className={`flex h-8 w-8 items-center justify-center rounded-lg ui-transition transition-colors duration-150 ${
              fileActionsDisabled
                ? "pointer-events-none text-[#7b7266]/40"
                : "text-[#5e554a] hover:bg-[#efe9df] hover:text-[#1f1b16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
            }`}
          >
            <Download className="h-4 w-4" strokeWidth={1.5} />
          </a>
          <a
            href={blobUrl || undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open document in a new tab"
            aria-disabled={fileActionsDisabled}
            tabIndex={fileActionsDisabled ? -1 : undefined}
            className={`flex h-8 w-8 items-center justify-center rounded-lg ui-transition transition-colors duration-150 ${
              fileActionsDisabled
                ? "pointer-events-none text-[#7b7266]/40"
                : "text-[#5e554a] hover:bg-[#efe9df] hover:text-[#1f1b16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
            }`}
          >
            <ExternalLink className="h-4 w-4" strokeWidth={1.5} />
          </a>
        </div>
      </header>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-[#ebe6dc] sm:p-3">
        {loading && (
          <div
            role="status"
            className="flex flex-col items-center gap-3 text-sm text-[#5e554a]"
          >
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-[#1f1b16]/15 border-t-[#1e40af]" />
            Loading document preview
          </div>
        )}

        {error && !loading && (
          <div className="mx-5 max-w-sm rounded-2xl border border-[#1f1b16]/[0.08] bg-[#fdfbf7] p-6 text-center shadow-[0_8px_24px_rgba(31,27,22,0.06)]">
            <AlertCircle
              className="mx-auto mb-3 h-6 w-6 text-[#b45309]"
              strokeWidth={1.5}
            />
            <h2 className="text-sm font-medium text-[#1f1b16]">
              Preview unavailable
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#5e554a]">{error}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                setBlobUrl(null);
                setLoadAttempt((attempt) => attempt + 1);
              }}
              className="mt-4 inline-flex h-9 items-center rounded-lg bg-[#1f1b16] px-4 text-sm font-medium text-[#fdfbf7] ui-transition transition-colors duration-150 hover:bg-[#312b23] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !error && blobUrl && (
          <iframe
            key={`${blobUrl}#page=${page}`}
            src={`${blobUrl}#page=${page}&zoom=${zoom}&navpanes=0`}
            title={`Document preview: ${document?.filename || ""}`}
            className="h-full w-full border-0 bg-white sm:rounded-lg sm:border sm:border-[#1f1b16]/[0.08] sm:shadow-[0_1px_3px_rgba(31,27,22,0.06)]"
          />
        )}
      </div>

      <div
        role="toolbar"
        aria-label="Document page and zoom controls"
        className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-[#1f1b16]/[0.12] bg-[#fdfbf7]/95 px-2 py-1.5 text-xs text-[#5e554a] shadow-[0_8px_24px_rgba(31,27,22,0.08)] backdrop-blur-md"
      >
        <button
          type="button"
          onClick={() => changePage(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.5} />
        </button>
        <span className="px-2 font-mono tabular-nums">
          <span className="font-medium text-[#1f1b16]">{page}</span>
          <span className="px-1 text-[#7b7266]">/</span>
          {totalPages}
        </span>
        <button
          type="button"
          onClick={() => changePage(page + 1)}
          disabled={page >= totalPages}
          aria-label="Next page"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
        </button>
        <span
          aria-hidden="true"
          className="mx-1 h-4 border-l border-[#1f1b16]/[0.12]"
        />
        <button
          type="button"
          onClick={() => setZoom((current) => Math.max(current - 15, 60))}
          disabled={zoom <= 60}
          aria-label="Zoom out"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ZoomOut className="h-4 w-4" strokeWidth={1.5} />
        </button>
        <span className="min-w-10 text-center font-mono text-xs tabular-nums text-[#1f1b16]">
          {zoom}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((current) => Math.min(current + 15, 200))}
          disabled={zoom >= 200}
          aria-label="Zoom in"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ZoomIn className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
    </section>
  );
}
