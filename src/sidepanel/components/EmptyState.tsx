import { Play, Radio, RotateCw, WifiOff } from "lucide-react";
import type { DetectedPlatform } from "../../core/types";
import { PLATFORM_INFO } from "../../core/types";
import { PlatformIcon } from "./PlatformIcon";

interface Props {
  captureEnabled: boolean;
  recording: boolean;
  detectedPlatforms?: DetectedPlatform[];
  onStart: () => void;
  onReload: () => void;
}

/**
 * Composed empty state. While live it doubles as onboarding: the three
 * things a first-time user needs to do, in order, with the one actionable
 * step (reload) as an inline button.
 */
export function EmptyState({
  captureEnabled,
  recording,
  detectedPlatforms = [],
  onStart,
  onReload,
}: Props) {
  if (!captureEnabled) {
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <WifiOff size={22} />
        </div>
        <div className="empty-title">Capture is paused</div>
        <div className="empty-desc">
          Requests are not being recorded. Turn capture back on to resume.
        </div>
        <button type="button" className="empty-action" onClick={onStart}>
          <Play size={13} />
          Start capture
        </button>
      </div>
    );
  }

  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Radio size={22} />
      </div>
      <div className="empty-title">Listening for requests</div>

      {detectedPlatforms.length > 0 && (
        <div className="detected-strip" aria-label="Detected tags on this page">
          <div className="detected-label">Detected on this page</div>
          <div className="detected-chips">
            {detectedPlatforms.map((d) => (
              <span key={d.platform} className="detected-chip">
                <PlatformIcon platform={d.platform} size={13} />
                <span>{PLATFORM_INFO[d.platform].shortLabel}</span>
                {d.scriptIds[0] && (
                  <span className="detected-chip-id num">{d.scriptIds[0]}</span>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      <ol className="empty-steps">
        <li className="empty-step">
          <span className="empty-step-marker num">1</span>
          <span className="empty-step-text">
            Reload this tab to capture everything from page load.
            <button type="button" className="empty-step-action" onClick={onReload}>
              <RotateCw size={11} />
              Reload
            </button>
          </span>
        </li>
        <li className="empty-step">
          <span className="empty-step-marker num">2</span>
          <span className="empty-step-text">
            Browse the site and decoded requests appear here as they fire.
          </span>
        </li>
        {!recording && (
          <li className="empty-step">
            <span className="empty-step-marker num">3</span>
            <span className="empty-step-text">
              The list resets on navigation. Turn on recording in the header to
              keep history.
            </span>
          </li>
        )}
      </ol>
    </div>
  );
}
