import { useEffect, useState } from "react";
import { BellIcon, CaretRightIcon, TimerIcon, UploadSimpleIcon, XIcon } from "@/components/icons";
import { getExpiry, isProjectUpload } from "./RecentProjects";
import { expiryHeadline } from "./ExpirationProtection";
import styles from "./ProjectDashboard.module.css";

const DAY = 24 * 60 * 60 * 1000;
const date = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Notifications are time windows over already-loaded projects. No inbox rows or cleanup job.
function summarize(projects, urgent, now) {
  const first = urgent[0];
  let nextChange = first?.deadline ?? Infinity;
  const latestReminder = first ? urgent.at(-1).deadline - DAY : 0;
  let uploads = 0, latestUpload = 0, latest;
  for (const project of projects) {
    const expiry = getExpiry(project);
    const created = Date.parse(project.created_at);
    if (expiry <= now + DAY) continue;
    if (expiry > now + DAY && expiry <= now + 2 * DAY) nextChange = Math.min(nextChange, expiry - DAY);
    if (created > now - DAY && created <= now && isProjectUpload(project)) {
      uploads++;
      nextChange = Math.min(nextChange, created + DAY);
      if (created > latestUpload) {
        latestUpload = created;
        latest = project;
      }
    }
  }
  const notices = [];
  if (first) notices.push({
    filter: "expiring", icon: TimerIcon, project: first, timestamp: latestReminder,
    title: expiryHeadline(urgent.length),
    detail: `${urgent.length === 1 ? "Expires" : "First expiry"} ${date.format(first.deadline)}`,
  });
  if (latest) notices.push({
    filter: "uploads", icon: UploadSimpleIcon, project: latest, timestamp: latestUpload,
    title: `${uploads} new upload${uploads === 1 ? "" : "s"}`,
    detail: `${uploads === 1 ? "Uploaded" : "Latest upload"} ${date.format(latestUpload)}`,
  });
  return { notices, newest: Math.max(latestReminder, latestUpload), nextChange };
}

export default function DashboardNotifications({ userId, projects, expiryReview, now, onRefresh, loading, incomplete, onSelect }) {
  const storageKey = `desaynclaw:notifications-seen:${userId}${expiryReview.preview ? ":preview" : ""}`;
  const [seen, setSeen] = useState(() => {
    try { return Number(localStorage.getItem(storageKey)) || 0; } catch { return 0; }
  });
  const { notices, newest, nextChange } = summarize(projects, expiryReview.urgent, now);
  const stale = seen > 0 && seen <= now - DAY;
  const unread = notices.filter(notice => notice.timestamp > seen).length;

  useEffect(() => {
    if (!stale) return;
    try {
      if (localStorage.getItem(storageKey) === String(seen)) localStorage.removeItem(storageKey);
    } catch {}
  }, [stale, seen, storageKey]);

  useEffect(() => {
    // Update at the exact boundary even between dashboard clock ticks.
    if (!Number.isFinite(nextChange)) return;
    const timer = window.setTimeout(() => onRefresh(Date.now()), Math.max(0, nextChange - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nextChange, onRefresh]);

  useEffect(() => {
    function sync(event) {
      if (event.key === storageKey) setSeen(Number(event.newValue) || 0);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);

  function markSeen() {
    if (!unread) return;
    setSeen(newest);
    try { localStorage.setItem(storageKey, String(newest)); } catch {}
  }

  return (
    <>
      <button type="button" className={styles.bell} popoverTarget="project-notifications"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} title="Notifications"
        onClick={() => onRefresh(Date.now())}>
        <BellIcon size={20} weight="duotone" aria-hidden="true" />
        {unread > 0 && <span className={styles.unreadCount} aria-hidden="true">{unread}</span>}
      </button>
      <section id="project-notifications" className={styles.notifications} popover="auto"
        aria-labelledby="notifications-title" onToggle={markSeen} data-home-native-scroll>
        <div className={styles.noticeHeading}>
          <strong id="notifications-title">Notifications</strong>
          <button type="button" aria-label="Close notifications" popoverTarget="project-notifications" popoverTargetAction="hide">
            <XIcon size={16} aria-hidden="true" />
          </button>
        </div>
        {notices.map(({ filter, icon: Icon, project, title, detail }) => (
          <button type="button" key={filter} className={styles.notice} popoverTarget="project-notifications"
            popoverTargetAction="hide" onClick={() => filter === "expiring" ? expiryReview.setReview("bell") : onSelect(filter)}>
            <span className={styles.noticeIcon} data-type={filter}><Icon size={20} aria-hidden="true" /></span>
            <span>
              <strong>{title}</strong>
              <span title={project.name}>{project.name || "Untitled Design"}</span>
              <small>{detail}</small>
            </span>
            <CaretRightIcon size={16} aria-hidden="true" />
          </button>
        ))}
        {(!notices.length || incomplete) && (
          <div className={styles.noticeStatus} role="status">
            {loading ? "Checking projects…" : incomplete ? "Some project notifications are unavailable." : "No new notifications"}
          </div>
        )}
        <div className={styles.noticeFooter}>Notifications clear after 24 hours.</div>
      </section>
    </>
  );
}
