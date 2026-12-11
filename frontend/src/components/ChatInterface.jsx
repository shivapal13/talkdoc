import { useState, useRef, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowRight,
  Columns2,
  FileText,
  Menu,
  Plus,
  RotateCcw,
  Send,
  Square,
  X,
} from "lucide-react";
import PdfViewer from "./PdfViewer";
import { api } from "../services/api";

function isSafeHref(href) {
  if (!href) return false;
  try {
    const parsed = new URL(href, window.location.origin);
    return (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

export default function ChatInterface({
  document,
  onNewChat,
  onToggleSidebar,
  isSidebarOpen,
}) {
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(null);
  const [loadedDocId, setLoadedDocId] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeCitation, setActiveCitation] = useState(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [viewMode, setViewMode] = useState("split");
  const [mobileTab, setMobileTab] = useState("chat");

  const historyLoading = Boolean(document?.id) && loadedDocId !== document.id;
  const totalPages = document?.metadata_?.page_count;
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const abortControllerRef = useRef(null);
  const scrollBehaviorRef = useRef("auto");

  useEffect(() => {
    if (!historyLoading) {
      messagesEndRef.current?.scrollIntoView({ behavior: scrollBehaviorRef.current });
    }
  }, [messages, loading, historyLoading]);

  useEffect(() => {
    if (!document?.id) return undefined;

    const targetDocId = document.id;
    const controller = new AbortController();
    let active = true;

    api
      .getChatHistory(targetDocId, { signal: controller.signal })
      .then((data) => {
        if (!active) return;
        scrollBehaviorRef.current = "auto";
        setSessionId(data?.session_id || null);
        setMessages(
          (data?.messages || []).map((msg) => ({
            id: msg.id,
            role: msg.role,
            content: msg.content,
            citations: msg.citations || [],
            isGrounded: msg.is_grounded !== false,
            isStreaming: false,
          }))
        );
      })
      .catch((err) => {
        if (err.name !== "AbortError" && active) {
          setMessages([]);
        }
      })
      .finally(() => {
        if (active) setLoadedDocId(targetDocId);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [document?.id]);

  useEffect(() => {
    inputRef.current?.focus();

    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && activeCitation) {
        setActiveCitation(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeCitation]);

  const getSuggestedQuestions = () => {
    const name = (document?.filename || "").toLowerCase();
    if (name.includes("resume") || name.includes("cv")) {
      return [
        "Summarize this resume",
        "Which backend technologies and frameworks are listed",
        "Outline the main projects and measurable outcomes",
        "Highlight the strongest relevant experience",
      ];
    }
    if (name.includes("manual") || name.includes("policy") || name.includes("hr")) {
      return [
        "Summarize the core policies and sections",
        "What rules cover leave, working hours, and attendance",
        "List compliance procedures employees must follow",
        "What key onboarding details are covered first",
      ];
    }
    return [
      "Summarize the main points of this document",
      "What key requirements or findings are stated",
      "List the core procedures step by step",
      "Explain the primary conclusions in plain language",
    ];
  };

  const handleSend = async (questionText) => {
    const query = (questionText || input).trim();
    if (!query || loading || clearing || historyLoading || !document?.id) return;

    scrollBehaviorRef.current = "smooth";
    setInput("");
    if (inputRef.current) {
      inputRef.current.style.height = "auto";
    }

    const userMsg = { id: Date.now(), role: "user", content: query };
    const assistantMsgId = Date.now() + 1;
    const initialAssistantMsg = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      citations: [],
      isGrounded: true,
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMsg, initialAssistantMsg]);
    setLoading(true);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    try {
      await api.queryDocumentStream(document.id, query, {
        sessionId,
        signal: abortController.signal,
        onMetadata: (metadata) => {
          if (abortController.signal.aborted) return;
          if (metadata.session_id) setSessionId(metadata.session_id);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    citations: metadata.citations || [],
                    isGrounded: metadata.is_grounded !== false,
                  }
                : m
            )
          );
        },
        onToken: (token) => {
          if (abortController.signal.aborted) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, content: m.content + token }
                : m
            )
          );
        },
        onDone: (doneEvent) => {
          if (abortController.signal.aborted) return;
          if (doneEvent.session_id) setSessionId(doneEvent.session_id);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    isStreaming: false,
                    citations: Array.isArray(doneEvent.citations)
                      ? doneEvent.citations
                      : m.citations,
                    content: doneEvent.answer || m.content,
                  }
                : m
            )
          );
        },
        onError: (err) => {
          if (abortController.signal.aborted) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    isStreaming: false,
                    content:
                      m.content ||
                      err.message ||
                      "Could not retrieve an answer. Try asking again.",
                  }
                : m
            )
          );
        },
      });
    } catch (err) {
      if (err.name === "AbortError" || abortController.signal.aborted) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                isStreaming: false,
                content:
                  m.content ||
                  err.message ||
                  "Could not retrieve an answer. Try asking again.",
              }
            : m
        )
      );
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
        setLoading(false);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, isStreaming: false } : m
          )
        );
      }
    }
  };

  const handleResetChat = async () => {
    if (loading || clearing || !document?.id) return;
    setClearing(true);
    try {
      const data = await api.resetChatHistory(document.id);
      setSessionId(data?.session_id || null);
      setMessages([]);
      setActiveCitation(null);
      inputRef.current?.focus();
    } catch {
      return;
    } finally {
      setClearing(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleTextareaInput = (e) => {
    setInput(e.target.value);
    e.target.style.height = "auto";
    e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
  };

  const handleCitationClick = (citation) => {
    setActiveCitation(citation);
    setViewMode("split");
    if (citation.page_number) {
      setPdfPage(citation.page_number);
      if (window.innerWidth < 768) {
        setMobileTab("pdf");
      }
    }
  };

  const renderMessageContent = (content, citations = []) => {
    if (!content) return null;

    let formattedContent = content.replace(/\|\s*\|\s*(?=[-:|A-Za-z0-9])/g, "|\n|");

    const codeBlockRegex = /(```[\s\S]*?```|`[^`\n]+`)/g;
    formattedContent = formattedContent
      .split(codeBlockRegex)
      .map((segment) => {
        if (!segment) return "";
        if (segment.startsWith("`")) {
          return segment;
        }
        return segment.replace(
          /\[(\d+)\](?:\s*p(?:age)?\.?\s*\d+)?(?!\()/gi,
          " [cite:$1](#citation-$1) "
        );
      })
      .join("");

    return (
      <div className="text-sm leading-[1.65] text-[#1f1b16]">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            p: ({ children }) => (
              <p className="mb-3 last:mb-0 text-sm leading-[1.65] text-[#1f1b16]">
                {children}
              </p>
            ),
            ul: ({ children }) => (
              <ul className="mb-3 list-disc list-outside space-y-1.5 pl-5 text-[#1f1b16] marker:text-[#7b7266]">
                {children}
              </ul>
            ),
            ol: ({ children }) => (
              <ol className="mb-3 list-decimal list-outside space-y-1.5 pl-5 text-[#1f1b16] marker:font-medium marker:text-[#7b7266]">
                {children}
              </ol>
            ),
            li: ({ children }) => <li className="pl-1 leading-[1.65]">{children}</li>,
            strong: ({ children }) => (
              <strong className="font-semibold text-[#1f1b16]">{children}</strong>
            ),
            em: ({ children }) => (
              <span className="font-medium text-[#1f1b16]">{children}</span>
            ),
            h1: ({ children }) => (
              <h1 className="mt-5 mb-2 border-b border-[#1f1b16]/[0.08] pb-1.5 text-base font-semibold text-[#1f1b16] first:mt-0">
                {children}
              </h1>
            ),
            h2: ({ children }) => (
              <h2 className="mt-4 mb-2 text-[15px] font-medium text-[#1f1b16] first:mt-0">
                {children}
              </h2>
            ),
            h3: ({ children }) => (
              <h3 className="mt-3 mb-1.5 text-sm font-medium text-[#1f1b16] first:mt-0">
                {children}
              </h3>
            ),
            blockquote: ({ children }) => (
              <blockquote className="my-3 border-l-2 border-[#1f1b16]/25 pl-3.5 py-0.5 text-[#5e554a]">
                {children}
              </blockquote>
            ),
            table: ({ children }) => (
              <div className="my-3 overflow-x-auto rounded-xl border border-[#1f1b16]/[0.1] bg-[#fdfbf7]">
                <table className="w-full min-w-[480px] border-collapse text-left text-xs sm:text-sm">
                  {children}
                </table>
              </div>
            ),
            thead: ({ children }) => (
              <thead className="border-b border-[#1f1b16]/[0.08] bg-[#f1ece2] text-xs font-medium text-[#1f1b16]">
                {children}
              </thead>
            ),
            tbody: ({ children }) => (
              <tbody className="divide-y divide-[#1f1b16]/[0.06] text-[#1f1b16]">
                {children}
              </tbody>
            ),
            tr: ({ children }) => (
              <tr className="ui-transition transition-colors duration-150 hover:bg-[#f7f4ee]">
                {children}
              </tr>
            ),
            th: ({ children }) => (
              <th className="px-3.5 py-2.5 font-medium text-[#1f1b16]">{children}</th>
            ),
            td: ({ children }) => (
              <td className="px-3.5 py-2.5 align-top leading-6 text-[#5e554a]">
                {children}
              </td>
            ),
            code: ({ className, children }) => {
              const isInline = !className && !String(children).includes("\n");
              return isInline ? (
                <code className="rounded-md border border-[#1f1b16]/[0.08] bg-[#efe9df] px-1.5 py-0.5 font-mono text-xs text-[#1f1b16]">
                  {children}
                </code>
              ) : (
                <pre className="my-3 overflow-x-auto rounded-xl border border-[#1f1b16]/[0.08] bg-[#f1ece2] p-3.5 font-mono text-xs leading-6 text-[#1f1b16]">
                  <code>{children}</code>
                </pre>
              );
            },
            hr: () => <hr className="my-4 border-[#1f1b16]/[0.08]" />,
            a: ({ href, children }) => {
              if (href && href.startsWith("#citation-")) {
                const num = parseInt(href.replace("#citation-", ""), 10);
                const citation = citations.find((c) => c.source_num === num);
                const pageNum = citation ? citation.page_number : null;

                return (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      if (citation) handleCitationClick(citation);
                    }}
                    className={`mx-0.5 inline-flex items-baseline gap-1 rounded-md border px-1.5 py-0.5 align-baseline font-mono text-xs font-medium tabular-nums select-none ui-transition transition-colors duration-150 ${
                      citation
                        ? "border-[#1e40af]/20 bg-[#e8edf8] text-[#1e40af] hover:border-[#1e40af]/40 hover:bg-[#dce5f7]"
                        : "border-[#1f1b16]/[0.08] bg-[#efe9df] text-[#5e554a]"
                    }`}
                    title={
                      citation
                        ? `Source [${num}] · Page ${pageNum}: "${citation.snippet?.slice(0, 80)}..."`
                        : `Reference [${num}]`
                    }
                  >
                    <span>[{num}]</span>
                    {pageNum && <span>p.{pageNum}</span>}
                  </button>
                );
              }
              if (!isSafeHref(href)) {
                return <span className="text-[#5e554a]">{children}</span>;
              }
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#1e40af] underline decoration-[#1e40af]/40 underline-offset-2 ui-transition transition-colors duration-150 hover:text-[#1e3a8a] hover:decoration-[#1e3a8a]"
                >
                  {children}
                </a>
              );
            },
          }}
        >
          {formattedContent}
        </ReactMarkdown>
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#f7f4ee] text-[#1f1b16]">
      <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#1f1b16]/[0.08] bg-[#f7f4ee] px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Toggle sidebar"
            aria-controls="document-library"
            aria-expanded={isSidebarOpen}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-[#5e554a] ui-transition transition-colors duration-150 hover:border-[#1f1b16]/[0.08] hover:bg-[#efe9df] hover:text-[#1f1b16]"
          >
            <Menu className="h-4 w-4" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={onNewChat}
            className="hidden h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#1f1b16]/[0.1] bg-[#fdfbf7] px-2.5 text-xs font-medium text-[#1f1b16] ui-transition transition-colors duration-150 hover:bg-[#efe9df] sm:inline-flex"
          >
            <Plus className="h-3.5 w-3.5 text-[#5e554a]" strokeWidth={1.5} />
            <span>New</span>
          </button>

          <div className="flex min-w-0 items-center gap-2 pl-1">
            <FileText
              className="hidden h-4 w-4 shrink-0 text-[#7b7266] sm:block"
              strokeWidth={1.5}
            />
            <span className="max-w-36 truncate text-sm font-medium text-[#1f1b16] sm:max-w-xs lg:max-w-sm">
              {document?.filename || "Document workspace"}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleResetChat}
              disabled={loading || clearing}
              title="Clear chat history"
              aria-label="Clear chat history"
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#1f1b16]/[0.1] bg-[#fdfbf7] px-2.5 text-xs font-medium text-[#5e554a] ui-transition transition-colors duration-150 hover:border-[#b91c1c]/30 hover:bg-[#b91c1c]/[0.06] hover:text-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw
                className={`h-3.5 w-3.5 ${clearing ? "animate-spin" : ""}`}
                strokeWidth={1.5}
              />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}

          <div className="flex items-center rounded-lg border border-[#1f1b16]/[0.08] bg-[#ece7dc] p-1 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileTab("pdf")}
              aria-pressed={mobileTab === "pdf"}
              className={`h-7 rounded-md px-2.5 text-xs font-medium ui-transition transition-colors duration-150 ${
                mobileTab === "pdf"
                  ? "bg-[#fdfbf7] text-[#1f1b16] shadow-[0_1px_2px_rgba(31,27,22,0.06)]"
                  : "text-[#5e554a] hover:text-[#1f1b16]"
              }`}
            >
              Document
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("chat")}
              aria-pressed={mobileTab === "chat"}
              className={`h-7 rounded-md px-2.5 text-xs font-medium ui-transition transition-colors duration-150 ${
                mobileTab === "chat"
                  ? "bg-[#fdfbf7] text-[#1f1b16] shadow-[0_1px_2px_rgba(31,27,22,0.06)]"
                  : "text-[#5e554a] hover:text-[#1f1b16]"
              }`}
            >
              Chat
            </button>
          </div>

          <div className="hidden items-center gap-0.5 rounded-lg border border-[#1f1b16]/[0.08] bg-[#ece7dc] p-1 text-xs lg:flex">
            <button
              type="button"
              onClick={() => setViewMode("split")}
              aria-pressed={viewMode === "split"}
              title="Split view"
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-medium ui-transition transition-colors duration-150 ${
                viewMode === "split"
                  ? "bg-[#fdfbf7] text-[#1f1b16] shadow-[0_1px_2px_rgba(31,27,22,0.06)]"
                  : "text-[#5e554a] hover:text-[#1f1b16]"
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Split</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("pdf")}
              aria-pressed={viewMode === "pdf"}
              title="Document only"
              className={`h-7 rounded-md px-2.5 font-medium ui-transition transition-colors duration-150 ${
                viewMode === "pdf"
                  ? "bg-[#fdfbf7] text-[#1f1b16] shadow-[0_1px_2px_rgba(31,27,22,0.06)]"
                  : "text-[#5e554a] hover:text-[#1f1b16]"
              }`}
            >
              Document
            </button>
            <button
              type="button"
              onClick={() => setViewMode("chat")}
              aria-pressed={viewMode === "chat"}
              title="Chat only"
              className={`h-7 rounded-md px-2.5 font-medium ui-transition transition-colors duration-150 ${
                viewMode === "chat"
                  ? "bg-[#fdfbf7] text-[#1f1b16] shadow-[0_1px_2px_rgba(31,27,22,0.06)]"
                  : "text-[#5e554a] hover:text-[#1f1b16]"
              }`}
            >
              Chat
            </button>
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={`h-full ${mobileTab === "pdf" ? "flex flex-1" : "hidden"} ${
            viewMode === "pdf"
              ? "lg:flex lg:w-full lg:flex-1"
              : viewMode === "chat"
              ? "lg:hidden"
              : "lg:flex lg:w-1/2 lg:flex-1"
          }`}
        >
          <PdfViewer
            document={document}
            targetPage={pdfPage}
            onPageChange={(p) => setPdfPage(p)}
          />
        </div>

        <div
          className={`h-full flex-col bg-[#f7f4ee] ${
            mobileTab === "chat" ? "flex flex-1" : "hidden"
          } ${
            viewMode === "chat"
              ? "lg:flex lg:w-full lg:flex-1"
              : viewMode === "pdf"
              ? "lg:hidden"
              : "lg:flex lg:w-1/2 lg:flex-1"
          }`}
        >
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div className="flex-1 overflow-y-auto">
              {historyLoading ? (
                <div className="flex h-full items-center justify-center px-6 text-sm text-[#5e554a]">
                  <div className="flex items-center gap-3">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#1f1b16]/15 border-t-[#1e40af]" />
                    <span>Loading conversation</span>
                  </div>
                </div>
              ) : messages.length === 0 ? (
                <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-center px-6 py-10 sm:px-8">
                  <div className="mb-8 border-l-2 border-[#1e40af] pl-4">
                    {totalPages ? (
                      <p className="font-mono text-xs tabular-nums text-[#7b7266]">
                        {totalPages} {totalPages === 1 ? "page" : "pages"} indexed
                      </p>
                    ) : null}
                    <h2 className="mt-1 text-xl font-medium tracking-tight text-[#1f1b16] sm:text-2xl">
                      Ask about {document?.filename}
                    </h2>
                    <p className="mt-2 max-w-lg text-sm leading-6 text-[#5e554a]">
                      Every factual claim links directly to its passage and page in the viewer
                    </p>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {getSuggestedQuestions().map((question) => (
                      <button
                        key={question}
                        type="button"
                        onClick={() => handleSend(question)}
                        disabled={loading}
                        className="group flex min-h-16 items-center justify-between gap-3 rounded-xl border border-[#1f1b16]/[0.08] bg-[#fdfbf7] px-4 py-3 text-left text-sm leading-5 text-[#1f1b16] ui-transition transition-colors duration-150 hover:border-[#1e40af]/35 hover:bg-[#f4f1ea] disabled:opacity-50"
                      >
                        <span>{question}</span>
                        <ArrowRight
                          className="h-4 w-4 shrink-0 text-[#7b7266] ui-transition transition-colors duration-150 group-hover:text-[#1e40af]"
                          strokeWidth={1.5}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mx-auto w-full max-w-3xl px-5 pb-8 pt-6 sm:px-8">
                  <div className="space-y-6">
                    {messages.map((msg) =>
                      msg.role === "user" ? (
                        <div key={msg.id} className="flex justify-end">
                          <div className="max-w-[90%] rounded-2xl rounded-br-sm border border-[#1f1b16]/[0.06] bg-[#ece6da] px-4 py-3 text-sm leading-6 text-[#1f1b16] sm:max-w-[82%] sm:px-5">
                            <p className="whitespace-pre-wrap">{msg.content}</p>
                          </div>
                        </div>
                      ) : (
                        <article
                          key={msg.id}
                          className="border-l-2 border-[#1e40af] pl-4"
                        >
                          <div className="min-w-0 text-sm leading-[1.65] text-[#1f1b16]">
                            {msg.content ? (
                              <div>
                                {renderMessageContent(msg.content, msg.citations)}
                                {msg.isStreaming && (
                                  <span
                                    aria-hidden="true"
                                    className="ml-1 inline-block h-3.5 w-0.5 bg-[#1e40af] align-middle"
                                  />
                                )}
                              </div>
                            ) : (
                              <div
                                role="status"
                                aria-live="polite"
                                className="flex items-center gap-2.5 text-sm text-[#5e554a]"
                              >
                                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#1f1b16]/15 border-t-[#1e40af]" />
                                <span>Searching document</span>
                              </div>
                            )}

                            {!msg.isStreaming &&
                              msg.citations?.length > 0 && (
                                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#1f1b16]/[0.08] pt-3">
                                  <span className="mr-1 text-xs text-[#7b7266]">
                                    Sources
                                  </span>
                                  {msg.citations.map((citation) => (
                                    <button
                                      key={citation.source_num}
                                      type="button"
                                      onClick={() =>
                                        handleCitationClick(citation)
                                      }
                                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#1f1b16]/[0.1] bg-[#fdfbf7] px-2.5 font-mono text-xs tabular-nums text-[#5e554a] ui-transition transition-colors duration-150 hover:border-[#1e40af]/35 hover:text-[#1e40af]"
                                      title={`Jump to page ${citation.page_number}`}
                                    >
                                      <FileText
                                        className="h-3.5 w-3.5"
                                        strokeWidth={1.5}
                                      />
                                      <span>
                                        [{citation.source_num}] p.
                                        {citation.page_number}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                          </div>
                        </article>
                      )
                    )}
                    <div ref={messagesEndRef} />
                  </div>
                </div>
              )}
            </div>

            {activeCitation && (
              <div className="relative mx-auto mb-2 w-[calc(100%-2rem)] max-w-3xl rounded-xl border border-[#1f1b16]/[0.1] border-l-2 border-l-[#1e40af] bg-[#fdfbf7] p-3.5 pr-10 shadow-[0_4px_16px_rgba(31,27,22,0.06)]">
                <button
                  type="button"
                  onClick={() => setActiveCitation(null)}
                  aria-label="Close reference"
                  className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-md text-[#7b7266] ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16]"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
                <div className="mb-1 flex items-center gap-2 font-mono text-xs font-medium tabular-nums text-[#1e40af]">
                  <span>Reference [{activeCitation.source_num}]</span>
                  <span className="text-[#7b7266]">·</span>
                  <span>Page {activeCitation.page_number}</span>
                </div>
                <p className="line-clamp-3 text-xs leading-5 text-[#5e554a]">
                  "{activeCitation.snippet}"
                </p>
              </div>
            )}

            <footer className="shrink-0 border-t border-[#1f1b16]/[0.06] bg-[#f7f4ee] px-4 py-3 sm:px-6 sm:py-4">
              <div className="mx-auto w-full max-w-3xl">
                <div className="relative flex items-end gap-2 rounded-2xl border border-[#1f1b16]/[0.12] bg-[#fdfbf7] p-2 pl-4 shadow-[0_2px_8px_rgba(31,27,22,0.04)] ui-transition transition-colors duration-150 focus-within:border-[#1e40af]/45 focus-within:ring-2 focus-within:ring-[#1e40af]/10">
                  <textarea
                    ref={inputRef}
                    aria-label={`Ask a question about ${
                      document?.filename || "this document"
                    }`}
                    rows={1}
                    value={input}
                    onChange={handleTextareaInput}
                    onKeyDown={handleKeyDown}
                    placeholder="Ask about this document"
                    className="max-h-36 min-h-9 w-full resize-none bg-transparent py-1.5 text-sm leading-6 text-[#1f1b16] placeholder:text-[#7b7266] focus:outline-none"
                  />

                  {loading ? (
                    <button
                      type="button"
                      onClick={() => {
                        const controller = abortControllerRef.current;
                        abortControllerRef.current = null;
                        controller?.abort();
                        setLoading(false);
                        setMessages((prev) =>
                          prev.map((message) =>
                            message.isStreaming
                              ? { ...message, isStreaming: false }
                              : message
                          )
                        );
                      }}
                      aria-label="Stop generation"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1f1b16] text-[#fdfbf7] ui-transition transition-colors duration-150 hover:bg-[#312b23]"
                      title="Stop generating"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSend()}
                      disabled={!input.trim()}
                      aria-label="Send message"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1f1b16] text-[#fdfbf7] ui-transition transition-colors duration-150 hover:bg-[#312b23] disabled:cursor-not-allowed disabled:bg-[#ece6da] disabled:text-[#7b7266]"
                    >
                      <Send className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  )}
                </div>
                <p className="mt-2 text-center text-xs text-[#7b7266]">
                  Check answers against the cited source pages
                </p>
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}
