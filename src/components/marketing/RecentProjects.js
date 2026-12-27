"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  BezierCurveIcon,
  CaretDownIcon,
  CheckIcon,
  ClockIcon,
  CornersOutIcon,
  DotsThreeVerticalIcon,
  EyeIcon,
  FoldersIcon,
  GridFourIcon,
  ImageIcon,
  ListBulletsIcon,
  LinkSimpleIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  SelectionSlashIcon,
  SquaresFourIcon,
  StackSimpleIcon,
  StarIcon,
  TShirtIcon,
  TrashIcon,
  UploadSimpleIcon,
  XIcon,
} from "@/components/icons";
import { getProjectWorkspacePath } from "@/lib/projectNavigation";
import { designRequest } from "@/features/design-extract/projectClient";
import styles from "./ProjectDashboard.module.css";
import ProjectPreview from "./ProjectPreview";
import ExpirationProtection from "./ExpirationProtection";

// The library and sidebar share the same names and symbols.
export const WORKSPACE_FILTERS = [
  { id: "mockup", label: "Garment Extract", icon: TShirtIcon },
  { id: "design_extract", label: "Design Extract", icon: StackSimpleIcon },
  { id: "logo", label: "Logo Vectorizer", icon: BezierCurveIcon },
  { id: "pattern", label: "Pattern Rebuilder", icon: SquaresFourIcon },
  { id: "bg_remover", label: "Background Remover", icon: SelectionSlashIcon },
  { id: "upscale", label: "Image Upscale", icon: ImageIcon },
];
const PROJECT_TOOLS = new Map(WORKSPACE_FILTERS.map(tool => [tool.id, tool]));
PROJECT_TOOLS.set("garment_pair", { label: "Garment Extract · Front + Back", icon: TShirtIcon });
PROJECT_TOOLS.set("design_refined", { label: "Design Refined", icon: StackSimpleIcon });

const LIBRARY_FILTERS = [
  { id: "", label: "All", icon: FoldersIcon },
  { id: "expiring", label: "Expiring soon", icon: ClockIcon },
  { id: "uploads", label: "Uploads", icon: UploadSimpleIcon },
  { id: "favorites", label: "Favorites", icon: StarIcon },
];

const DAY_MS = 24 * 60 * 60 * 1000;
const SKELETON_COUNT = 6;
const PROJECT_MENU_WIDTH = 232;
const expiryDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const createdDate = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const expiryDetails = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

function revealProjectMenu(menu) {
  if (!menu) return;
  // The menu belongs to the card for keyboard navigation, but must never
  // extend the scrollable area or move the grid to bring itself into view.
  const trigger = menu.previousElementSibling;
  const region = trigger.closest("dialog, [data-project-scroll]");
  const bounds = region.getBoundingClientRect();
  const anchor = trigger.getBoundingClientRect();
  const viewport = document.documentElement;
  const inset = 12;
  const gap = 6;
  const regionLeft = bounds.left + region.clientLeft;
  const left = Math.max(inset, regionLeft);
  const right = Math.min(viewport.clientWidth - inset, regionLeft + region.clientWidth);
  const width = Math.min(PROJECT_MENU_WIDTH, right - left);
  const start = anchor.left + width <= right ? anchor.left : anchor.right - width;
  menu.style.width = `${width}px`;
  menu.style.left = `${Math.max(left, Math.min(start, right - width))}px`;
  menu.showPopover?.();

  const inDialog = region.tagName === "DIALOG";
  const top = inDialog ? Math.max(0, bounds.top) : 0;
  const bottom = inDialog ? Math.min(viewport.clientHeight, bounds.bottom) : viewport.clientHeight;
  const below = bottom - anchor.bottom - gap - inset;
  const above = anchor.top - top - gap - inset;
  const flip = menu.offsetHeight > below && above > below;
  menu.style.top = flip ? "auto" : `${anchor.bottom + gap}px`;
  menu.style.bottom = flip ? `${viewport.clientHeight - anchor.top + gap}px` : "auto";
  menu.style.setProperty("--menu-room", `${flip ? above : below}px`);
}

export function getExpiry(project) {
  return project.expires_at ? Date.parse(project.expires_at) : Date.parse(project.created_at) + 3 * DAY_MS;
}

