import React, { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [showGuide, setShowGuide] = useState(false);

  return (
    <>
      {!isOnline && (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500/85 backdrop-blur-md border border-white/25 text-white text-xs font-medium shadow-md">
          <WifiOff className="w-3.5 h-3.5" />
          Offline Mode
        </span>
      )}

      {!isInstalled && (
        <button
          type="button"
          onClick={() => {
            if (isInstallable) {
              install();
            } else {
              setShowGuide(true);
            }
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1a6ef5]/85 hover:bg-[#1a6ef5] backdrop-blur-md border border-white/25 text-white text-xs font-medium cursor-pointer transition-colors shadow-md"
        >
          <Download className="w-3.5 h-3.5" />
          Install Offline App
        </button>
      )}

      {showGuide && (
        <div
          onClick={() => setShowGuide(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-slate-900/95 border border-white/15 p-5 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold">Run Orbit Offline on Mac (No Wi-Fi)</h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                aria-label="Close Install Guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-xs text-white/85 leading-relaxed list-decimal pl-4">
                <li>Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
                <li>Tap <strong>Add to Home Screen</strong>.</li>
                <li>Open Orbit from your Home Screen anytime, even offline.</li>
              </ol>
            ) : (
              <ol className="space-y-2 text-xs text-white/85 leading-relaxed list-decimal pl-4">
                <li>
                  <strong>In Safari on Mac:</strong> Click <strong>File → Add to Dock…</strong> in
                  the top menu bar, then click <strong>Add</strong>.
                </li>
                <li>
                  <strong>In Chrome / Edge:</strong> Click the <strong>Install</strong> icon in the
                  right side of the address bar (or menu <strong>Save and Share → Install Orbit</strong>).
                </li>
                <li>
                  Launch Orbit from your Mac Dock once while connected so it finishes caching—after
                  that it opens and converts files with <strong>zero Wi-Fi</strong>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full py-2 rounded-xl bg-white text-slate-900 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
