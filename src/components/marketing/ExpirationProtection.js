"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRightIcon, CheckCircleIcon, ClockIcon, XIcon } from "@/components/icons";
import { getGoogleDriveConnectUrl, saveProjectToGoogleDrive } from "@/lib/integrations/clientApi";
import GoogleDriveMark from "../workspace/integrations/GoogleDriveMark";
import dashboard from "./ProjectDashboard.module.css";
import styles from "./ProjectReview.module.css";

const BATCH_LIMIT = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const deadline = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function formatTimeRemaining(deadlineMs, nowMs) {
  const diff = deadlineMs - nowMs;
  if (!Number.isFinite(diff)) return "";
  if (diff <= 0) return "Expiring now";
  const mins = Math.max(1, Math.round(diff / 60000));
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h left`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h left` : `${days}d left`;
}

function canSave(project) {
  if (project.pairDraft || project.garment_pair_role === "pair" || project.trace_type === "design_extract") return false;
  return [project.generated_image_url, project.upscaled_image_url, project.svg_url, project.zip_url]
    .some(url => typeof url === "string" && /^https?:\/\//i.test(url));
}

function BackupDialog({ projects, drive, now, onClose, onSaved, onOpen }) {
  const dialog = useRef(null);
  const running = useRef(false);
  const stop = useRef(false);
  const [stopping, setStopping] = useState(false);
  const [selected, setSelected] = useState(() => projects.filter(canSave).slice(0, BATCH_LIMIT).map(item => item.id));
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  const [retryAfter, setRetryAfter] = useState(0);
  const [reconnect, setReconnect] = useState(false);
  const eligible = projects.filter(canSave);
  const queue = eligible.filter(item => selected.includes(item.id));
  const showBatchControls = eligible.length > 0 && drive?.connected && !reconnect;

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => {
      running.current = false;
      modal.close();
    };
  }, []);

  useEffect(() => {
    if (!retryAfter) return;
    const timer = setTimeout(() => setRetryAfter(0), retryAfter * 1000);
    return () => clearTimeout(timer);
  }, [retryAfter]);

  async function saveSelected() {
    if (running.current || retryAfter) return;
    running.current = true;
    stop.current = false;
    setError("");
    try {
      for (const project of queue) {
        if (!running.current || stop.current) break;
        if (project.deadline <= Date.now()) continue;
        setSaving(project.id);
        const result = await saveProjectToGoogleDrive(project.id, AbortSignal.timeout(65000));
        if (!running.current) return;
        if (!result.success) throw new Error("Could not confirm the export. Try again.");
        onSaved(project);
        setSelected(ids => ids.filter(id => id !== project.id));
        setSavedCount(n => n + 1);
      }
    } catch (err) {
      if (err.retryAfter > 0) {
        setRetryAfter(err.retryAfter);
        return;
      }
      setReconnect(Boolean(err.actionUrl));
      setError(err.name === "TimeoutError" ? "Save timed out. Check Drive before retrying." : err.message || "Could not save to Drive. Try again.");
    } finally {
      running.current = false;
      setSaving(null);
      setStopping(false);
    }
  }

  return (
    <dialog ref={dialog} className={`${dashboard.dialog} ${styles.backup}`} aria-labelledby="backup-title"
      data-home-native-scroll onCancel={event => { if (saving) event.preventDefault(); else onClose(); }}>
      <header className={styles.backupHeader}>
        <ClockIcon size={18} solarVariant="duotone" aria-hidden="true" />
        <div className={styles.backupHeading}>
          <strong id="backup-title">Expiring projects</strong>
          <small>Save copies before auto-delete. Expiry dates stay the same.</small>
        </div>
        <button type="button" className={`${dashboard.close} ${styles.backupClose}`} aria-label="Close review" disabled={!!saving} onClick={onClose}>
          <XIcon size={16} aria-hidden="true" />
        </button>
      </header>
      <ul className={styles.backupList}>
        {projects.map(project => {
          const available = canSave(project) && drive?.connected && !reconnect;
          const checked = queue.some(item => item.id === project.id);
          const timeLeft = formatTimeRemaining(project.deadline, now);
          const isSaving = saving === project.id;
          return (
            <li key={project.id} data-selected={available && checked} data-saving={isSaving}>
              <label>
                {available ? (
                  <input
                    type="checkbox"
                    className={styles.backupCheckbox}
                    checked={checked}
                    disabled={!!saving || (!checked && queue.length >= BATCH_LIMIT)}
                    onChange={() => setSelected(ids => checked ? ids.filter(id => id !== project.id) : [...ids, project.id])}
                  />
                ) : showBatchControls ? (
                  <span className={styles.rowSlot} aria-hidden="true" />
                ) : null}
                <span className={styles.rowInfo}>
                  <strong>{project.name || "Untitled Design"}</strong>
                  <small className={styles.rowMeta}>
                    <span>{project.tool}</span>
                    <span aria-hidden="true">·</span>
                    <span>{timeLeft ? `${timeLeft} · ` : ""}{deadline.format(project.deadline)}</span>
                  </small>
                </span>
              </label>
              <button type="button" className={styles.rowAction} disabled={!!saving} onClick={() => onOpen(project)}>
                {isSaving ? "Saving…" : available ? "Open" : "Review in workspace"}
              </button>
            </li>
          );
        })}
      </ul>
      {retryAfter > 0 && (
        <p role="status" className={styles.backupNotice}>
          Drive save limit reached. The save button will be available again shortly.
        </p>
      )}
      {error && <p role="alert" className={styles.backupError}>{error}</p>}
      <footer className={styles.backupFooter}>
        <div role="status" className={styles.backupStatus}>
          {savedCount > 0 && (
            <span className={styles.savedBadge}>
              <CheckCircleIcon size={14} solarVariant="duotone" aria-hidden="true" />
              <strong>{savedCount} saved to Drive</strong>
            </span>
          )}
          {showBatchControls ? (
            <small>{queue.length} selected · Save up to {BATCH_LIMIT} projects at a time.</small>
          ) : !savedCount ? (
            <small>Open a project in its workspace to save or export files.</small>
          ) : null}
        </div>
        {saving ? (
          <button type="button" className={styles.backupActionSecondary} disabled={stopping} onClick={() => {
            stop.current = true;
            setStopping(true);
          }}>{stopping ? "Finishing current save…" : "Stop after current"}</button>
        ) : showBatchControls ? (
          <button type="button" className={styles.backupPrimary} disabled={!queue.length || retryAfter > 0} onClick={saveSelected}>
            <GoogleDriveMark size={15} />
            Save {queue.length} to Drive
          </button>
        ) : eligible.length > 0 && (reconnect || drive && !drive.error && drive.configured !== false) ? (
          <a className={styles.backupPrimary} href={getGoogleDriveConnectUrl()}>
            <GoogleDriveMark size={15} />
            Connect Google Drive
          </a>
        ) : (
          <button type="button" className={styles.backupActionSecondary} disabled={!!saving} onClick={onClose}>Done</button>
        )}
      </footer>
    </dialog>
  );
}