export function isProjectExpiringSoon(project, now) {
  const remaining = getExpiry(project) - now;
  return remaining > 0 && remaining <= 2 * DAY_MS;
}

export function getProjectTool(project) {
  if (project.garment_pair_role === "pair" || project.pairDraft) return PROJECT_TOOLS.get("garment_pair");
  if (project.workspaceMode === "refine") return PROJECT_TOOLS.get("design_refined");
  return PROJECT_TOOLS.get(project.trace_type);
}

function isCropDraft(project) {
  if (project.pairDraft) return true;
  return ["mockup", "logo", "pattern"].includes(project.trace_type) &&
    !project.garment_pair_role && Boolean(project.original_image_url) &&
    !project.credit_deducted && !project.refunded && !project.failed_at && !project.failed_step &&
    !project.generated_image_url && !project.upscaled_image_url && !project.svg_url;
}

export function isProjectUpload(project) {
  return Boolean(project.original_image_url || project.pairDraft);
}

function matchesFilter(project, filter, now) {
  if (!filter || filter === "trash") return true;
  if (filter === "expiring") return isProjectExpiringSoon(project, now);
  if (filter === "uploads") return isProjectUpload(project);
  if (filter === "mockup" && project.garment_pair_role === "pair") return true;
  return project.trace_type === filter;
}

function ProjectExpiry({ project, now }) {
  const expiresAt = getExpiry(project);
  if (!Number.isFinite(expiresAt)) return null;

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dayAfter = new Date(today);
  dayAfter.setDate(dayAfter.getDate() + 2);
  const expiresToday = expiresAt >= now && expiresAt < tomorrow;
  const label = expiresToday ? "Expires today"
    : expiresAt >= tomorrow && expiresAt < dayAfter ? "Expires tomorrow"
    : `Expires ${expiryDate.format(expiresAt)}`;

  return (
    <time className={`recent-project-expiry ${styles.expiry}`} dateTime={new Date(expiresAt).toISOString()}
      data-today={expiresToday}
      title={`Expires ${expiryDetails.format(expiresAt)} (local time)`}>
      <ClockIcon size={13} aria-hidden="true" /> {label}
    </time>
  );
}

function isPublicArtwork(url, publicArtworkBase) {
  if (!publicArtworkBase) return false;
  try {
    const base = new URL(publicArtworkBase);
    const artwork = new URL(url);
    const prefix = base.pathname.replace(/\/$/, "");
    return artwork.protocol === "https:" && artwork.origin === base.origin &&
      !artwork.username && !artwork.password && artwork.pathname.startsWith(`${prefix}/`);
  } catch {
    return false;
  }
}

function ThumbnailImage({ initialSrc, recover }) {
  const [src, setSrc] = useState(initialSrc);
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const recovering = useRef(false);

  async function handleError() {
    setSrc(null);
    setLoaded(false);
    if (!recover || recovering.current) {
      setUnavailable(true);
      return;
    }
    recovering.current = true;
    try {
      const nextSrc = await recover();
      if (nextSrc && nextSrc !== src) {
        setSrc(nextSrc);
        return;
      }
    } catch {
      // Keep the project accessible when its preview cannot be recovered.
    }
    setUnavailable(true);
  }

  return (
    <>
      {!loaded && (
        <span className={styles.thumbnailFallback} aria-hidden="true">
          <FoldersIcon size={25} />
          {unavailable && <span>Preview unavailable</span>}
        </span>
      )}
      {src && (
        <Image
          key={src}
          src={src}
          alt=""
          fill
          unoptimized
          sizes="(max-width: 700px) 45vw, 280px"
          referrerPolicy="no-referrer"
          data-preview-loaded={loaded}
          onLoad={() => setLoaded(true)}
          onError={handleError}
        />
      )}
    </>
  );
}

function DraftCropThumbnail({ crop }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    const objectUrl = URL.createObjectURL(crop);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [crop]);
  return <ThumbnailImage key={url} initialSrc={url} />;
}

