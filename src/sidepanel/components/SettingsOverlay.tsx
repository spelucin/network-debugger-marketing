import { X } from "lucide-react";
import type { CaptureSettings } from "../../core/types";
import { Switch } from "./Switch";
import { Segmented } from "./Segmented";

interface Props {
  settings: CaptureSettings;
  onUpdate: (patch: Partial<CaptureSettings>) => void;
  onClose: () => void;
}

export function SettingsOverlay({ settings, onUpdate, onClose }: Props) {
  const version = (() => {
    try {
      return chrome.runtime.getManifest().version;
    } catch {
      return "";
    }
  })();

  return (
    <div className="overlay" onClick={onClose}>
      <div className="overlay-panel" onClick={(e) => e.stopPropagation()}>
        <div className="overlay-header">
          <h2>Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={15} />
          </button>
        </div>

        <div className="settings-body">
          <Setting
            label="Capture"
            hint="On by default. When paused, matching requests are checked but not stored."
          >
            <Switch
              checked={settings.captureEnabled}
              onChange={(v) => onUpdate({ captureEnabled: v })}
              label="Capture network requests"
            />
          </Setting>

          <Setting
            label="Record this tab"
            hint="Keep the current tab's requests across reloads. Switching tabs clears the view."
          >
            <Switch
              checked={settings.recordThisTab}
              onChange={(v) => onUpdate({ recordThisTab: v })}
              label="Record this tab"
            />
          </Setting>

          <Setting
            label="Record all tabs"
            hint="Keep requests from every tab and site until you clear them. You can combine this with This tab."
          >
            <Switch
              checked={settings.recordAllTabs}
              onChange={(v) => onUpdate({ recordAllTabs: v })}
              label="Record all tabs"
            />
          </Setting>

          <Setting
            label="Retained requests"
            hint="Older requests are dropped beyond this limit or the session storage safety cap."
          >
            <input
              type="number"
              min={100}
              max={100000}
              step={100}
              className="number-input num"
              value={settings.retainLimit}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n) && n >= 100) onUpdate({ retainLimit: Math.min(100000, Math.round(n)) });
              }}
            />
          </Setting>

          <Setting label="Theme" hint="Color scheme for the sidebar.">
            <Segmented
              ariaLabel="Theme"
              value={settings.theme}
              options={[
                { id: "system", label: "System" },
                { id: "light", label: "Light" },
                { id: "dark", label: "Dark" },
              ]}
              onChange={(theme) => onUpdate({ theme })}
            />
          </Setting>

          <div className="settings-divider" />

          <div className="privacy-note">
            <div className="privacy-title">Privacy</div>
            <p>
              Page scripts check URLs for supported tracking requests. While
              capture is on, matching URLs and available request bodies are
              decoded locally and kept in temporary browser session storage.
              URL checks continue while paused, but those requests are not
              stored. Page text, cookies, and response contents are not read.
            </p>
            <p>
              Captured data is never sent to the developer or third parties.
              Capture is on by default; the view resets on navigation unless
              you opt into recording. The extension has no accounts, analytics,
              or telemetry.
            </p>
          </div>

          <div className="about-note">
            Network Decoder{version ? ` v${version}` : ""}
          </div>
        </div>
      </div>
    </div>
  );
}

function Setting({
  label,
  hint,
  children,
}: {
  label: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="setting">
      <div className="setting-info">
        <div className="setting-label">{label}</div>
        <div className="setting-hint">{hint}</div>
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}
