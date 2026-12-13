"use client";

import { useEffect, useRef, useState } from "react";
import { ClockIcon, XIcon } from "@/components/icons";
import { getGoogleDriveConnectUrl, saveProjectToGoogleDrive } from "@/lib/integrations/clientApi";
import GoogleDriveMark from "../workspace/integrations/GoogleDriveMark";
import dashboard from "./ProjectDashboard.module.css";
import styles from "./ProjectReview.module.css";

const BATCH_LIMIT = 8;
const deadline = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function canSave(project) {
  if (project.pairDraft || project.garment_pair_role === "pair" || project.trace_type === "design_extract") return false;
  return [project.generated_image_url, project.upscaled_image_url, project.svg_url, project.zip_url]
    .some(url => typeof url === "string" && /^https?:\/\//i.test(url));
}

function BackupDialog({ projects, drive, onClose, onSaved, onOpen }) {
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
    <dialog ref={dialog} className={dashboard.dialog + " " + styles.backup} aria-labelledby="backup-title"
      data-home-native-scroll onCancel={event => { if (saving) event.preventDefault(); else onClose(); }}>
      <header>
        <ClockIcon size={20} />
        <div><strong id="backup-title">Expiring projects</strong>
          <small>Save copies before auto-delete. Expiry dates stay the same.</small></div>
        <button className={dashboard.close} aria-label="Close review" disabled={!!saving} onClick={onClose}><XIcon size={17} /></button>
      </header>
      <ul>
        {projects.map(project => {
          const available = canSave(project) && drive?.connected && !reconnect;
          const checked = queue.some(item => item.id === project.id);
          return (
            <li key={project.id}>
              <label>
                {available && <input type="checkbox" checked={checked}
                  disabled={!!saving || (!checked && queue.length >= BATCH_LIMIT)}
                  onChange={() => setSelected(ids => checked ? ids.filter(id => id !== project.id) : [...ids, project.id])} />}
                <span><strong>{project.name || "Untitled Design"}</strong>
                  <small>{project.tool} · {deadline.format(project.deadline)}</small></span>
              </label>
              <button type="button" disabled={!!saving} onClick={() => onOpen(project)}>
                {saving === project.id ? "Saving…" : available ? "Open" : "Review in workspace"}
              </button>
            </li>
          );
        })}
      </ul>
      {retryAfter > 0 && <p role="status">Drive save limit reached. The save button will be available again shortly.</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <div role="status">
          {savedCount > 0 && <strong>{savedCount} saved to Drive</strong>}
          {eligible.length > 0 && drive?.connected && !reconnect && <small>Save up to {BATCH_LIMIT} projects at a time.</small>}
        </div>
        {saving ? (
          <button className={dashboard.secondary} disabled={stopping} onClick={() => {
            stop.current = true;
            setStopping(true);
          }}>{stopping ? "Finishing current save…" : "Stop after current"}</button>
        ) : eligible.length > 0 && drive?.connected && !reconnect ? (
          <button className={dashboard.secondary} disabled={!queue.length || retryAfter > 0} onClick={saveSelected}>
            <GoogleDriveMark />Save {queue.length} to Drive
          </button>
        ) : eligible.length > 0 && (reconnect || drive && !drive.error && drive.configured !== false) ? (
          <a className={dashboard.secondary} href={getGoogleDriveConnectUrl()}><GoogleDriveMark /> Connect Google Drive</a>
        ) : <button className={dashboard.secondary} disabled={!!saving} onClick={onClose}>Done</button>}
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
  const urgent = pending.filter(project => project.deadline - now <= 86400000);
  const visible = filter === "expiring" ? pending : urgent;
  const key = visible.map(project => project.id).join(",");
  const showReminder = !filter && urgent.length > 0 && key !== dismissed;
  if (!review && !showReminder && !(filter === "expiring" && pending.length)) return null;

  return <>
    {visible.length > 0 && <div className={styles.reminder}>
      <ClockIcon size={17} />
      <span>{visible.length} {visible.length === 1 ? "project expires" : "projects expire"} within {filter === "expiring" ? "48" : "24"} hours</span>
      <button onClick={() => setReview(true)}>Review projects</button>
      {!filter && <button aria-label="Dismiss expiry reminder" onClick={() => setDismissed(key)}><XIcon size={15} /></button>}
    </div>}
    {review && <BackupDialog projects={visible} drive={drive} onClose={() => setReview(false)}
      onSaved={project => setSaved(ids => [...ids, project.id])}
      onOpen={project => { setReview(false); onOpen(project); }} />}
  </>;
}
