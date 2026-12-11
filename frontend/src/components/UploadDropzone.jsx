import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Files,
  Menu,
  MessageSquare,
  Quote,
  Upload,
} from "lucide-react";
import { uploadAndWaitForDocument } from "../services/documentJobs";

const ACCEPTED_EXTENSIONS = ["pdf", "txt", "md"];
const ACCEPTED_EXTENSION_SET = new Set(ACCEPTED_EXTENSIONS);
const MAX_FILE_SIZE_MB = 25;
const MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024;

export default function UploadDropzone({
  onDocumentReady,
  isAuthenticated,
  onOpenAuth,
  onToggleSidebar,
  isSidebarOpen,
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);
  const dragCounterRef = useRef(0);
  const uploadControllerRef = useRef(null);

  useEffect(() => () => uploadControllerRef.current?.abort(), []);

  const startUpload = async (file) => {
    if (!file || uploading) return;

    const extension = file.name.split(".").pop()?.toLowerCase();
    if (!extension || !ACCEPTED_EXTENSION_SET.has(extension)) {
      setError("Choose a PDF, TXT, or Markdown file.");
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      setError(`File exceeds the ${MAX_FILE_SIZE_MB} MB limit.`);
      return;
    }

    setError("");
    if (!isAuthenticated) {
      onOpenAuth("signup", file);
      return;
    }

    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploading(true);
    try {
      const document = await uploadAndWaitForDocument(file, {
        signal: controller.signal,
        onStatus: setStatusMessage,
      });
      setStatusMessage("Document ready");
      await onDocumentReady(document);
    } catch (uploadError) {
      if (uploadError.name !== "AbortError") {
        setError(uploadError.message || "Unable to upload this document.");
      }
    } finally {
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
        setUploading(false);
      }
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    startUpload(event.dataTransfer.files?.[0]);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#f7f4ee] text-[#1f1b16]">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#1f1b16]/[0.08] px-4 sm:px-8">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Open document library"
            aria-controls="document-library"
            aria-expanded={isSidebarOpen}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1f1b16]/[0.1] bg-[#fdfbf7] text-[#5e554a] ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16] lg:hidden"
          >
            <Menu className="h-4 w-4" strokeWidth={1.5} />
          </button>
          <div className="hidden items-center gap-2 text-sm sm:flex">
            <span className="text-[#7b7266]">TalkDoc</span>
            <span className="text-[#7b7266]/60">/</span>
            <span className="font-medium text-[#1f1b16]">Workspace</span>
          </div>
        </div>
        {!isAuthenticated && (
          <button
            type="button"
            onClick={() => onOpenAuth("signup")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1f1b16]/[0.12] bg-[#fdfbf7] px-3.5 text-sm font-medium text-[#1f1b16] ui-transition transition-colors duration-150 hover:bg-[#efe9df] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
          >
            <span>Create account</span>
            <ArrowUpRight className="h-4 w-4 text-[#7b7266]" strokeWidth={1.5} />
          </button>
        )}
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-6 py-10 sm:px-8 sm:py-12">
        <section className="max-w-2xl">
          <h1 className="font-serif text-4xl font-normal leading-[1.08] tracking-[-0.02em] text-[#1f1b16] sm:text-5xl">
            Ask your documents, verify every page
          </h1>
          <p className="mt-4 max-w-xl text-base leading-7 text-[#5e554a]">
            Ask questions across contracts, manuals, and papers. Every cited answer links straight back to the passage on its page.
          </p>
        </section>

        <section className="mt-8">
          <div className="rounded-2xl border border-[#1f1b16]/[0.08] bg-[#fdfbf7] p-2 shadow-[0_1px_2px_rgba(31,27,22,0.05)]">
            {error && (
              <div
                role="alert"
                className="mb-2 flex items-start gap-2.5 rounded-lg border border-[#b91c1c]/20 bg-[#b91c1c]/[0.06] px-3 py-2.5 text-sm text-[#7f1d1d]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                <span>{error}</span>
              </div>
            )}

            <button
              type="button"
              disabled={uploading}
              aria-label="Upload a PDF, text, or Markdown file"
              onClick={() => {
                if (!uploading) fileInputRef.current?.click();
              }}
              onDragEnter={(event) => {
                event.preventDefault();
                dragCounterRef.current += 1;
                setIsDragging(true);
              }}
              onDragLeave={(event) => {
                event.preventDefault();
                dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
                if (dragCounterRef.current === 0) setIsDragging(false);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={handleDrop}
              className={`flex min-h-64 w-full flex-col items-center justify-center rounded-lg border border-dashed px-6 py-10 text-center ui-transition transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40 disabled:cursor-wait ${
                isDragging
                  ? "border-[#1e40af] bg-[#e8edf8]/60"
                  : "border-[#1f1b16]/[0.16] bg-[#faf7f0] hover:border-[#1e40af]/45 hover:bg-[#f4f1ea]"
              }`}
            >
              <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg border border-[#1f1b16]/[0.08] bg-[#fdfbf7] text-[#1f1b16]">
                {uploading ? (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#1f1b16]/15 border-t-[#1e40af]" />
                ) : (
                  <Upload className="h-[18px] w-[18px]" strokeWidth={1.5} />
                )}
              </span>
              <span className="text-base font-medium text-[#1f1b16] sm:text-lg">
                {uploading ? statusMessage : "Drop a PDF, text, or Markdown file"}
              </span>
              <span className="mt-1.5 text-sm text-[#5e554a]">
                {uploading
                  ? "Parsing pages and indexing passages for retrieval"
                  : "Drag a file here or browse from your computer"}
              </span>
              {!uploading && (
                <span className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-[#1f1b16] px-4 text-sm font-medium text-[#fdfbf7]">
                  <Files className="h-4 w-4" strokeWidth={1.5} />
                  Choose file
                </span>
              )}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_EXTENSIONS.map((extension) => `.${extension}`).join(",")}
              aria-label="Choose a PDF, text, or Markdown file"
              className="hidden"
              onChange={(event) => {
                startUpload(event.target.files?.[0]);
                event.target.value = "";
              }}
            />

            <div className="flex items-center justify-between px-3 pt-2.5 pb-1 font-mono text-xs tabular-nums text-[#7b7266]">
              <span>PDF · TXT · Markdown</span>
              <span>Max {MAX_FILE_SIZE_MB} MB</span>
            </div>
          </div>
        </section>

        <section
          aria-label="Workspace capabilities"
          className="mt-6 grid gap-4 border-t border-[#1f1b16]/[0.08] pt-6 sm:grid-cols-3"
        >
          <div className="flex items-start gap-2.5">
            <MessageSquare
              className="mt-0.5 h-4 w-4 shrink-0 text-[#5e554a]"
              strokeWidth={1.5}
            />
            <div>
              <h2 className="text-sm font-medium text-[#1f1b16]">Ask plainly</h2>
              <p className="mt-1 text-xs leading-5 text-[#5e554a]">
                Query clauses, metrics, and procedures without skimming page by page
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <Quote
              className="mt-0.5 h-4 w-4 shrink-0 text-[#1e40af]"
              strokeWidth={1.5}
            />
            <div>
              <h2 className="text-sm font-medium text-[#1f1b16]">Cited answers</h2>
              <p className="mt-1 text-xs leading-5 text-[#5e554a]">
                Statements stay anchored to numbered excerpts from your file
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <BookOpen
              className="mt-0.5 h-4 w-4 shrink-0 text-[#5e554a]"
              strokeWidth={1.5}
            />
            <div>
              <h2 className="text-sm font-medium text-[#1f1b16]">Inspect the source</h2>
              <p className="mt-1 text-xs leading-5 text-[#5e554a]">
                Click any citation tag to open that page alongside the chat
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
