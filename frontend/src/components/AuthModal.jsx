import { useEffect, useRef, useState } from "react";
import { AlertCircle, Eye, EyeOff, Key, Mail, X } from "lucide-react";
import { api } from "../services/api";
import BrandMark from "./BrandMark";

export default function AuthModal({
  isOpen,
  onClose,
  initialMode = "signup",
  onAuthSuccess,
}) {
  const [isSignUp, setIsSignUp] = useState(initialMode === "signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const dialogRef = useRef(null);
  const emailInputRef = useRef(null);
  const previouslyFocusedRef = useRef(null);
  const closeRef = useRef(onClose);
  const loadingRef = useRef(loading);

  useEffect(() => {
    closeRef.current = onClose;
    loadingRef.current = loading;
  }, [onClose, loading]);

  useEffect(() => {
    if (!isOpen) return undefined;

    previouslyFocusedRef.current = document.activeElement;
    const focusTimer = window.setTimeout(
      () => emailInputRef.current?.focus(),
      0
    );
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !loadingRef.current) {
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = dialogRef.current?.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable?.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocusedRef.current instanceof HTMLElement) {
        previouslyFocusedRef.current.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      let userProfile = null;
      if (isSignUp) {
        if (password.length < 8) {
          throw new Error("Password must be at least 8 characters long.");
        }
        userProfile = await api.signup({
          email: email.trim(),
          password,
          first_name: firstName.trim() || undefined,
          last_name: lastName.trim() || undefined,
        });
      } else {
        userProfile = await api.login(email.trim(), password);
      }
      await onAuthSuccess(userProfile);
      onClose();
    } catch (authError) {
      setError(
        authError.message || "Unable to authenticate. Verify your credentials."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#1f1b16]/35 p-4 backdrop-blur-xs"
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        className="relative my-auto w-full max-w-md rounded-2xl border border-[#1f1b16]/[0.1] bg-[#fdfbf7] p-6 text-[#1f1b16] shadow-[0_16px_48px_rgba(31,27,22,0.12)] sm:p-8"
      >
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          aria-label="Close dialog"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-lg text-[#7b7266] ui-transition transition-colors duration-150 hover:bg-[#efe9df] hover:text-[#1f1b16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40 disabled:opacity-40"
        >
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>

        <div className="mb-6">
          <div className="mb-4 flex items-center gap-2">
            <BrandMark className="h-5 w-5" />
            <span className="text-sm font-medium text-[#5e554a]">TalkDoc</span>
          </div>
          <h2 id="auth-title" className="text-xl font-medium tracking-tight text-[#1f1b16]">
            {isSignUp ? "Create your workspace" : "Sign in to TalkDoc"}
          </h2>
          <p className="mt-1.5 text-sm leading-6 text-[#5e554a]">
            {isSignUp
              ? "Keep uploaded documents and conversation history tied to your account."
              : "Access your saved documents and source-linked conversations."}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-lg border border-[#b91c1c]/20 bg-[#b91c1c]/[0.06] px-3 py-2.5 text-sm text-[#7f1d1d]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {isSignUp && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="first-name"
                  className="mb-1.5 block text-xs font-medium text-[#5e554a]"
                >
                  First name
                </label>
                <input
                  id="first-name"
                  type="text"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  disabled={loading}
                  className="h-10 w-full rounded-lg border border-[#1f1b16]/[0.14] bg-white px-3 text-sm text-[#1f1b16] outline-none ui-transition transition-colors duration-150 placeholder:text-[#7b7266] focus:border-[#1e40af] focus:ring-2 focus:ring-[#1e40af]/15 disabled:bg-[#f1ece2]"
                />
              </div>
              <div>
                <label
                  htmlFor="last-name"
                  className="mb-1.5 block text-xs font-medium text-[#5e554a]"
                >
                  Last name
                </label>
                <input
                  id="last-name"
                  type="text"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  disabled={loading}
                  className="h-10 w-full rounded-lg border border-[#1f1b16]/[0.14] bg-white px-3 text-sm text-[#1f1b16] outline-none ui-transition transition-colors duration-150 placeholder:text-[#7b7266] focus:border-[#1e40af] focus:ring-2 focus:ring-[#1e40af]/15 disabled:bg-[#f1ece2]"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="mb-1.5 block text-xs font-medium text-[#5e554a]"
            >
              Email address
            </label>
            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7b7266]"
                strokeWidth={1.5}
              />
              <input
                ref={emailInputRef}
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={loading}
                className="h-10 w-full rounded-lg border border-[#1f1b16]/[0.14] bg-white py-2 pl-9 pr-3 text-sm text-[#1f1b16] outline-none ui-transition transition-colors duration-150 placeholder:text-[#7b7266] focus:border-[#1e40af] focus:ring-2 focus:ring-[#1e40af]/15 disabled:bg-[#f1ece2]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="mb-1.5 block text-xs font-medium text-[#5e554a]"
            >
              Password
            </label>
            <div className="relative">
              <Key
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7b7266]"
                strokeWidth={1.5}
              />
              <input
                id="auth-password"
                type={showPassword ? "text" : "password"}
                autoComplete={isSignUp ? "new-password" : "current-password"}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={isSignUp ? "Minimum 8 characters" : ""}
                disabled={loading}
                className="h-10 w-full rounded-lg border border-[#1f1b16]/[0.14] bg-white py-2 pl-9 pr-10 text-sm text-[#1f1b16] outline-none ui-transition transition-colors duration-150 placeholder:text-[#7b7266] focus:border-[#1e40af] focus:ring-2 focus:ring-[#1e40af]/15 disabled:bg-[#f1ece2]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#7b7266] ui-transition transition-colors duration-150 hover:text-[#1f1b16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={1.5} />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#1f1b16] px-4 text-sm font-medium text-[#fdfbf7] ui-transition transition-colors duration-150 hover:bg-[#312b23] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40 disabled:cursor-wait disabled:opacity-60"
          >
            {loading && (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#fdfbf7]/30 border-t-[#fdfbf7]" />
            )}
            {loading
              ? isSignUp
                ? "Creating workspace"
                : "Signing in"
              : isSignUp
              ? "Create account"
              : "Sign in"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[#5e554a]">
          {isSignUp ? "Already have an account?" : "Need an account?"}{" "}
          <button
            type="button"
            onClick={() => {
              setIsSignUp((current) => !current);
              setError("");
            }}
            className="font-medium text-[#1e40af] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e40af]/40"
          >
            {isSignUp ? "Sign in" : "Create account"}
          </button>
        </p>
      </section>
    </div>
  );
}
