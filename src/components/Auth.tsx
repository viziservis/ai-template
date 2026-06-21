import React, { useState, useEffect } from "react";
import { auth } from "../firebase";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPhoneNumber,
  RecaptchaVerifier,
  ConfirmationResult
} from "firebase/auth";
import { Mail, Lock, Phone, ShieldCheck, Eye, EyeOff, UserPlus, LogIn, Loader2, Sparkles, AlertCircle } from "lucide-react";

interface AuthProps {
  onAuthSuccess: () => void;
}

export default function Auth({ onAuthSuccess }: AuthProps) {
  const [isSignUp, setIsSignUp] = useState(false);
  const [isPhoneAuth, setIsPhoneAuth] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Email form states
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Phone form states
  const [phoneNumber, setPhoneNumber] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);

  const [recaptchaVerifier, setRecaptchaVerifier] = useState<RecaptchaVerifier | null>(null);

  useEffect(() => {
    // Create modern invisible recaptcha verifier
    try {
      const verifier = new RecaptchaVerifier(auth, "recaptcha-container", {
        size: "invisible",
        callback: () => {
          // Solved automatically
        },
        "expired-callback": () => {
          setError("reCAPTCHA validation expired. Please try again.");
          setLoading(false);
        }
      });
      setRecaptchaVerifier(verifier);
    } catch (err: any) {
      console.error("Failed to initialize ReCAPTCHA verifier:", err);
    }

    return () => {
      const container = document.getElementById("recaptcha-container");
      if (container) {
        container.innerHTML = "";
      }
    };
  }, []);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setError("Please fill in all email and password fields.");
      return;
    }
    setError(null);
    setLoading(true);

    try {
      if (isSignUp) {
        await createUserWithEmailAndPassword(auth, email, password);
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      onAuthSuccess();
    } catch (err: any) {
      console.error("Email auth error:", err);
      // Map common Firebase errors to human titles
      switch (err.code) {
        case "auth/email-already-in-use":
          setError("That email address is already registered.");
          break;
        case "auth/invalid-email":
          setError("Please provide a valid email format.");
          break;
        case "auth/weak-password":
          setError("Your password should contain at least 6 characters.");
          break;
        case "auth/invalid-credential":
        case "auth/user-not-found":
        case "auth/wrong-password":
          setError("Invalid email or password combination.");
          break;
        default:
          setError(err.message || "An authentication error occurred.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSendSMS = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneNumber) {
      setError("Please enter a valid phone number with country code (e.g. +11234567890).");
      return;
    }
    if (!recaptchaVerifier) {
      setError("Security verification system isn't fully ready. Please reload.");
      return;
    }
    setError(null);
    setLoading(true);

    try {
      const result = await signInWithPhoneNumber(auth, phoneNumber, recaptchaVerifier);
      setConfirmationResult(result);
    } catch (err: any) {
      console.error("SMS Sending error:", err);
      switch (err.code) {
        case "auth/invalid-phone-number":
          setError("Invalid phone format. Ensure you include country code (e.g., +15555551212).");
          break;
        case "auth/too-many-requests":
          setError("SMS threshold exceeded. Please retry in a few minutes.");
          break;
        default:
          setError(err.message || "Could not send SMS verification code.");
      }
      // Re-initialize recaptcha to unlock
      if ((window as any).grecaptcha && recaptchaVerifier) {
        try {
          recaptchaVerifier.clear();
          const verifier = new RecaptchaVerifier(auth, "recaptcha-container", { size: "invisible" });
          setRecaptchaVerifier(verifier);
        } catch (subErr) {
          console.error(subErr);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifySMSCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verificationCode) {
      setError("Please enter the 6-digit confirmation code.");
      return;
    }
    if (!confirmationResult) {
      setError("SMS session has expired. Please request a new code.");
      return;
    }
    setError(null);
    setLoading(true);

    try {
      await confirmationResult.confirm(verificationCode);
      onAuthSuccess();
    } catch (err: any) {
      console.error("Code confirmation error:", err);
      if (err.code === "auth/invalid-verification-code") {
        setError("Invalid security code. Please check the SMS and retry.");
      } else {
        setError(err.message || "Failed to complete phone sign-in.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div id="auth-element" className="w-full max-w-md mx-auto p-6 md:p-8 bg-slate-900 border border-slate-800 rounded-2xl shadow-xl space-y-6 text-slate-100">
      <div className="text-center space-y-2">
        <div className="inline-flex items-center justify-center p-3 bg-cyan-500/10 rounded-full border border-cyan-500/20 text-cyan-400 animate-pulse">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-white">
          {isPhoneAuth ? "Fast Phone Sign-In" : isSignUp ? "Build an Account" : "Access Live Audio Chat"}
        </h2>
        <p className="text-sm text-slate-400">
          Secure private sandbox to converse with Gemini Live voice.
        </p>
      </div>

      {error && (
        <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl flex items-start gap-3 text-sm text-red-200">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {/* ReCAPTCHA invisible anchor */}
      <div id="recaptcha-container"></div>

      {/* Dual Tabs for Email vs Phone Auth */}
      {!confirmationResult && (
        <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800">
          <button
            type="button"
            onClick={() => {
              setIsPhoneAuth(false);
              setError(null);
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-all ${
              !isPhoneAuth ? "bg-slate-800 text-cyan-400 shadow-sm" : "text-slate-400 hover:text-slate-250"
            }`}
          >
            Email & Password
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPhoneAuth(true);
              setError(null);
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-all ${
              isPhoneAuth ? "bg-slate-800 text-cyan-400 shadow-sm" : "text-slate-400 hover:text-slate-250"
            }`}
          >
            OTP Phone Auth
          </button>
        </div>
      )}

      {isPhoneAuth ? (
        /* Phone Auth State machine */
        <div className="space-y-4">
          {!confirmationResult ? (
            <form onSubmit={handleSendSMS} className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-350 uppercase tracking-wider block">
                  Mobile Phone Number
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-500 text-sm">
                    <Phone className="h-4 w-4" />
                  </span>
                  <input
                    type="tel"
                    placeholder="+905551234567"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    disabled={loading}
                    className="w-full bg-slate-950/70 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-white placeholder-slate-600 focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-all text-sm"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Include international code prefix (e.g. <span className="text-slate-400">+1</span> or <span className="text-slate-400">+90</span>).
                </p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl py-3 font-semibold text-sm transition-all shadow-md shadow-cyan-900/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    Request Verification SMS
                  </>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifySMSCode} className="space-y-4">
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="text-xs font-semibold text-slate-350 uppercase tracking-wider block">
                    SMS Verification Code
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmationResult(null);
                      setVerificationCode("");
                      setError(null);
                    }}
                    className="text-xs text-cyan-400 hover:underline"
                  >
                    Change Phone
                  </button>
                </div>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-500">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="123456"
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value)}
                    disabled={loading}
                    className="w-full bg-slate-955 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-white placeholder-slate-600 tracking-[0.4em] text-center font-mono focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-all text-lg"
                  />
                </div>
                <p className="text-xs text-center text-slate-400">
                  Sent to <span className="text-white font-semibold">{phoneNumber}</span>. Check your mobile notifications.
                </p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl py-3 font-semibold text-sm transition-all shadow-md shadow-emerald-900/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify Code & Access Application"}
              </button>
            </form>
          )}
        </div>
      ) : (
        /* Email & Password State machine */
        <form onSubmit={handleEmailAuth} className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-350 uppercase tracking-wider block">
              Email Address
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-500">
                <Mail className="h-4 w-4" />
              </span>
              <input
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={loading}
                className="w-full bg-slate-950/70 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-white placeholder-slate-600 focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-all text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-350 uppercase tracking-wider block">
              Password
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-500">
                <Lock className="h-4 w-4" />
              </span>
              <input
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                className="w-full bg-slate-950/70 border border-slate-800 rounded-xl pl-10 pr-10 py-3 text-white placeholder-slate-600 focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-all text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl py-3 font-semibold text-sm transition-all shadow-md shadow-cyan-900/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-2"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                {isSignUp ? <UserPlus className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
                {isSignUp ? "Sign Up Free" : "Sign In to Client"}
              </>
            )}
          </button>

          <div className="text-center pt-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setIsSignUp(!isSignUp);
                setError(null);
              }}
              className="text-slate-400 hover:text-white transition-colors"
            >
              {isSignUp ? "Already have an account? Sign In" : "Need a sandbox login? Sign Up Free"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
