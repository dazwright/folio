import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { PWAInstallButton } from './PWAInstallButton';

/**
 * Folio notebook cover displayed before Google sign-in. Features the user's Folio logo,
 * a concise overview of iPad music lesson capabilities, and Google authentication via popup.
 */
export const SignInCover: React.FC = () => {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  /**
   * Launches Firebase Google popup authentication for private notebook cloud sync.
   */
  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#101E38] flex flex-col justify-between">
      <div className="max-w-5xl w-full mx-auto px-6 py-12 sm:py-20 flex-1 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          {/* Left Bookplate Emblem */}
          <div className="lg:col-span-5 flex flex-col items-center lg:items-start">
            <div className="w-64 sm:w-72 aspect-square rounded-3xl overflow-hidden border border-[#DED9CE] bg-[#FDFCF9] shadow-sm">
              <img
                src="/assets/aistudio/1797238212217_fe1851b6.jpg"
                alt="Folio Music Lesson Notebook"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Right Editorial Summary & Sign In */}
          <div className="lg:col-span-7 space-y-7 text-center lg:text-left">
            <div className="space-y-3">
              <h1 className="font-serif text-4xl sm:text-5xl font-semibold tracking-tight text-[#101E38]">
                Every lesson, sketch, and score in one Folio.
              </h1>
              <p className="text-base sm:text-lg text-[#4E5B73] leading-relaxed max-w-xl mx-auto lg:mx-0">
                Built for your iPad music stand. Capture typed notes, Apple Pencil handwriting with
                instant text interpretation, intelligent OCR with preserved diagrams, and formatted
                sheet music photos for crisp full-screen swipe reading.
              </p>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 border-t border-b border-[#DED9CE] py-6 text-left">
              <div>
                <dt className="text-sm font-semibold text-[#101E38]">Apple Pencil &amp; OCR</dt>
                <dd className="text-xs sm:text-sm text-[#4E5B73] mt-0.5">
                  Write directly on ruled or staff paper, convert ink to text, and keep cropped
                  hand-drawn diagrams inline.
                </dd>
              </div>
              <div>
                <dt className="text-sm font-semibold text-[#101E38]">Full-Screen Reading</dt>
                <dd className="text-xs sm:text-sm text-[#4E5B73] mt-0.5">
                  Crop, straighten, and enhance photos of sheet music for clear reading and swipe
                  seamlessly across pages with a built-in metronome.
                </dd>
              </div>
            </dl>

            {authError && (
              <div
                role="alert"
                className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 text-left"
              >
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-3">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="min-h-[48px] px-6 py-3 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium inline-flex items-center gap-2.5 hover:bg-[#1A2D52] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {signingIn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.48-1.69 4.35-5.27 4.35-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.44l2.53-2.44C16.79 4.18 14.69 3.2 12.17 3.2 7.11 3.2 3 7.31 3 12.56s4.11 9.36 9.17 9.36c5.3 0 8.81-3.73 8.81-8.98 0-.6-.06-1.06-.16-1.84z"
                    />
                  </svg>
                )}
                <span>{signingIn ? 'Opening your notebook…' : 'Sign in with Google'}</span>
              </button>

              <PWAInstallButton variant="button" />
            </div>
          </div>
        </div>
      </div>

      <footer className="max-w-5xl w-full mx-auto px-6 py-5 border-t border-[#DED9CE] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4E5B73]">
        <span>Folio — Music Lesson Notebook</span>
        <span>Private cloud sync with offline iPad caching</span>
      </footer>
    </div>
  );
};
