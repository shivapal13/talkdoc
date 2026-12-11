import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import Sidebar from "./components/Sidebar";
import UploadDropzone from "./components/UploadDropzone";
import ChatInterface from "./components/ChatInterface";
import AuthModal from "./components/AuthModal";
import { api, getAccessToken } from "./services/api";
import { uploadAndWaitForDocument } from "./services/documentJobs";

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [activeDoc, setActiveDoc] = useState(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState("signup");
  const [pendingFile, setPendingFile] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);
  const [uploadStatus, setUploadStatus] = useState(null);
  const documentRequestRef = useRef(0);

  const loadDocuments = useCallback(async () => {
    try {
      const docs = await api.getDocuments();
      setDocuments(docs || []);
      return docs || [];
    } catch (error) {
      setErrorMessage(`Unable to load documents: ${error.message}`);
      throw error;
    }
  }, []);

  const verifyAuth = useCallback(async () => {
    const token = getAccessToken();
    if (!token) {
      setIsAuthenticated(false);
      setUser(null);
      setDocuments([]);
      return false;
    }

    try {
      const [profile, docs] = await Promise.all([
        api.getMe(),
        api.getDocuments().catch(() => []),
      ]);
      setUser(profile);
      setDocuments(docs || []);
      setIsAuthenticated(true);
      return true;
    } catch (error) {
      setIsAuthenticated(false);
      setUser(null);
      setDocuments([]);
      if (!error.message.includes("Session expired")) {
        setErrorMessage(`Unable to load your workspace: ${error.message}`);
      }
      return false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const handleUnauthorized = () => {
      setIsAuthenticated(false);
      setUser(null);
      setActiveDoc(null);
      setDocuments([]);
      setIsAuthModalOpen(true);
      setAuthModalMode("signin");
    };

    window.addEventListener("auth:unauthorized", handleUnauthorized);
    if (getAccessToken()) {
      Promise.resolve().then(() => {
        if (active) verifyAuth();
      });
    }
    return () => {
      active = false;
      window.removeEventListener("auth:unauthorized", handleUnauthorized);
    };
  }, [verifyAuth]);

  const handleOpenAuth = (mode = "signup", file = null) => {
    setAuthModalMode(mode);
    setPendingFile(file);
    setIsAuthModalOpen(true);
  };

  const enqueuePendingUpload = (file) => {
    uploadAndWaitForDocument(file, { onStatus: setUploadStatus })
      .then((doc) => {
        setUploadStatus(null);
        setActiveDoc(doc);
        loadDocuments().catch(() => undefined);
      })
      .catch((err) => {
        setUploadStatus(null);
        setErrorMessage(`Upload failed: ${err.message}`);
      });
  };

  const handleAuthSuccess = async (userProfile = null) => {
    if (userProfile) {
      setUser(userProfile);
      setIsAuthenticated(true);
      loadDocuments().catch(() => undefined);
    } else {
      const authenticated = await verifyAuth();
      if (!authenticated) {
        throw new Error("Unable to load your account. Try signing in again.");
      }
    }

    if (pendingFile) {
      const fileToUpload = pendingFile;
      setPendingFile(null);
      enqueuePendingUpload(fileToUpload);
    }
  };

  const handleLogout = () => {
    api.logout().catch((error) => {
      setErrorMessage(`Could not revoke the session: ${error.message}`);
    });
    setIsAuthenticated(false);
    setUser(null);
    setActiveDoc(null);
    setDocuments([]);
  };

  const handleSelectDoc = async (docId) => {
    const requestId = ++documentRequestRef.current;
    try {
      const doc = await api.getDocument(docId);
      if (requestId !== documentRequestRef.current) return;
      setActiveDoc(doc);
    } catch (err) {
      if (requestId === documentRequestRef.current) {
        setErrorMessage(`Unable to open document: ${err.message}`);
      }
    }
  };

  const handleNewChat = () => {
    documentRequestRef.current += 1;
    setActiveDoc(null);
  };

  const handleDocumentReady = async (doc) => {
    setActiveDoc(doc);
    await loadDocuments().catch(() => undefined);
  };

  const handleDeleteDoc = async (docId) => {
    try {
      await api.deleteDocument(docId);
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      if (activeDoc?.id === docId) {
        documentRequestRef.current += 1;
        setActiveDoc(null);
      }
    } catch (err) {
      setErrorMessage(`Failed to delete document: ${err.message}`);
    }
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-[#f7f4ee] font-sans text-[#1f1b16] antialiased">
      {uploadStatus && (
        <div
          role="status"
          className="fixed right-4 top-4 z-50 flex max-w-sm items-center gap-3 rounded-xl border border-[#1f1b16]/[0.1] border-l-2 border-l-[#1e40af] bg-[#fdfbf7] px-4 py-3 text-sm text-[#1f1b16] shadow-[0_8px_24px_rgba(31,27,22,0.08)]"
        >
          <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[#1f1b16]/15 border-t-[#1e40af]" />
          <span>{uploadStatus}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className={`fixed right-4 z-50 flex max-w-sm items-center justify-between gap-3 rounded-xl border border-[#b91c1c]/20 border-l-2 border-l-[#b91c1c] bg-[#fdfbf7] px-4 py-3 text-sm text-[#7f1d1d] shadow-[0_8px_24px_rgba(31,27,22,0.08)] ${
            uploadStatus ? "top-20" : "top-4"
          }`}
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss notification"
            className="rounded-md p-1 text-[#7b7266] ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      )}

      <Sidebar
        documents={documents}
        activeDocId={activeDoc?.id}
        onSelectDoc={handleSelectDoc}
        onNewChat={handleNewChat}
        onDeleteDoc={handleDeleteDoc}
        user={user}
        isAuthenticated={isAuthenticated}
        onOpenAuth={handleOpenAuth}
        onLogout={handleLogout}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />

      <main className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {activeDoc ? (
          <ChatInterface
            key={activeDoc.id}
            document={activeDoc}
            onNewChat={handleNewChat}
            onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
            isSidebarOpen={isSidebarOpen}
          />
        ) : (
          <UploadDropzone
            onDocumentReady={handleDocumentReady}
            isAuthenticated={isAuthenticated}
            onOpenAuth={handleOpenAuth}
            onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
            isSidebarOpen={isSidebarOpen}
          />
        )}
      </main>

      <AuthModal
        key={isAuthModalOpen ? authModalMode : "closed"}
        isOpen={isAuthModalOpen}
        onClose={() => {
          setIsAuthModalOpen(false);
          setPendingFile(null);
        }}
        initialMode={authModalMode}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