export default function ExpirationProtection({ projects, drive, now, filter, onOpen }) {
  const [review, setReview] = useState(false);
  const [dismissed, setDismissed] = useState("");
  const [saved, setSaved] = useState([]);
  const pending = projects.filter(project => {
    if (saved.includes(project.id)) return false;
    const currentExport = project.google_drive_folder_url && project.google_drive_export_signature?.startsWith("gdrive:v2:");
    return !currentExport || Date.parse(project.updated_at) > Date.parse(project.google_drive_exported_at);
  }).sort((a, b) => a.deadline - b.deadline);
  const urgent = pending.filter(project => project.deadline - now <= DAY_MS);
  const visible = filter === "expiring" ? pending : urgent;
  const key = visible.map(project => project.id).join(",");
  const showReminder = !filter && urgent.length > 0 && key !== dismissed;
  if (!review && !showReminder && !(filter === "expiring" && pending.length)) return null;

  const earliestLabel = visible[0] ? formatTimeRemaining(visible[0].deadline, now) : "";
  const earliestText = !earliestLabel ? ""
    : earliestLabel === "Expiring now" ? "Expiring now"
    : `Earliest in ${earliestLabel.replace(" left", "")}`;
  const windowHours = filter === "expiring" ? "48" : "24";
  const headline = `${visible.length} ${visible.length === 1 ? "project expires" : "projects expire"} within ${windowHours} hours`;
  const driveLabel = drive?.connected
    ? "Back up to Google Drive"
    : drive && !drive.error && drive.configured !== false
      ? "Save copies to Google Drive"
      : "";

  return (
    <>
      {visible.length > 0 && (
        <div className={styles.reminder} role="region" aria-label="Expiring projects reminder">
          <ClockIcon className={styles.reminderIcon} size={15} solarVariant="duotone" aria-hidden="true" />
          <div className={styles.reminderCopy}>
            <strong className={styles.reminderTitle}>{headline}</strong>
            {(earliestText || driveLabel) && (
              <span className={styles.reminderMetaGroup}>
                {earliestText && (
                  <span className={styles.reminderMeta}>
                    <span className={styles.reminderDot} aria-hidden="true">·</span>
                    <span>{earliestText}</span>
                  </span>
                )}
                {driveLabel && (
                  <span className={styles.reminderDrive}>
                    <span className={styles.reminderDot} aria-hidden="true">·</span>
                    <GoogleDriveMark size={14} className={styles.reminderDriveIcon} />
                    <span>{driveLabel}</span>
                  </span>
                )}
              </span>
            )}
          </div>
          <div className={styles.reminderActions}>
            <button type="button" className={styles.reminderCta} onClick={() => setReview(true)}>
              Review projects
              <ArrowRightIcon size={13} aria-hidden="true" />
            </button>
            {!filter && (
              <>
                <span className={styles.reminderDivider} aria-hidden="true" />
                <button
                  type="button"
                  className={styles.reminderClose}
                  aria-label="Dismiss expiry reminder"
                  title="Dismiss"
                  onClick={() => setDismissed(key)}
                >
                  <XIcon size={14} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {review && (
        <BackupDialog
          projects={visible}
          drive={drive}
          now={now}
          onClose={() => setReview(false)}
          onSaved={project => setSaved(ids => [...ids, project.id])}
          onOpen={project => { setReview(false); onOpen(project); }}
        />
      )}
    </>
  );
}
