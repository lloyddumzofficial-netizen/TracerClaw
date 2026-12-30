"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRightIcon,
  CornersOutIcon,
  CaretDownIcon,
  ChatCircleIcon,
  TimerIcon,
  DotsThreeIcon,
  DotsThreeVerticalIcon,
  EnvelopeSimpleIcon,
  FacebookLogoIcon,
  FoldersIcon,
  FolderSimpleIcon,
  FilmStripIcon,
  InstagramLogoIcon,
  LinkedinLogoIcon,
  MagnifyingGlassIcon,
  MegaphoneSimpleIcon,
  PencilSimpleIcon,
  PackageIcon,
  PlayCircleIcon,
  PlusIcon,
  QuestionIcon,
  ShieldCheckIcon,
  SignOutIcon,
  StackIcon,
  ToolboxIcon,
  TrashIcon,
  UploadSimpleIcon,
  UserPlusIcon,
  XIcon,
  solarIconsEnabled,
} from "@/components/icons";
import GoogleDriveMark from "../workspace/integrations/GoogleDriveMark";
import DashboardFeatures from "./DashboardFeatures";
import DashboardNotifications from "./DashboardNotifications";
import { getGoogleDriveConnectUrl, getIntegrationStatus } from "@/lib/integrations/clientApi";
import RecentProjects, { getExpiry, getProjectTool, isProjectExpiringSoon, WORKSPACE_FILTERS } from "./RecentProjects";
import { useExpiryReview } from "./ExpirationProtection";
import styles from "./ProjectDashboard.module.css";

