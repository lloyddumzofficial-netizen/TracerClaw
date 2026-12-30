"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ArrowRightIcon, ArrowUpRightIcon, CheckCircleIcon, ClockIcon, XIcon } from "@/components/icons";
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

function BackupDialog({ projects, drive, now, onClose, onSaved, onOpen, preview, renderThumbnail }) {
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
        <span className={styles.deadlineIcon}><ClockIcon size={22} aria-hidden="true" /></span>
        <div className={styles.backupHeading}>
          <strong id="backup-title">Expiring projects</strong>
          <small>Save a copy before auto-delete.</small>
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
                <span className={`${dashboard.thumbnail} ${styles.artwork}`} data-fit={project.trace_type === "logo" ? "contain" : undefined}>
                  {preview ? (
                    <Image src={project.sample} alt="" fill sizes="64px" style={{ objectPosition: project.position }} />
                  ) : renderThumbnail(project)}
                </span>
                <span className={styles.rowInfo}>
                  <strong title={project.name}>{project.name || "Untitled Design"}</strong>
                  <span className={styles.toolName}>{project.tool}</span>
                  <small className={styles.rowMeta}>
                    <span className={styles.timeLeft}>{timeLeft}</span>
                    <time dateTime={new Date(project.deadline).toISOString()}>{deadline.format(project.deadline)}</time>
                  </small>
                </span>
              </label>
              <button type="button" className={styles.rowAction} disabled={preview || !!saving}
                aria-label={isSaving ? "Saving…" : `Open ${project.name || "Untitled Design"} in workspace`}
                onClick={() => onOpen(project)}>
                {isSaving ? "Saving…" : <>Open <ArrowUpRightIcon size={15} aria-hidden="true" /></>}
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
          ) : !projects.length && !savedCount ? (
            <small>No projects left to review.</small>
          ) : !savedCount ? (
            <small>{preview ? "Sample projects for preview" : "Open a project to download its files."}</small>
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
        ) : !preview && (reconnect || projects.length > 0 && drive && !drive.connected && !drive.error && drive.configured !== false) ? (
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

export function useExpiryReview(projects, now) {
  const [review, setReview] = useState(null);
  const [saved, setSaved] = useState([]);
  const [previewProjects] = useState(() => {
    if (process.env.NODE_ENV !== "development" || typeof window === "undefined" ||
        new URLSearchParams(window.location.search).get("previewExpiry") !== "1") return null;
    return [
      { id: "preview-jersey", name: "Sample Jersey", tool: "Garment Extract", sample: "/feature-banners/garment-extract.png", position: "left", deadline: now + 5 * 60 * 60 * 1000 },
      { id: "preview-logo", name: "Sample Logo", tool: "Logo Vectorizer", sample: "/feature-banners/logo-vectorizer.png", deadline: now + 17 * 60 * 60 * 1000 },
    ];
  });
  const pending = (previewProjects ?? projects).filter(project => {
    if (project.deadline <= now || saved.includes(project.id)) return false;
    const currentExport = project.google_drive_folder_url && project.google_drive_export_signature?.startsWith("gdrive:v2:");
    return !currentExport || Date.parse(project.updated_at) > Date.parse(project.google_drive_exported_at);
  }).sort((a, b) => a.deadline - b.deadline);
  const urgent = pending.filter(project => project.deadline - now <= DAY_MS);
  return {
    pending, urgent, preview: Boolean(previewProjects), review, setReview,
    onSaved: project => setSaved(ids => [...ids, project.id]),
  };
}

export function expiryHeadline(count, hours = 24) {
  return `${count} ${count === 1 ? "project expires" : "projects expire"} within ${hours} hours`;
}

export default function ExpirationProtection({ expiry, drive, now, filter, matches, onOpen, renderThumbnail }) {
  const [dismissed, setDismissed] = useState("");
  const { pending, urgent, preview, review, setReview, onSaved } = expiry;
  const windowProjects = filter === "expiring" ? pending : urgent;
  const visible = matches && !preview ? windowProjects.filter(item => matches.has(item.id)) : windowProjects;
  const key = visible.map(project => project.id).join(",");
  const showReminder = visible.length > 0 && (filter === "expiring" || (!filter && key !== dismissed));
  if (!review && !showReminder) return null;

  const hours = filter === "expiring" ? 48 : 24;
  const headline = expiryHeadline(visible.length, hours);
  const timeLeft = visible.length ? formatTimeRemaining(visible[0].deadline, now) : "";
  const timing = visible.length > 1 ? `Earliest in ${timeLeft.replace(" left", "")}` : timeLeft;
  const driveLabel = drive?.connected ? "Back up to Google Drive"
    : drive && !drive.error && drive.configured !== false ? "Connect Google Drive" : "";
  const reminderLabel = [headline, timing, driveLabel].filter(Boolean).join(" · ");
  return (
    <>
      {showReminder && (
        <div className={styles.reminder} data-expiry-reminder role="region" aria-label="Expiring projects reminder">
          <button type="button" className={styles.reminderCta} aria-haspopup="dialog"
            aria-label={`Review projects · ${reminderLabel}`}
            title={reminderLabel} onClick={() => setReview("banner")}>
            <ClockIcon size={16} aria-hidden="true" />
            <span className={styles.reminderHeadline}>{headline}</span>
            <span className={styles.reminderTitle}>{visible.length}<span className={styles.expiringLabel}> expiring</span><span className={styles.soonLabel}> within {hours}h</span></span>
            <span className={styles.reminderTime}>{timing}</span>
            {driveLabel && (
              <span className={styles.reminderDrive}>
                <GoogleDriveMark size={14} />
                <span className={styles.driveFullLabel}>{driveLabel}</span>
                <span className={styles.driveShortLabel}>Drive</span>
              </span>
            )}
            <span className={styles.reviewLabel}>
              Review<span> projects</span> <ArrowRightIcon size={13} aria-hidden="true" />
            </span>
          </button>
          {!filter && (
            <button type="button" className={styles.reminderClose} aria-label="Dismiss expiry reminder"
              title="Dismiss" onClick={() => setDismissed(key)}>
              <XIcon size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {review && (
        <BackupDialog
          projects={review === "bell" ? urgent : visible}
          preview={preview}
          renderThumbnail={renderThumbnail}
          drive={drive}
          now={now}
          onClose={() => setReview(null)}
          onSaved={onSaved}
          onOpen={project => { setReview(null); onOpen(project); }}
        />
      )}
    </>
  );
}