function ProjectThumbnail({ project, publicArtworkBase }) {
  if (project.pairDraft) return <DraftCropThumbnail crop={project.crops.front} />;
  const original = project.original_image_url;
  if (typeof original !== "string" || !original.trim()) {
    return <FoldersIcon size={25} aria-hidden="true" />;
  }

  if (project.trace_type === "design_extract") {
    const preview = project.thumbnail_url || original;
    return (
      <ThumbnailImage
        key={preview}
        initialSrc={preview}
        recover={async () => {
          const { thumbnailUrl } = await designRequest(`/${encodeURIComponent(project.id)}?scope=thumbnail`);
          return thumbnailUrl;
        }}
      />
    );
  }

  const proxySrc = `/api/proxy?url=${encodeURIComponent(original)}`;
  const isPublic = isPublicArtwork(original, publicArtworkBase);
  return (
    <ThumbnailImage
      key={original}
      initialSrc={isPublic ? original : proxySrc}
      recover={isPublic ? () => proxySrc : undefined}
    />
  );
}

export default function RecentProjects({
  driveStatus,
  expiryReview,
  isLoadingProjects,
  projectListErrors = [],
  onRetryProjects,
  recentProjects,
  publicArtworkBase,
  filter,
  filterLabel,
  activeFolder,
  folders,
  onMoveToFolder,
  hasTrashedProjects,
  onSetTrashed,
  onRestoreAll,
  favoriteIds,
  onToggleFavorite,
  onFilter,
  searchQuery,
  onSearch,
  onFocusSearch,
  now,
  editingId,
  editValue,
  setEditValue,
  renameSaving,
  renameError,
  openMenuId,
  setOpenMenuId,
  onNavigate,
  returnPosition,
  onRestorePosition,
  scrollContainer,
  onPrefetch,
  onStartEditing,
  onCancelEditing,
  onSaveRename,
  onConfirmDelete,
}) {
  const [view, setView] = useState(returnPosition?.view ?? "grid");
  const [previewId, setPreviewId] = useState(null);
  const preview = previewId && recentProjects.find(item => item.id === previewId);
  const [expanded, setExpanded] = useState(Boolean(returnPosition?.inDialog));
  const restoredPosition = useRef(false);
  const [copyFeedback, setCopyFeedback] = useState(null);
  const [moveFailure, setMoveFailure] = useState(null);
  const [moveMessage, setMoveMessage] = useState("");
  const [undoProject, setUndoProject] = useState(null);
  const projectsDialog = useRef(null);
  const library = useRef(null);
  const editOrigin = useRef(null);
  const dialogSearch = useRef(null);
  const undoButton = useRef(null);

  useEffect(() => {
    function previewOnSpace(event) {
      if (event.code !== "Space" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const scope = expanded ? projectsDialog.current : library.current;
      if (!scope || document.querySelector("dialog[open]:not(#all-projects-dialog)")) return;
      if (CSS.supports("selector(:popover-open)") && document.querySelector(":popover-open")) return;
      const target = event.target;
      const card = target === document.body || target === scope || target === scrollContainer.current
        ? scope.querySelector("article:hover")
        : target.classList?.contains(styles.openCard) ? target.closest("article") : null;
      const previewButton = card?.querySelector("[data-preview-trigger]");
      if (!previewButton || !scope.contains(card)) return;
      event.preventDefault();
      if (!event.repeat) previewButton.click();
    }
    document.addEventListener("keydown", previewOnSpace);
    return () => document.removeEventListener("keydown", previewOnSpace);
  }, [expanded, scrollContainer]);

  const focusProjectControl = useCallback((id, inDialog, selector) => {
    const scope = inDialog ? projectsDialog.current : library.current;
    if (inDialog && !scope?.open) return;
    const trigger = scope?.querySelector(`[data-project-id="${CSS.escape(id)}"] ${selector}`);
    if (trigger) trigger.focus({ preventScroll: true });
    else if (inDialog) dialogSearch.current?.focus({ preventScroll: true });
    else onFocusSearch();
  }, [onFocusSearch]);
  const focusProjectActions = useCallback((id, inDialog) => {
    focusProjectControl(id, inDialog, `.${styles.projectMenu} button`);
  }, [focusProjectControl]);

  useEffect(() => {
    if (editingId || !editOrigin.current) return;
    const { id, inDialog } = editOrigin.current;
    editOrigin.current = null;
    focusProjectActions(id, inDialog);
  }, [editingId, focusProjectActions]);

  useEffect(() => {
    if (!openMenuId) return;
    function closeOnOutsideClick(event) {
      if (!event.target.closest?.(`.${styles.projectMenu}`)) setOpenMenuId(null);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    const region = expanded ? projectsDialog.current : scrollContainer.current;
    const close = () => setOpenMenuId(null);
    function closeOnScroll(event) {
      if (event.target.contains?.(region)) close();
    }
    window.addEventListener("resize", close);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [openMenuId, setOpenMenuId, expanded, scrollContainer]);
  const incomplete = projectListErrors.length > 0;
  const knownEmpty = activeFolder ? !activeFolder.projectIds.length
    : filter === "favorites" ? !favoriteIds.length
      : filter === "trash" && !hasTrashedProjects;
  const viewIncomplete = incomplete && !knownEmpty;
  const loading = isLoadingProjects && recentProjects.length === 0 && !knownEmpty;
  const term = searchQuery.trim().toLowerCase();
  const allMatches = recentProjects.filter(project =>
    `${project.name || "Untitled Design"} ${getProjectTool(project)?.label || ""}`.toLowerCase().includes(term));
  const filtered = allMatches.filter(project => activeFolder
    ? activeFolder.projectIds.includes(project.id)
    : filter === "favorites" ? favoriteIds.includes(project.id) : matchesFilter(project, filter, now));
  if (filter === "expiring") filtered.sort((first, second) => getExpiry(first) - getExpiry(second));
  const title = filterLabel || LIBRARY_FILTERS.find(item => item.id && item.id === filter)?.label || "Recent projects";

  useLayoutEffect(() => {
    if (!returnPosition || restoredPosition.current) return;
    const dialog = projectsDialog.current;
    const cardSelector = `[data-project-id="${CSS.escape(returnPosition.projectId)}"] .${styles.openCard}`;
    const scope = returnPosition.inDialog ? dialog : library.current;
    const card = scope?.querySelector(cardSelector);
    if (!card && isLoadingProjects) return;

    // Restore after the router applies its own scroll position for the page.
    const frame = requestAnimationFrame(() => {
      restoredPosition.current = true;
      if (returnPosition.inDialog) {
        if (card && !dialog.open) dialog.showModal();
        if (!card) setExpanded(false);
      }
      scrollContainer.current?.scrollTo({ top: returnPosition.scrollTop, behavior: "instant" });
      window.scrollTo({ top: returnPosition.pageScroll, behavior: "instant" });
      if (dialog.open) dialog.scrollTo({ top: returnPosition.dialogScroll, behavior: "instant" });
      if (card) card.focus({ preventScroll: true });
      else onFocusSearch();
      onRestorePosition(returnPosition);
    });
    return () => cancelAnimationFrame(frame);
  }, [returnPosition, isLoadingProjects, expanded, recentProjects, onFocusSearch, onRestorePosition, scrollContainer]);

  function openProject(project, inDialog) {
    const dialogScroll = inDialog ? projectsDialog.current.scrollTop : 0;
    onNavigate(project, getProjectTool(project)?.label || "Project", { view, inDialog, dialogScroll });
    if (projectsDialog.current?.open) projectsDialog.current.close();
  }

  function showPreview(project) {
    setOpenMenuId(null);
    setPreviewId(project.id);
  }

  function toggleProjectMenu(projectId) {
    if (openMenuId === projectId) {
      setOpenMenuId(null);
      return;
    }
    setCopyFeedback(null);
    setOpenMenuId(projectId);
  }

  async function copyProjectLink(project) {
    try {
      const url = new URL(getProjectWorkspacePath(project), window.location.origin);
      await navigator.clipboard.writeText(url.href);
      setCopyFeedback({ id: project.id, message: "Link copied" });
    } catch {
      setCopyFeedback({ id: project.id, message: "Could not copy link. Try again." });
    }
  }

  function moveProject(project, folderId, inDialog) {
    setMoveMessage("");
    const { error, folderName } = onMoveToFolder(project.id, folderId);
    if (error) {
      setMoveFailure({ projectId: project.id, folderId, error });
      return;
    }
    setMoveFailure(null);
    setMoveMessage(folderName ? `Moved to ${folderName}.` : "Removed from folder.");
    setOpenMenuId(null);
    requestAnimationFrame(() => focusProjectActions(project.id, inDialog));
  }

  function renderTrashUndo() {
    if (!undoProject) return null;
    return (
      <div className={styles.trashUndo}>
        <span role="status">Moved “{undoProject.project.name || "Untitled Design"}” to Trash.</span>
        <button ref={undoButton} type="button" className={styles.secondary} onClick={() => {
          const { project, filter, query, view } = undoProject;
          onSetTrashed(project.id, false);
          onFilter(filter);
          onSearch(query);
          setView(view);
          setUndoProject(null);
          requestAnimationFrame(() => focusProjectControl(project.id, expanded, `.${styles.openCard}`));
        }}>Undo</button>
        <button type="button" className={styles.close} aria-label="Dismiss Trash notice" onClick={() => setUndoProject(null)}>
          <XIcon size={16} aria-hidden="true" />
        </button>
      </div>
    );
  }

  function renderProjects(projects, inDialog = false) {
    const uncertain = inDialog ? incomplete : viewIncomplete;
    if (!projects.length && uncertain && !term) return null;
    if (!inDialog && !isLoadingProjects && !incomplete && !recentProjects.length && !term && !filter && !activeFolder) {
      return (
        <div className={styles.firstProject}>
          <div className={styles.firstProjectEmblem} aria-hidden="true" />
          <h3>No projects detected</h3>
          <p>Select <strong>New Project</strong> to choose a workspace and add your artwork.</p>
        </div>
      );
    }
    const emptyMessage = term ? (uncertain ? "No matches in loaded projects." : "No projects match your search.")
      : filter === "favorites" && !inDialog
      ? "Star a project to add it to Favorites."
      : filter === "trash" && !term ? "Trash is empty."
        : recentProjects.length ? "No projects match this view." : "Your projects will appear here after you add an image.";
    if (!projects.length) return (
      <div className={styles.empty}>
        <span><FoldersIcon size={24} aria-hidden="true" /> {emptyMessage}</span>
        {term && <button className={styles.secondary} type="button" onClick={() => {
          onSearch("");
          if (inDialog) dialogSearch.current?.focus({ preventScroll: true });
          else onFocusSearch();
        }}>Clear search</button>}
      </div>
    );

    return (
      <div className={`recent-grid ${styles.projects}`} data-view={view}>
        {projects.map(project => {
          const name = project.name || "Untitled Design";
          const nameId = `dashboard-${inDialog ? "all" : "recent"}-${project.id}-name`;
          const tool = getProjectTool(project);
          const isActiveLayer = expanded === inDialog;
          const editing = isActiveLayer && editingId === project.id;
          const menuOpen = isActiveLayer && openMenuId === project.id;
          const artwork = (
            <span className={`recent-thumb ${styles.thumbnail}`} data-fit={project.trace_type === "logo" ? "contain" : undefined}>
              <ProjectThumbnail project={project} publicArtworkBase={publicArtworkBase} />
              {isCropDraft(project) && (
                <span className={styles.draftBadge}><PencilSimpleIcon size={12} aria-hidden="true" />Draft</span>
              )}
            </span>
          );

          const details = (
            <span className={`recent-info ${styles.details}`}>
              <span className={styles.projectName}>
                <strong id={nameId} className="recent-name" title={name}>{name}</strong>
              </span>
              {tool && (
                <span className={`recent-tool-label ${styles.projectTool}`} title={tool.label}>
                  <tool.icon size={14} solarVariant="duotone" aria-hidden="true" />
                  <span>{tool.label}</span>
                </span>
              )}
              {Number.isFinite(Date.parse(project.created_at)) && (
                <time className={`recent-project-created ${styles.created}`} dateTime={project.created_at}>
                  Date created: {createdDate.format(new Date(project.created_at))}
                </time>
              )}
              <ProjectExpiry project={project} now={now} />
            </span>
          );

          return (
            <article className={`recent-card ${styles.card}`} key={project.id} data-project-id={project.id} data-menu-open={menuOpen} data-can-favorite={filter !== "trash"}>
              {editing ? (
                <div className={styles.openCard}>
                  {artwork}
                  <div className={styles.renameArea}>
                    <div className={styles.renamePlaceholder} aria-hidden="true">{details}</div>
                    <form className={`${styles.details} ${styles.renameForm}`} aria-busy={renameSaving}
                      onKeyDown={event => {
                        if (event.key !== "Escape" || renameSaving) return;
                        event.preventDefault();
                        onCancelEditing(event);
                      }} onSubmit={event => {
                      event.preventDefault();
                      onSaveRename(event, project.id);
                    }}>
                      <label className={styles.screenReader} htmlFor="dashboard-project-name">Project name</label>
                      <input id="dashboard-project-name" value={editValue} onChange={event => setEditValue(event.target.value)}
                        readOnly={renameSaving} aria-invalid={Boolean(renameError)} aria-describedby={renameError ? "dashboard-project-name-error" : undefined} autoFocus required />
                      {renameError && <p id="dashboard-project-name-error" className={styles.folderError} role="alert">{renameError}</p>}
                      <div>
                        <button className={styles.secondary} type="submit" disabled={renameSaving || !editValue.trim()}>
                          <CheckIcon size={15} aria-hidden="true" /> {renameSaving ? "Saving…" : renameError ? "Retry" : "Save"}
                        </button>
                        <button className={styles.secondary} type="button" onClick={onCancelEditing} disabled={renameSaving}>Cancel</button>
                      </div>
                    </form>
                  </div>
                </div>
              ) : (
                <>
                  <button className={styles.openCard} type="button" aria-keyshortcuts={filter !== "trash" ? "Space" : undefined} onClick={() => openProject(project, inDialog)} onMouseEnter={() => onPrefetch?.(project)} onFocus={() => onPrefetch?.(project)}>
                    {artwork}
                    {details}
                  </button>
                  {filter !== "trash" && <button type="button" className={styles.previewTrigger} data-preview-trigger
                    aria-label="Preview project" aria-describedby={nameId} title="Preview project (Space)" onClick={() => showPreview(project)}>
                    <EyeIcon size={17} />
                  </button>}
                  {filter !== "trash" && (
                    <button className={`${styles.menuTrigger} ${styles.favoriteTrigger}`} type="button" aria-label="Favorite project" aria-describedby={nameId}
                      aria-pressed={favoriteIds.includes(project.id)} onClick={() => onToggleFavorite(project.id)}>
                      <StarIcon size={16} weight={favoriteIds.includes(project.id) ? "fill" : "regular"} aria-hidden="true" />
                    </button>
                  )}
                  <div className={styles.projectMenu}
                    onClick={event => event.stopPropagation()}
                    onKeyDown={event => {
                      if (event.key !== "Escape" || !menuOpen) return;
                      event.preventDefault();
                      event.stopPropagation();
                      setOpenMenuId(null);
                      event.currentTarget.firstElementChild.focus({ preventScroll: true });
                    }}>
                    <button className={`dots-btn ${styles.menuTrigger}`} type="button"
                      aria-label="Project actions" aria-describedby={nameId} aria-expanded={menuOpen}
                      onClick={() => toggleProjectMenu(project.id)}>
                      <DotsThreeVerticalIcon size={17} weight="bold" aria-hidden="true" />
                    </button>
                    {menuOpen && <div className={styles.menu} popover="manual" data-home-native-scroll
                      ref={revealProjectMenu}>
                      <div className={styles.projectMenuHeader}>
                        {filter !== "trash" && <button className={styles.menuPreview} type="button"
                          aria-label="Preview" title="Preview project" onClick={() => showPreview(project)}>
                          <EyeIcon size={17} />
                        </button>}
                        <strong>{name}</strong>
                        {Number.isFinite(Date.parse(project.created_at)) && (
                          <time dateTime={project.created_at}>Created {createdDate.format(new Date(project.created_at))}</time>
                        )}
                      </div>
                      {filter !== "trash" && <>
                        <button type="button" disabled={renameSaving} onClick={event => {
                          editOrigin.current = { id: project.id, inDialog };
                          onStartEditing(event, project);
                        }}><PencilSimpleIcon size={16} aria-hidden="true" /> Rename</button>
                        <button type="button" onClick={() => onToggleFavorite(project.id)}>
                          <StarIcon size={16} weight={favoriteIds.includes(project.id) ? "fill" : "regular"} aria-hidden="true" />
                          {favoriteIds.includes(project.id) ? "Remove from Favorites" : "Add to Favorites"}
                        </button>
                        {!project.pairDraft && <button type="button" onClick={() => copyProjectLink(project)}><LinkSimpleIcon size={16} aria-hidden="true" /> Copy link</button>}
                        <span className={styles.copyFeedback} role="status">{copyFeedback?.id === project.id ? copyFeedback.message : ""}</span>
                      </>}
                      {filter !== "trash" && folders.length > 0 && (
                        <div className={styles.folderField}>
                          <FoldersIcon size={16} aria-hidden="true" />
                          <select className={styles.folderSelect} aria-label="Move to folder"
                            value={moveFailure?.projectId === project.id && (!moveFailure.folderId || folders.some(folder => folder.id === moveFailure.folderId))
                              ? moveFailure.folderId
                              : folders.find(folder => folder.projectIds.includes(project.id))?.id || ""}
                            onChange={event => moveProject(project, event.target.value, inDialog)}>
                            <option value="">No folder</option>
                            {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
                          </select>
                          <CaretDownIcon size={13} aria-hidden="true" />
                        </div>
                      )}
                      {filter !== "trash" && moveFailure?.projectId === project.id && (
                        <>
                          <p className={styles.copyFeedback} role="alert">{moveFailure.error}</p>
                          {(!moveFailure.folderId || folders.some(folder => folder.id === moveFailure.folderId)) && (
                            <button type="button" onClick={() => moveProject(project, moveFailure.folderId, inDialog)}>
                              Retry move
                            </button>
                          )}
                        </>
                      )}
                      <div className={styles.projectMenuDivider} />
                      <button type="button" onClick={event => {
                        onSetTrashed(project.id, filter !== "trash");
                        if (filter !== "trash") setUndoProject({ project, filter, query: searchQuery, view });
                        else if (undoProject?.project.id === project.id) setUndoProject(null);
                        setOpenMenuId(null);
                        if (event.detail === 0) requestAnimationFrame(() => {
                          if (filter !== "trash") undoButton.current?.focus({ preventScroll: true });
                          else focusProjectActions(project.id, inDialog);
                        });
                      }}><TrashIcon size={15} aria-hidden="true" /> {filter === "trash" ? "Restore project" : "Move to Trash"}</button>
                      <button className={styles.delete} type="button" onClick={event => {
                        if (inDialog) projectsDialog.current.close();
                        setOpenMenuId(null);
                        onConfirmDelete(event, project);
                      }}><TrashIcon size={15} aria-hidden="true" /> {filter === "trash" ? "Delete permanently" : "Delete"}</button>
                    </div>}
                  </div>
                </>
              )}
            </article>
          );
        })}
      </div>
    );
  }

  return (
    <section ref={library} id="recent-projects" className={`recent-projects ${styles.library}`} aria-labelledby="recent-projects-title" aria-busy={loading}>
      {!expanded && <span className={styles.screenReader} role="status">{moveMessage}</span>}
      <div className={styles.libraryBar}>
        <div className={styles.libraryStart}>
          <div className={styles.libraryFilters} role="group" aria-label="Library filters">
            {LIBRARY_FILTERS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => onFilter(id)}>
                <Icon size={16} solarVariant={filter === id ? "duotone" : "linear"} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          <h2 id="recent-projects-title" className={filterLabel ? styles.toolContext : styles.screenReader}>{title}</h2>
        </div>
        <div className={styles.libraryEnd}>
          <div className={styles.librarySummary}>
            <ExpirationProtection drive={driveStatus} now={now} filter={filter} expiry={expiryReview}
              matches={term ? new Set(filtered.map(item => item.id)) : null}
              renderThumbnail={project => <ProjectThumbnail project={project} publicArtworkBase={publicArtworkBase} />}
              onOpen={project => openProject(project, false)} />
            <span className={styles.projectCount} aria-live="polite">
              {loading ? "Loading projects…" : viewIncomplete && !filtered.length ? "Projects unavailable" : `${filtered.length} ${filtered.length === 1 ? "project" : "projects"}`}
            </span>
            <button type="button" className={styles.viewAll} aria-haspopup="dialog" aria-controls="all-projects-dialog"
              aria-label="View all projects" title="View all projects" disabled={!recentProjects.length || filter === "trash"}
              onClick={() => {
                setOpenMenuId(null);
                setExpanded(true);
                projectsDialog.current.showModal();
              }}>
              <span>View all projects</span> <CornersOutIcon size={13} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.viewSwitch} role="group" aria-label="Project view">
            <button type="button" aria-pressed={view === "grid"} aria-label="Grid view" title="Grid view" onClick={() => setView("grid")}>
              <GridFourIcon size={17} solarVariant={view === "grid" ? "duotone" : "linear"} aria-hidden="true" />
            </button>
            <button type="button" aria-pressed={view === "list"} aria-label="List view" title="List view" onClick={() => setView("list")}>
              <ListBulletsIcon size={17} solarVariant={view === "list" ? "duotone" : "linear"} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      {!expanded && incomplete && (
        <div className={styles.uploadRecovery}>
          <p role="status">{recentProjects.length ? "Some projects couldn’t be refreshed." : "Couldn’t load your projects."}</p>
          <button className={styles.secondary} type="button" onClick={onRetryProjects} disabled={isLoadingProjects}>Retry projects</button>
        </div>
      )}
      {!expanded && renderTrashUndo()}
      {filter === "trash" && (
        <div className={styles.trashHeader}>
          <p className={styles.trashNote}>Trash is saved in this browser. Projects keep their original expiry dates.</p>
          {recentProjects.length > 0 && <button className={styles.secondary} type="button" onClick={() => {
            onRestoreAll();
            setUndoProject(null);
          }}>Restore all</button>}
        </div>
      )}
      <div ref={scrollContainer} className={styles.projectScroll} data-home-native-scroll data-project-scroll>
        {loading ? (
          <div className={`recent-grid ${styles.projects}`} data-view={view} aria-hidden="true">
            {Array.from({ length: SKELETON_COUNT }, (_, index) => (
              <div className={`recent-card skeleton-card ${styles.card}`} key={index}>
                <div className={styles.openCard}>
                  <span className={`recent-thumb ${styles.thumbnail}`} />
                  <span className={styles.details}>
                    <span className={styles.skeletonLine} />
                    <span className={styles.skeletonLine} />
                    <span className={styles.expiry}><span className={styles.skeletonLine} /></span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : renderProjects(filtered)}
      </div>

      <dialog id="all-projects-dialog" ref={projectsDialog} className={`${styles.dialog} ${styles.libraryDialog}`} data-home-native-scroll
        aria-labelledby="all-projects-title" onClose={event => { setExpanded(false); setOpenMenuId(null); onCancelEditing(event); }}>
        {expanded && <span className={styles.screenReader} role="status">{moveMessage}</span>}
        <header className={styles.dialogHeader}>
          <h2 id="all-projects-title">All Projects</h2>
          <div className={styles.search}>
            <MagnifyingGlassIcon size={16} aria-hidden="true" />
            <input ref={dialogSearch} type="search" aria-label="Search all projects" placeholder="Search projects" value={searchQuery} onChange={event => onSearch(event.target.value)} />
          </div>
          <button type="button" className={styles.close} onClick={() => projectsDialog.current.close()} aria-label="Close all projects" autoFocus>
            <XIcon size={17} aria-hidden="true" />
          </button>
        </header>
        {expanded && incomplete && (
          <div className={styles.uploadRecovery}>
            <p role="status">Some projects couldn’t be refreshed.</p>
            <button className={styles.secondary} type="button" onClick={onRetryProjects} disabled={isLoadingProjects}>Retry projects</button>
          </div>
        )}
        {expanded && renderTrashUndo()}
        {expanded && renderProjects(allMatches, true)}
      </dialog>
      {preview && <ProjectPreview key={preview.id} project={preview} tool={getProjectTool(preview)}
        expiry={Number.isFinite(getExpiry(preview)) ? expiryDetails.format(getExpiry(preview)) : null}
        onClose={() => {
          setPreviewId(null);
          requestAnimationFrame(() => focusProjectControl(preview.id, expanded, `.${styles.openCard}`));
        }}
        onOpen={() => { setPreviewId(null); openProject(preview, expanded); }} />}
    </section>
  );
}
