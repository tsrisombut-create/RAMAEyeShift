import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

// Checks /version.json for a newer deployment and offers a one-tap reload.
// The running bundle knows its own build ID (__APP_BUILD_ID__); a deploy
// publishes a new version.json, so a mismatch means this tab is out of date.
//
// Checks when the app loads and whenever it's revisited (tab or app comes back
// into view) — no background polling. Updating matters beyond new features: an
// old tab writes whole schedule/doctor documents from its in-memory copy and
// can overwrite newer data.

export default function UpdateBanner() {
  const [newBuild, setNewBuild] = useState<string | null>(null);
  const [dismissedBuild, setDismissedBuild] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const checking = useRef(false);

  useEffect(() => {
    if (import.meta.env.DEV) return; // no version.json in the dev server

    const check = async () => {
      if (checking.current || document.visibilityState !== 'visible') return;
      checking.current = true;
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const { buildId } = await res.json() as { buildId?: string };
        if (buildId && buildId !== __APP_BUILD_ID__) setNewBuild(buildId);
      } catch {
        // Offline or a transient error: try again on the next revisit.
      } finally {
        checking.current = false;
      }
    };

    check();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  if (!newBuild || newBuild === dismissedBuild) return null;

  const update = () => {
    setReloading(true);
    window.location.reload();
  };

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <button className="update-banner-action" onClick={update} disabled={reloading} title="A new version is available">
        <RefreshCw size={14} className={reloading ? 'update-banner-spin' : undefined} />
        Update
      </button>
      <button
        className="update-banner-close"
        onClick={() => setDismissedBuild(newBuild)}
        aria-label="Dismiss until the next version"
        title="Later"
      >
        <X size={14} />
      </button>
    </div>
  );
}
