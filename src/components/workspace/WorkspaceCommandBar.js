"use client";

import { memo } from "react";
import { ColumnsIcon as Columns2, PaletteIcon as Palette, ScissorsIcon as Scissors } from "@/components/icons";

const WorkspaceCommandBar = memo(function WorkspaceCommandBar({
  activeTool,
  isBusy,
  hasProject,
  hasSvg,
  canCompare,
  onSelectTool,
  onOpenCrop,
  onOpenCompare,
  onOpenPalettePreview,
}) {
  const openTool = (tool, handler) => {
    onSelectTool?.(tool);
    handler?.();
  };

  return (
    <div className="workspace-command-bar">
      <div className="workspace-command-group">
        <span className="workspace-command-label">Edit</span>
        <div className="workspace-command-btns">
        <button
          className={`workspace-command-btn is-accent ${activeTool === "crop" ? "is-active" : ""}`}
          onClick={() => openTool("crop", onOpenCrop)}
          disabled={!hasProject || isBusy || !onOpenCrop}
          aria-label="Crop"
          title="Crop artwork"
        >
          <Scissors solarVariant="duotone" size={13} />
          <span>Crop</span>
        </button>
        </div>
      </div>

      <div className="workspace-command-group">
        <span className="workspace-command-label">View</span>
        <div className="workspace-command-btns">
        <button
          className="workspace-command-btn"
          onClick={onOpenCompare}
          disabled={!canCompare || isBusy}
          aria-label="Compare"
          title="Compare before and after"
        >
          <Columns2 solarVariant="duotone" size={13} />
          <span>Compare</span>
        </button>
        <button
          className="workspace-command-btn"
          onClick={onOpenPalettePreview}
          disabled={!hasSvg}
          aria-label="Palette"
          title="Open Palette Studio"
        >
          <Palette solarVariant="duotone" size={13} />
          <span>Palette</span>
        </button>
        </div>
      </div>

      <div className="workspace-command-spacer" />
    </div>
  );
});

export default WorkspaceCommandBar;
