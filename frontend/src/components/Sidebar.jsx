import { useEffect, useRef, useState } from "react";
import {
  Check,
  FileText,
  LogOut,
  MoreHorizontal,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import BrandMark from "./BrandMark";

export default function Sidebar({
  documents = [],
  activeDocId,
  onSelectDoc,
  onNewChat,
  onDeleteDoc,
  user,
  isAuthenticated,
  onOpenAuth,
  onLogout,
  isOpen,
  onClose,
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef(null);
  const deleteTimeoutRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (!userMenuRef.current?.contains(event.target)) setIsUserMenuOpen(false);
    };
    document.addEventListener("pointerdown", handleClickOutside);
    return () => document.removeEventListener("pointerdown", handleClickOutside);
  }, []);

  useEffect(
    () => () => {
      if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
    },
    []
  );

  const handleDeleteClick = (event, docId) => {
    event.stopPropagation();
    if (confirmDeleteId === docId) {
      if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
      setConfirmDeleteId(null);
      onDeleteDoc(docId);
      return;
    }

    if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
    setConfirmDeleteId(docId);
    deleteTimeoutRef.current = setTimeout(() => {
      setConfirmDeleteId((current) => (current === docId ? null : current));
    }, 3000);
  };

  return (
    <>
      {isOpen && (
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 z-30 cursor-pointer bg-[#1f1b16]/30 backdrop-blur-[2px] lg:hidden"
        />
      )}
      <aside
        id="document-library"
        aria-label="Document library"
        className={`fixed inset-y-0 left-0 z-40 flex w-[min(84vw,288px)] flex-col border-r border-[#1f1b16]/[0.08] bg-[#f1ece2] ui-transition transition-transform duration-200 lg:static lg:w-64 lg:translate-x-0 ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#1f1b16]/[0.08] px-4">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-5 w-5 shrink-0" />
            <span className="text-base font-medium tracking-tight text-[#1f1b16]">
              TalkDoc
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document library"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#7b7266] ui-transition transition-colors duration-150 hover:bg-[#e5dfd3] hover:text-[#1f1b16] lg:hidden"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="p-4">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose?.();
            }}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-[#1f1b16] px-4 text-sm font-medium text-[#fdfbf7] ui-transition transition-colors duration-150 hover:bg-[#312b23] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
          >
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            Add document
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <div className="mt-2 mb-2 flex items-center justify-between px-3">
            <h2 className="text-xs font-medium text-[#7b7266]">Your library</h2>
            <span className="font-mono text-xs tabular-nums text-[#7b7266]">
              {documents.length}
            </span>
          </div>

          {documents.length === 0 ? (
            <p className="px-3 py-4 text-sm leading-5 text-[#7b7266]">
              No documents in your library yet
            </p>
          ) : (
            <ul className="space-y-1">
              {documents.map((doc) => {
                const isActive = doc.id === activeDocId;
                const isProcessing =
                  doc.status === "PROCESSING" || doc.status === "PENDING";
                const isConfirming = confirmDeleteId === doc.id;
                return (
                  <li
                    key={doc.id}
                    className={`group flex h-9 items-center gap-1 rounded-lg pr-1 ui-transition transition-colors duration-150 ${
                      isActive
                        ? "border border-[#1f1b16]/[0.08] border-l-2 border-l-[#1e40af] bg-[#fdfbf7] text-[#1f1b16] shadow-[0_1px_2px_rgba(31,27,22,0.04)]"
                        : "border border-transparent text-[#5e554a] hover:bg-[#e7e1d4] hover:text-[#1f1b16]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectDoc(doc.id);
                        onClose?.();
                      }}
                      aria-current={isActive ? "page" : undefined}
                      className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
                    >
                      <span className="flex w-4 shrink-0 items-center justify-center">
                        {isProcessing ? (
                          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#1f1b16]/15 border-t-[#1e40af]" />
                        ) : (
                          <FileText
                            className={`h-4 w-4 ${
                              isActive ? "text-[#1e40af]" : "text-[#7b7266]"
                            }`}
                            strokeWidth={1.5}
                          />
                        )}
                      </span>
                      <span
                        className={`min-w-0 flex-1 truncate ${
                          isActive ? "font-medium" : "font-normal"
                        }`}
                      >
                        {doc.filename}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => handleDeleteClick(event, doc.id)}
                      aria-label={
                        isConfirming
                          ? `Confirm deletion of ${doc.filename}`
                          : `Delete ${doc.filename}`
                      }
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ui-transition transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b91c1c]/40 ${
                        isConfirming
                          ? "bg-[#b91c1c]/10 text-[#b91c1c]"
                          : "text-[#7b7266] opacity-100 hover:bg-[#b91c1c]/10 hover:text-[#b91c1c] lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100"
                      }`}
                      title={
                        isConfirming ? "Click again to delete" : "Delete document"
                      }
                    >
                      {isConfirming ? (
                        <Check className="h-4 w-4" strokeWidth={1.5} />
                      ) : (
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="shrink-0 border-t border-[#1f1b16]/[0.08] p-3">
          {isAuthenticated ? (
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={isUserMenuOpen}
                aria-haspopup="menu"
                onClick={() => setIsUserMenuOpen((open) => !open)}
                className="flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left ui-transition transition-colors duration-150 hover:bg-[#e7e1d4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#1f1b16]/[0.1] bg-[#fdfbf7] text-xs font-medium text-[#1f1b16]">
                  {(user?.email?.charAt(0) || "U").toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-[#1f1b16]">
                  {user?.email || "Account"}
                </span>
                <MoreHorizontal
                  className="h-4 w-4 shrink-0 text-[#7b7266]"
                  strokeWidth={1.5}
                />
              </button>
              {isUserMenuOpen && (
                <div
                  role="menu"
                  className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-[#1f1b16]/[0.1] bg-[#fdfbf7] p-1.5 shadow-[0_8px_24px_rgba(31,27,22,0.08)]"
                >
                  <div className="px-2.5 py-2 text-xs text-[#7b7266]">
                    Signed in as
                    <span className="mt-0.5 block truncate font-medium text-[#1f1b16]">
                      {user?.email}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onLogout();
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-medium text-[#b91c1c] ui-transition transition-colors duration-150 hover:bg-[#b91c1c]/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b91c1c]/40"
                  >
                    <LogOut className="h-4 w-4" strokeWidth={1.5} />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onOpenAuth("signin")}
              className="flex h-9 w-full items-center justify-center rounded-lg border border-[#1f1b16]/[0.12] bg-[#fdfbf7] px-3 text-sm font-medium text-[#1f1b16] ui-transition transition-colors duration-150 hover:bg-[#efe9df]"
            >
              Sign in
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