const FOLDER_LIFETIME = 3 * 24 * 60 * 60 * 1000;
const SIDEBAR_FOLDER_LIMIT = 3;
const folderDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function MemberProjectDashboard({
  user,
  returnPosition,
  onRestorePosition,
  credits,
  unreadReferralRewards,
  designExtractEnabled,
  isReferralProgramEnabled,
  isUploading,
  uploadRecovery,
  onNewProject,
  onStartFeature,
  designRefined,
  onUpload,
  onDesignExtract,
  onTutorial,
  onOrbit,
  onUpscale,
  onReferral,
  onTopUp,
  onLogout,
  uploadDropZone,
  projectManager,
}) {
  const [selectedFilter, setFilter] = useState(returnPosition?.filter ?? "");
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [query, setQuery] = useState(returnPosition?.query ?? "");
  const projectScroll = useRef(null);
  const allProjects = useRef(null);
  const [initialPosition] = useState(returnPosition);
  const storageKey = `desaynclaw:project-folders:${user.id}`;
  const trashKey = `desaynclaw:project-trash:${user.id}`;
  const favoritesKey = `desaynclaw:project-favorites:${user.id}`;
  const announcementKey = `desaynclaw:announcement:garment-psd-export:${user.id}`;
  const [announcementDismissed, setAnnouncementDismissed] = useState(() => {
    try { return localStorage.getItem(announcementKey) === "1"; } catch { return false; }
  });
  function readList(key) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  }
  const [folders, setFolders] = useState(() => {
    const now = Date.now();
    return readList(storageKey).map(folder => ({
      ...folder,
      expiresAt: Number.isFinite(folder.expiresAt) ? folder.expiresAt : now + FOLDER_LIFETIME,
    })).filter(folder => folder.expiresAt > now);
  });
  const persistedFolders = useRef(null);
  const [trashedIds, setTrashedIds] = useState(() => readList(trashKey));
  const [favoriteIds, setFavoriteIds] = useState(() => readList(favoritesKey));
  const [driveStatus, setDriveStatus] = useState(null);
  const [driveStatusAttempt, setDriveStatusAttempt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const folderDialog = useRef(null);
  const supportPopover = useRef(null);
  const workspacePopover = useRef(null);
  const [folderName, setFolderName] = useState("");
  const createFolderPopover = useRef(null);
  const [editingFolder, setEditingFolder] = useState(null);
  const [folderDraft, setFolderDraft] = useState("");
  const [folderError, setFolderError] = useState("");
  const [deletingFolder, setDeletingFolder] = useState(null);
  const activeFolder = folders.find(folder => folder.id === selectedFilter);
  const sidebarFolders = folders.slice(0, SIDEBAR_FOLDER_LIMIT);
  if (activeFolder && !sidebarFolders.includes(activeFolder)) {
    sidebarFolders.unshift(activeFolder);
    sidebarFolders.pop();
  }
  const filter = selectedFilter.startsWith("folder:") && !activeFolder ? "" : selectedFilter;

  useEffect(() => {
    function refreshClock() {
      if (!document.hidden) setNow(Date.now());
    }
    const timer = window.setInterval(refreshClock, 30_000);
    window.addEventListener("focus", refreshClock);
    document.addEventListener("visibilitychange", refreshClock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshClock);
      document.removeEventListener("visibilitychange", refreshClock);
    };
  }, []);

  useEffect(() => {
    let active = true;
    getIntegrationStatus().then(data => {
      if (active) setDriveStatus({ ...data.googleDrive, configured: data.configured?.googleDrive });
    }).catch(() => {
      if (active) setDriveStatus({ error: true });
    });
    return () => { active = false; };
  }, [user.id, driveStatusAttempt]);

  useEffect(() => {
    if (persistedFolders.current !== folders) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(folders));
        persistedFolders.current = folders;
      } catch {}
    }
    if (!folders.length) return;

    function expireFolders() {
      setFolders(current => {
        const active = current.filter(folder => folder.expiresAt > Date.now());
        return active.length === current.length ? current : active;
      });
    }
    const nextExpiry = Math.min(...folders.map(folder => folder.expiresAt));
    const timer = window.setTimeout(expireFolders, Math.max(0, nextExpiry - Date.now()));
    window.addEventListener("focus", expireFolders);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", expireFolders);
    };
  }, [folders, storageKey]);

  function selectNavigation(id) {
    setFilter(id);
    setNavigationOpen(false);
  }

  function selectFolder(id) {
    selectNavigation(id);
    setQuery("");
  }

  function createFolder(event) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name) return;
    const existing = folders.find(folder => folder.name.toLowerCase() === name.toLowerCase());
    const id = existing?.id || `folder:${crypto.randomUUID()}`;
    if (!existing) setFolders(current => [...current, { id, name, projectIds: [], expiresAt: Date.now() + FOLDER_LIFETIME }]);
    selectFolder(id);
    closeCreateFolder();
  }

  function closeCreateFolder() {
    setFolderName("");
    createFolderPopover.current.hidePopover();
  }

  function positionFolderPopover(event, width, height) {
    const trigger = event.currentTarget;
    const { top, bottom } = trigger.getBoundingClientRect();
    const sidebarRight = trigger.closest("aside").getBoundingClientRect().right;
    const viewport = document.documentElement;
    const fitsBeside = viewport.clientWidth - sidebarRight >= width + 16;
    const popover = trigger.popoverTargetElement;
    popover.style.left = `${fitsBeside ? sidebarRight + 8 : 12}px`;
    popover.style.top = `${Math.max(8, Math.min(fitsBeside ? top : bottom + 8, viewport.clientHeight - height - 8))}px`;
  }

  function renameFolder(event, id) {
    event.preventDefault();
    const name = folderDraft.trim();
    if (!name) return setFolderError("Enter a folder name.");
    if (folders.some(folder => folder.id !== id && folder.name.toLowerCase() === name.toLowerCase())) {
      return setFolderError("A folder with that name already exists.");
    }
    setFolders(current => current.map(folder => folder.id === id ? { ...folder, name } : folder));
    finishFolderAction(editingFolder, "rename");
  }

  function finishFolderAction(action, kind, removed = false) {
    if (kind === "rename") setEditingFolder(null);
    else setDeletingFolder(null);
    const triggerId = action.inline ? `folder-trigger-${action.id}` : `folder-${kind}-${action.id}`;
    requestAnimationFrame(() => {
      const target = removed ? (action.inline ? document.getElementById("create-folder-trigger") : folderDialog.current?.querySelector("header button"))
        : document.getElementById(triggerId);
      target?.focus({ preventScroll: true });
    });
  }

  function manageFolder(folder, action, inline = false) {
    setEditingFolder(action === "rename" ? { id: folder.id, inline } : null);
    setDeletingFolder(action === "delete" ? { id: folder.id, inline } : null);
    setFolderDraft(folder.name);
    setFolderError("");
    if (!inline && !folderDialog.current.open) folderDialog.current.showModal();
  }

  function renderFolderDelete(folder) {
    return (
      <div key={folder.id} className={`${styles.folderForm} ${styles.folderDeleteConfirm}`}
        role="group" aria-label={`Delete ${folder.name}?`}
        onKeyDown={event => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          finishFolderAction(deletingFolder, "delete");
        }}>
        <p>Delete “{folder.name}”?</p>
        <p>Projects stay in All projects.</p>
        <button type="button" autoFocus onClick={() => finishFolderAction(deletingFolder, "delete")}>Cancel</button>
        <button className={styles.delete} type="button" onClick={() => {
          setFolders(current => current.filter(item => item.id !== folder.id));
          finishFolderAction(deletingFolder, "delete", true);
          if (filter === folder.id) selectFolder("");
        }}>Delete folder</button>
      </div>
    );
  }

  function positionDashboardMenu(event, width, height, beside = false) {
    const trigger = event.currentTarget;
    const menu = trigger.popoverTargetElement;
    if (!menu || menu.matches(":popover-open")) return;

    const { left, top, right, bottom } = trigger.getBoundingClientRect();
    const viewportHeight = document.documentElement.clientHeight;
    const viewportWidth = document.documentElement.clientWidth;
    const menuWidth = Math.min(width, viewportWidth - 24);
    const fitsBeside = beside && right + menuWidth + 20 <= viewportWidth;
    const desiredLeft = fitsBeside ? right + 8 : left;
    const desiredTop = viewportHeight - bottom < height + 12 && top >= height + 12 ? top - height - 6 : bottom + 6;
    menu.style.left = `${Math.max(12, Math.min(desiredLeft, viewportWidth - menuWidth - 12))}px`;
    menu.style.top = `${Math.max(8, Math.min(desiredTop, viewportHeight - height - 8))}px`;
  }

  function moveToFolder(projectId, folderId) {
    const now = Date.now();
    if (folderId && !folders.some(folder => folder.id === folderId && folder.expiresAt > now)) {
      return { error: "This folder expired. Choose another folder." };
    }
    const next = folders.map(folder => ({
      ...folder,
      projectIds: [...folder.projectIds.filter(id => id !== projectId), ...(folder.id === folderId ? [projectId] : [])],
    }));
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      persistedFolders.current = next;
    } catch {
      return { error: "Could not save the folder change in this browser." };
    }
    setFolders(next);
    return { folderName: next.find(folder => folder.id === folderId)?.name };
  }
  const searchInput = useRef(null);
  const shortcutHint = useRef(null);
  useEffect(() => {
    if (navigator.platform?.startsWith("Mac")) shortcutHint.current.textContent = "⌘ K";
    function focusSearch(event) {
      if (event.defaultPrevented || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      const input = searchInput.current;
      if (!input || input.disabled || document.querySelector('dialog[open], [aria-modal="true"], :popover-open')) return;
      if (event.target !== input && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      input.focus();
      input.select();
    }
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);
  const focusProjectSearch = useCallback(() => {
    searchInput.current?.focus({ preventScroll: true });
  }, []);
  const dashboardProjects = projectManager.recentProjects.filter(project => {
    const expiry = getExpiry(project);
    return project.garment_pair_role !== "front" && project.garment_pair_role !== "back" &&
      (!Number.isFinite(expiry) || expiry > now);
  });
  const trash = new Set(trashedIds);
  const activeProjects = dashboardProjects.filter(project => !trash.has(project.id));
  const trashCount = dashboardProjects.length - activeProjects.length;
  const projects = filter === "trash" ? dashboardProjects.filter(project => trash.has(project.id)) : activeProjects;
  function saveTrash(next) {
    setTrashedIds(next);
    try { localStorage.setItem(trashKey, JSON.stringify(next)); } catch {}
  }
  function setTrashed(id, trashed) {
    saveTrash(trashed ? [...new Set([...trashedIds, id])] : trashedIds.filter(item => item !== id));
  }
  function toggleFavorite(id) {
    const next = favoriteIds.includes(id) ? favoriteIds.filter(item => item !== id) : [...favoriteIds, id];
    setFavoriteIds(next);
    try { localStorage.setItem(favoritesKey, JSON.stringify(next)); } catch {}
  }
  const expiringProjects = activeProjects.filter(project => isProjectExpiringSoon(project, now));
  const expiringCount = expiringProjects.length;
  const expiryReview = useExpiryReview(expiringProjects.map(project => ({
    ...project, deadline: getExpiry(project), tool: getProjectTool(project)?.label || "Project",
  })), now);
  const name = user.user_metadata?.full_name?.trim().split(/\s+/)[0] || user.email?.split("@")[0] || "Your";
  const workspaceName = name === "Your" ? "Your workspace" : `${name}’s workspace`;
  const workspaceFilter = WORKSPACE_FILTERS.find(workspace => workspace.id === filter);
  const balance = credits?.toLocaleString() ?? "—";
  const driveHref = driveStatus?.rootFolderId
    ? `https://drive.google.com/drive/folders/${encodeURIComponent(driveStatus.rootFolderId)}`
    : "https://drive.google.com/";

  return (
    <section className={styles.shell} aria-label="Project dashboard">
      <aside className={styles.sidebar} aria-label="Dashboard navigation">
        <div className={styles.rail} role="group" aria-label="Dashboard shortcuts" data-home-native-scroll>
          <a className={styles.railBrand} href="#start" aria-label="DesaynClaw dashboard" title="DesaynClaw dashboard">
            <Image src="/new-logo/SVG/emblem.svg" alt="" width={26} height={17} unoptimized priority />
          </a>
          <a className={styles.railCurrent} href="#recent-projects" aria-label="Projects library" title="Projects">
            <FoldersIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" />
            <span>Projects</span>
          </a>
          <button type="button" aria-label="Focus project search" title="Search" onClick={() => searchInput.current.focus()}>
            <MagnifyingGlassIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" />
            <span>Search</span>
          </button>
          <button type="button" aria-label="Tools, open workspace chooser" title="Choose a workspace" onClick={onNewProject} disabled={isUploading}>
            <ToolboxIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" />
            <span>Tools</span>
          </button>
          <button type="button" aria-label="More" title="More" popoverTarget="dashboard-more" onClick={event => positionDashboardMenu(event, 200, 160, true)}>
            <DotsThreeIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" />
            <span>More</span>
          </button>
          <div id="dashboard-more" popover="auto" className={`${styles.supportPopover} ${styles.morePopover}`} data-home-native-scroll role="group" aria-labelledby="dashboard-more-title">
            <p id="dashboard-more-title">Follow DesaynClaw</p>
            <a href="https://www.facebook.com/profile.php?id=61564332563389" target="_blank" rel="noreferrer">
              {solarIconsEnabled ? <Image src="/social/facebook.svg" width={17} height={17} alt="" /> : <FacebookLogoIcon size={17} aria-hidden="true" />} Facebook
            </a>
            <a href="https://www.instagram.com/desaynclaw/" target="_blank" rel="noreferrer">
              {solarIconsEnabled ? <Image src="/social/instagram.svg" width={17} height={17} alt="" /> : <InstagramLogoIcon size={17} aria-hidden="true" />} Instagram
            </a>
            <a href="https://ph.linkedin.com/in/lloyd-dumz-a8a754370" target="_blank" rel="noreferrer">
              {solarIconsEnabled ? <Image src="/social/linkedin.svg" width={17} height={17} alt="" /> : <LinkedinLogoIcon size={17} aria-hidden="true" />} Founder on LinkedIn
            </a>
          </div>
          <div className={styles.railFooter}>
            <button type="button" onClick={onUpscale} aria-label="Open Image Upscale" title="Image Upscale"><CornersOutIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" /><span>Upscale</span></button>
            <button type="button" onClick={onTutorial} aria-label="Tutorial" title="Tutorial · 5 min"><FilmStripIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" /><span>Tutorial</span></button>
            {isReferralProgramEnabled && <button type="button" onClick={onReferral} aria-label="Refer & Earn" title="Refer & Earn"><UserPlusIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" /><span>Refer</span></button>}
            <button type="button" onClick={onLogout} aria-label="Log out" title="Log out"><SignOutIcon size={21} weight="regular" solarVariant="duotone" aria-hidden="true" /><span>Log out</span></button>
          </div>
        </div>

        <div className={styles.sidePanel}>
          <div className={styles.workspace}>
            <button className={styles.workspaceTrigger} type="button" popoverTarget="dashboard-workspace"
              aria-label={`Workspace menu for ${workspaceName}`} onClick={event => positionDashboardMenu(event, 250, 190)}>
              {user.user_metadata?.avatar_url ? (
                <Image className={styles.initials} src={user.user_metadata.avatar_url} alt="" width={34} height={34} unoptimized referrerPolicy="no-referrer" />
              ) : <span className={styles.initials} aria-hidden="true">{name === "Your" ? "D" : name[0]?.toUpperCase()}</span>}
              <span className={styles.workspaceCopy}>
                <strong title={workspaceName}>{workspaceName}</strong>
                <span>DesaynClaw</span>
              </span>
              <CaretDownIcon className={styles.workspaceCaret} size={14} weight="light" aria-hidden="true" />
            </button>
            <button type="button" className={styles.navigationToggle} aria-expanded={navigationOpen}
              aria-controls="dashboard-navigation" onClick={() => setNavigationOpen(open => !open)}>
              Menu <CaretDownIcon size={14} aria-hidden="true" />
            </button>
            <div ref={workspacePopover} id="dashboard-workspace" popover="auto" data-home-native-scroll
              className={`${styles.supportPopover} ${styles.workspacePopover}`} role="group" aria-label="Workspace options">
              <div className={styles.workspaceMenuHeading}>
                <strong>{workspaceName}</strong>
                {user.email && <span>{user.email}</span>}
              </div>
              <button type="button" aria-haspopup="dialog" aria-controls="all-projects-dialog"
                disabled={!projects.length || filter === "trash"}
                onClick={() => {
                  workspacePopover.current.hidePopover();
                  allProjects.current.open();
                }}>
                <FoldersIcon size={18} weight="light" aria-hidden="true" /> View all projects
              </button>
              <button type="button" onClick={() => { workspacePopover.current.hidePopover(); onTopUp(); }}>
                <PackageIcon size={18} weight="light" aria-hidden="true" /> Plans &amp; pricing
              </button>
              {isReferralProgramEnabled && <button type="button" onClick={() => { workspacePopover.current.hidePopover(); onReferral(); }}>
                <UserPlusIcon size={18} weight="light" aria-hidden="true" /> Refer &amp; Earn
              </button>}
            </div>
          </div>

          <div id="dashboard-navigation" className={styles.navigationContent} data-expanded={navigationOpen}>
          <div className={styles.navigationGroups}>
            <nav className={styles.navigation} aria-label="Project navigation">
              <p className={styles.navLabel}>Projects</p>
              <button type="button" aria-pressed={!filter} onClick={() => selectNavigation("")}>
                <FoldersIcon size={18} weight="light" solarVariant="duotone" aria-hidden="true" /> All projects
              </button>
              <button type="button" aria-pressed={filter === "expiring"} onClick={() => selectNavigation("expiring")}
                title="Projects expiring within 48 hours" aria-description={`${expiringCount} expiring within 48 hours`}>
                <TimerIcon size={18} weight="light" solarVariant="duotone" aria-hidden="true" /> Expiring soon
                <span className={styles.navCount} aria-hidden="true">{expiringCount}</span>
              </button>
            </nav>
            <nav className={`${styles.navigation} ${styles.workspaceNavigation}`} aria-label="Project workspaces">
              <p className={styles.navLabel}>Workspaces</p>
              {WORKSPACE_FILTERS.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" aria-pressed={filter === id} onClick={() => selectNavigation(id)}>
                  <Icon size={18} weight="light" solarVariant="duotone" aria-hidden="true" /> {label}
                </button>
              ))}
            </nav>
          </div>
          <div className={styles.storageGroup}>
          <nav className={`${styles.navigation} ${styles.folders}`} aria-label="Project folders">
            <div className={styles.folderHeader}>
              <p className={styles.navLabel}>Folders</p>
              <div className={styles.folderActions}>
                <button type="button" disabled={!folders.length} onClick={() => folderDialog.current.showModal()}>See all</button>
                <button id="create-folder-trigger" type="button" aria-label="Create folder" popoverTarget="create-project-folder" onClick={event => positionFolderPopover(event, 272, 150)}>
                  <PlusIcon size={15} weight="light" aria-hidden="true" />
                </button>
              </div>
            </div>
            {folders.length === 0 && (
              <div className={styles.folderEmpty}>
                <FolderSimpleIcon size={20} weight="light" aria-hidden="true" />
                <span>Folders expire after 3 days.</span>
                <button type="button" popoverTarget="create-project-folder" onClick={event => positionFolderPopover(event, 272, 150)}>Create folder</button>
              </div>
            )}
            {sidebarFolders.map(folder => {
              if (deletingFolder?.inline && deletingFolder.id === folder.id) return renderFolderDelete(folder);
              if (editingFolder?.inline && editingFolder.id === folder.id) return (
                <form key={folder.id} className={`${styles.folderForm} ${styles.inlineFolderRename}`} onSubmit={event => renameFolder(event, folder.id)}
                  onKeyDown={event => {
                    if (event.key !== "Escape") return;
                    event.preventDefault();
                    finishFolderAction(editingFolder, "rename");
                  }}>
                  <input aria-label="New folder name" value={folderDraft} onChange={event => setFolderDraft(event.target.value)} maxLength={48} required autoFocus />
                  <button type="submit" aria-label="Save name">Save</button>
                  <button type="button" onClick={() => finishFolderAction(editingFolder, "rename")}>Cancel</button>
                  {folderError && <p className={styles.folderError} role="alert">{folderError}</p>}
                </form>
              );
              const menuId = `folder-actions-${folder.id}`;
              return (
                <div className={styles.folderRow} key={folder.id}>
                  <button type="button" aria-pressed={filter === folder.id} onClick={() => selectFolder(folder.id)}>
                    <FolderSimpleIcon size={18} weight="light" aria-hidden="true" />
                    <span className={styles.folderName} title={`${folder.name} · Expires ${folderDate.format(folder.expiresAt)}`}>{folder.name}</span>
                  </button>
                  <button id={`folder-trigger-${folder.id}`} className={styles.folderTrigger} type="button" aria-label={`Folder actions for ${folder.name}`} popoverTarget={menuId} onClick={event => positionFolderPopover(event, 142, 84)}>
                    <DotsThreeVerticalIcon size={17} weight="bold" aria-hidden="true" />
                  </button>
                  <div id={menuId} className={styles.folderMenu} popover="auto" data-home-native-scroll role="group" aria-label={`Actions for ${folder.name}`}>
                    <button type="button" onClick={() => manageFolder(folder, "rename", true)}><PencilSimpleIcon size={16} weight="light" aria-hidden="true" /> Rename</button>
                    <button className={styles.delete} type="button" onClick={() => manageFolder(folder, "delete", true)}><TrashIcon size={16} weight="light" aria-hidden="true" /> Delete</button>
                  </div>
                </div>
              );
            })}
          </nav>
          <nav className={`${styles.navigation} ${styles.trashNav}`} aria-label="Trash navigation">
            <button type="button" aria-pressed={filter === "trash"} onClick={() => selectFolder("trash")}>
              <TrashIcon size={18} weight="light" aria-hidden="true" /> Trash
              {trashCount > 0 && <span className={styles.navCount} aria-hidden="true">{trashCount}</span>}
            </button>
          </nav>
          <nav className={`${styles.navigation} ${styles.integrations}`} aria-label="Integrations">
            <p className={styles.navLabel}>Integrations</p>
            {driveStatus?.connected ? (
              <a className={styles.driveLink} href={driveHref} target="_blank" rel="noopener noreferrer">
                <GoogleDriveMark />
                <span className={styles.driveCopy}>
                  <span>Open Google Drive</span>
                  <span className={styles.driveAccount} title={driveStatus.email}>{driveStatus.email || "Find your saved exports"}</span>
                </span>
                <ArrowUpRightIcon className={styles.driveExternal} size={14} aria-hidden="true" />
              </a>
            ) : driveStatus && !driveStatus.error && driveStatus.configured !== false ? (
              <a className={styles.driveLink} href={getGoogleDriveConnectUrl()} aria-label="Connect Google Drive" aria-describedby="drive-connect-description">
                <GoogleDriveMark />
                <span className={styles.driveCopy}>
                  <span>Connect Google Drive</span>
                  <span id="drive-connect-description" className={styles.driveAccount}>Save exports to Drive</span>
                </span>
                <ArrowUpRightIcon className={styles.driveExternal} size={14} aria-hidden="true" />
              </a>
            ) : (
              <button className={styles.driveLink} type="button" disabled={!driveStatus?.error} aria-busy={!driveStatus}
                onClick={() => { setDriveStatus(null); setDriveStatusAttempt(attempt => attempt + 1); }}>
                <GoogleDriveMark />
                <span className={styles.driveCopy}>
                  <span>{driveStatus?.error ? "Retry Google Drive" : "Google Drive"}</span>
                  <span className={styles.driveAccount}>
                    {driveStatus?.error ? "Connection check failed" : driveStatus ? "Unavailable" : "Checking connection…"}
                  </span>
                </span>
              </button>
            )}
          </nav>
          </div>
          <DashboardFeatures
            includeDesign={designExtractEnabled && !designRefined}
            disabled={isUploading}
            onStart={category => category === "design_extract" ? onDesignExtract() : onStartFeature(category)}
          />
          </div>
        </div>
      </aside>

      <button className={styles.supportTrigger} type="button" popoverTarget="dashboard-support" aria-label="Help and support" title="Help and support">
        <QuestionIcon size={21} weight="duotone" aria-hidden="true" />
      </button>
      <div ref={supportPopover} id="dashboard-support" popover="auto" className={`${styles.supportPopover} ${styles.helpPopover}`} data-home-native-scroll role="group" aria-label="Support options">
        <button type="button" onClick={() => { supportPopover.current.hidePopover(); onOrbit(); }}>
          <FilmStripIcon size={17} aria-hidden="true" /> DesaynClaw Orbit
        </button>
        <button type="button" onClick={() => { supportPopover.current.hidePopover(); onTutorial(); }}>
          <PlayCircleIcon size={17} aria-hidden="true" /> Watch tutorial
        </button>
        <a href="https://m.me/105884602605306" target="_blank" rel="noreferrer">
          <ChatCircleIcon size={17} aria-hidden="true" /> Contact support
        </a>
        <a href="mailto:support@desaynclaw.com">
          <EnvelopeSimpleIcon size={17} aria-hidden="true" /> support@desaynclaw.com
        </a>
      </div>

      <div className={styles.mainColumn}>
      <div className={styles.content}>
        <header className={styles.header}>
          <h1>Projects</h1>
          <p className="recent-privacy-note">
            <ShieldCheckIcon size={16} solarVariant="duotone" aria-hidden="true" />
            <span>Private projects · Auto-delete after 3 days <Link href="/privacy">Privacy policy</Link></span>
          </p>
          {!announcementDismissed && (
            <aside className={styles.announcement} aria-label="PSD export announcement">
              <span className={styles.announcementLabel}>
                <MegaphoneSimpleIcon size={14} weight="duotone" aria-hidden="true" /> Update
              </span>
              <strong className={styles.announcementTitle}>
                <Image src="/brand-logos/adobe-photoshop.svg" alt="" width={18} height={18} /> Export garment SVGs as PSD
              </strong>
              <button type="button" className={styles.announcementClose} aria-label="Dismiss announcement" onClick={() => {
                setAnnouncementDismissed(true);
                try { localStorage.setItem(announcementKey, "1"); } catch {}
              }}>
                <XIcon size={15} aria-hidden="true" />
              </button>
            </aside>
          )}
          <div className={styles.headerActions}>
            <DashboardNotifications
              key={user.id}
              userId={user.id}
              projects={activeProjects}
              expiryReview={expiryReview}
              loading={projectManager.isLoadingProjects}
              incomplete={projectManager.projectListErrors?.length > 0}
              now={now}
              onRefresh={setNow}
              onSelect={nextFilter => {
                setQuery("");
                setFilter(nextFilter);
                projectScroll.current?.scrollTo({ top: 0 });
              }}
            />
            <button
              className={`${styles.balance} home-credit-pill`}
              type="button"
              onClick={onTopUp}
              aria-label={`${balance === "—" ? "Claw balance unavailable" : `${credits} Claws available`}${unreadReferralRewards > 0 ? `. ${unreadReferralRewards} new referral reward${unreadReferralRewards === 1 ? "" : "s"}` : ". Add more Claws"}`}
            >
              <Image src="/new-logo/claw-credit-v2.svg" alt="" width={16} height={16} unoptimized />
              <strong>{balance}</strong> <span>Claws</span>
              {unreadReferralRewards > 0 && <span className={styles.reward} aria-hidden="true">+{unreadReferralRewards}</span>}
            </button>
          </div>
        </header>

        <div className={styles.toolbar}>
          <div className={`${styles.actions} hero-action-bar`}>
            <button className={styles.primary} type="button" onClick={onNewProject} disabled={isUploading}>
              <PlusIcon size={18} weight="bold" aria-hidden="true" /> New Project
            </button>
            <div
              {...uploadDropZone}
              className={styles.dropTarget}
              role="region"
              aria-label="Upload files"
            >
              <button className={styles.secondary} type="button" onClick={onUpload} disabled={isUploading} title="Browse or drop an image">
                <UploadSimpleIcon size={18} solarVariant="duotone" aria-hidden="true" /> Upload image
              </button>
            </div>
            <button className={styles.secondary} type="button" onClick={onDesignExtract} disabled={isUploading || !designExtractEnabled}>
              <StackIcon size={18} solarVariant="duotone" aria-hidden="true" /> Design Extract
            </button>
          </div>
          <div className={styles.search}>
            <MagnifyingGlassIcon size={18} aria-hidden="true" />
            <input
              ref={searchInput}
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              aria-label="Search recent projects"
              aria-keyshortcuts="Control+k Meta+k"
              placeholder="Search projects"
              disabled={projectManager.isLoadingProjects && projects.length === 0}
            />
            <kbd ref={shortcutHint} aria-hidden="true">Ctrl K</kbd>
          </div>
        </div>

        {uploadRecovery && !isUploading && (
          <div className={styles.uploadRecovery}>
            <p role="status">{uploadRecovery.message}</p>
            <button className={styles.secondary} type="button" onClick={uploadRecovery.onRetry}
              disabled={uploadRecovery.retrySeconds > 0}>
              {uploadRecovery.retrySeconds > 0 ? `Try again in ${uploadRecovery.retrySeconds}s` : uploadRecovery.retryLabel}
            </button>
            <button className={styles.announcementClose} type="button" onClick={uploadRecovery.onDismiss}
              aria-label="Dismiss upload message">
              <XIcon size={15} aria-hidden="true" />
            </button>
          </div>
        )}

          <form id="create-project-folder" ref={createFolderPopover} popover="auto" data-home-native-scroll
            className={styles.createFolderForm} aria-labelledby="create-folder-title" onSubmit={createFolder}
            onToggle={event => { if (event.newState === "closed") setFolderName(""); }}>
            <label id="create-folder-title" htmlFor="new-project-folder-name">Create folder</label>
            <input id="new-project-folder-name" aria-label="Folder name" placeholder="Folder name" value={folderName}
              onChange={event => setFolderName(event.target.value)} maxLength={48} required autoFocus />
            <button className={styles.secondary} type="submit" disabled={!folderName.trim()}>Create</button>
            <button className={styles.secondary} type="button" onClick={closeCreateFolder}>Cancel</button>
          </form>
        <RecentProjects
          {...projectManager}
          expiryReview={expiryReview}
          driveStatus={driveStatus}
          returnPosition={initialPosition}
          onRestorePosition={onRestorePosition}
          scrollContainer={projectScroll}
          allProjectsRef={allProjects}
          onNavigate={(project, workspace, position) => projectManager.onNavigate(project, workspace, {
            ...position,
            filter,
            query,
            scrollTop: projectScroll.current?.scrollTop ?? 0,
            pageScroll: window.scrollY,
          })}
          recentProjects={projects}
          filter={filter}
          filterLabel={filter === "trash" ? "Trash" : activeFolder?.name || workspaceFilter?.label}
          activeFolder={activeFolder}
          folders={folders}
          hasTrashedProjects={trashedIds.length > 0}
          onSetTrashed={setTrashed}
          onRestoreAll={() => saveTrash([])}
          favoriteIds={favoriteIds}
          onToggleFavorite={toggleFavorite}
          onMoveToFolder={moveToFolder}
          onFilter={setFilter}
          searchQuery={query}
          onSearch={setQuery}
          onFocusSearch={focusProjectSearch}
          now={now}
        />
      </div>
      </div>
      <dialog ref={folderDialog} className={styles.dialog} aria-labelledby="all-folders-title" data-home-native-scroll
        onClose={() => { setEditingFolder(null); setDeletingFolder(null); }}>
        <header className={styles.dialogHeader}>
          <h2 id="all-folders-title">All folders</h2>
          <button type="button" className={styles.close} aria-label="Close folders" onClick={() => folderDialog.current.close()}>{solarIconsEnabled ? <XIcon size={16} /> : "×"}</button>
        </header>
        <p className={styles.trashNote}>Folders expire 3 days after creation. Projects keep their own expiry dates.</p>
        <div className={styles.folderList}>
          {folders.map(folder => (
            <div key={folder.id} className={styles.folderEntry}>
              {editingFolder?.id === folder.id && !editingFolder.inline ? (
                <form className={styles.folderForm} onSubmit={event => renameFolder(event, folder.id)}>
                  <input aria-label="New folder name" value={folderDraft} onChange={event => setFolderDraft(event.target.value)} maxLength={48} required autoFocus />
                  {folderError && <p className={styles.folderError} role="alert">{folderError}</p>}
                  <button className={styles.secondary} type="submit">Save name</button>
                  <button className={styles.secondary} type="button" onClick={() => finishFolderAction(editingFolder, "rename")}>Cancel</button>
                </form>
              ) : deletingFolder?.id === folder.id && !deletingFolder.inline ? (
                renderFolderDelete(folder)
              ) : (
                <>
                  <button className={styles.folderOpen} type="button" onClick={() => { selectFolder(folder.id); folderDialog.current.close(); }}>
                    <FolderSimpleIcon size={18} weight="duotone" aria-hidden="true" />
                    <span className={styles.folderName}>{folder.name}</span>
                  </button>
                  <button id={`folder-rename-${folder.id}`} className={styles.close} type="button" aria-label={`Rename ${folder.name}`} title="Rename folder" onClick={() => manageFolder(folder, "rename")}><PencilSimpleIcon size={16} weight="duotone" aria-hidden="true" /></button>
                  <button id={`folder-delete-${folder.id}`} className={styles.close} type="button" aria-label={`Delete ${folder.name}`} title="Delete folder" onClick={() => manageFolder(folder, "delete")}><TrashIcon size={16} weight="duotone" aria-hidden="true" /></button>
                  <time className={styles.folderExpiry} dateTime={new Date(folder.expiresAt).toISOString()}>
                    Expires {folderDate.format(folder.expiresAt)}
                  </time>
                </>
              )}
            </div>
          ))}
          {!folders.length && <p className={styles.trashNote}>No active folders.</p>}
        </div>
      </dialog>
    </section>
  );
}
