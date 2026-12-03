"use client";

import { memo } from "react";
import { ColumnsIcon as Columns2, PaletteIcon as Palette, ScissorsIcon as Scissors } from "@phosphor-icons/react/ssr";

const WorkspaceCommandBar = memo(function WorkspaceCommandBar({
  activeTool,
  isBusy,
  hasProject,
  hasSvg,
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
          title="Crop pattern region"
        >
          <Scissors size={13} />
          Crop
        </button>
        </div>
      </div>

      <div className="workspace-command-group">
        <span className="workspace-command-label">View</span>
        <div className="workspace-command-btns">
        <button
          className="workspace-command-btn"
          onClick={onOpenCompare}
          disabled={!hasSvg}
          title="Compare before and after"
        >
          <Columns2 size={13} />
          Compare
        </button>
        <button
          className="workspace-command-btn"
          onClick={onOpenPalettePreview}
          disabled={!hasSvg}
          title="Open Palette Studio"
        >
          <Palette size={13} />
          Palette
        </button>
        </div>
      </div>

      <div className="workspace-command-spacer" />
    </div>
  );
});

export default WorkspaceCommandBar;
