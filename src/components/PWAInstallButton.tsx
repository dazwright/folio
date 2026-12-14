import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  PlusSquare,
  Share,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'nav' | 'button';
}

/**
 * Renders an in-app PWA install control tailored for iPadOS Safari ("Add to Home Screen"),
 * Chromium browsers, and embedded preview iframes (guiding the user to open Folio's standalone URL
 * first so the browser installs Folio instead of the surrounding host page).
 */
export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'nav' }) => {
  const { isInstallable, isInstalled, isAppleTouchDevice, isEmbeddedInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  const standaloneUrl = typeof window !== 'undefined' ? window.location.origin : '';

  /**
   * Triggers native browser installation when available in a top-level window,
   * or opens the tailored installation guide modal.
   */
  const handleTriggerInstall = async () => {
    if (isInstallable && !isEmbeddedInIframe) {
      await install();
      return;
    }
    setCopiedUrl(false);
    setShowGuide(true);
  };

  /**
   * Copies Folio's standalone app URL to the clipboard so it can be opened directly in Safari.
   */
  const handleCopyUrl = async () => {
    if (!standaloneUrl || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(standaloneUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2400);
    } catch {
      // Clipboard write may be restricted inside sandboxed frames
    }
  };

  const buttonLabel =
    isInstallable && !isEmbeddedInIframe
      ? 'Install App'
      : isAppleTouchDevice
        ? 'Install'
        : 'Install App';

  const triggerClass =
    variant === 'nav'
      ? 'min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-[#4E5B73] hover:text-[#101E38] transition-colors whitespace-nowrap shrink-0 cursor-pointer'
      : 'min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#DED9CE] bg-[#FDFCF9] text-sm font-medium text-[#101E38] hover:bg-[#ECE9E0] transition-colors whitespace-nowrap shrink-0 cursor-pointer';

  return (
    <>
      <button type="button" onClick={handleTriggerInstall} className={triggerClass}>
        <Download className="w-4 h-4" />
        <span>{buttonLabel}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101E38]/45 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#FDFCF9] border border-[#DED9CE] p-6 sm:p-7 space-y-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src="/assets/aistudio/1797238212217_fe1851b6.jpg"
                  alt="Folio app icon"
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-xl object-cover border border-[#DED9CE]"
                />
                <div>
                  <h2
                    id="pwa-install-title"
                    className="font-serif text-xl font-semibold text-[#101E38]"
                  >
                    Install Folio as an App
                  </h2>
                  <p className="text-xs text-[#4E5B73] mt-0.5">
                    Full-screen notebook with its own Home Screen icon
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-[#4E5B73] hover:text-[#101E38] hover:bg-[#ECE9E0] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isEmbeddedInIframe && (
              <div className="rounded-xl bg-[#F7F6F2] border border-[#DED9CE] p-3.5 space-y-2.5">
                <p className="text-xs text-[#101E38] leading-relaxed">
                  <strong>Open Folio in its own tab first:</strong> Installing while inside a
                  preview frame adds the host website instead of Folio. Open Folio directly in
                  Safari (or publish the app) before adding it to your Home Screen.
                </p>
                {standaloneUrl && (
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={standaloneUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[38px] px-3 rounded-lg bg-[#101E38] text-[#F7F6F2] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#1A2D52] transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Standalone Tab</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="min-h-[38px] px-3 rounded-lg border border-[#DED9CE] bg-white text-[#101E38] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#ECE9E0] transition-colors cursor-pointer"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Link Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy App Link</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            <ol className="space-y-4 text-sm text-[#101E38] border-t border-b border-[#DED9CE] py-4">
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs text-[#4E5B73] pt-0.5 tabular-nums">01.</span>
                <div>
                  Open Folio&apos;s standalone link directly in <strong>Safari</strong> (iPad /
                  iPhone) or <strong>Chrome / Edge</strong> so Folio is the main page in the
                  address bar.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs text-[#4E5B73] pt-0.5 tabular-nums">02.</span>
                <div>
                  On iPad / iPhone, tap the{' '}
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Share className="w-3.5 h-3.5 inline" /> Share
                  </span>{' '}
                  button, then choose{' '}
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <PlusSquare className="w-3.5 h-3.5 inline" /> Add to Home Screen
                  </span>
                  . On Chrome/Edge, click <strong>Install App</strong> in the top bar.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs text-[#4E5B73] pt-0.5 tabular-nums">03.</span>
                <div>
                  Tap <strong>Add</strong>. Folio will appear on your Home Screen with its own
                  notebook icon and open full screen without browser toolbars.
                </div>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium hover:bg-[#1A2D52] transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};

/**
 * Displays a quiet, non-intrusive offline indicator whenever the iPad loses internet connectivity.
 */
export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-[#101E38] px-4 py-2.5 text-xs font-medium text-[#F7F6F2] shadow-lg"
    >
      <WifiOff className="w-4 h-4 text-[#E3C086]" />
      <span>Offline mode — viewing cached lessons &amp; scores</span>
    </div>
  );
};
