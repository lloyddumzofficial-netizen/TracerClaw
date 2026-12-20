import styles from "./WorkspaceToolThumbnail.module.css";
import { ArrowsOutSimpleIcon, GridFourIcon, ImageBrokenIcon, PenNibIcon, StackIcon, TShirtIcon } from "@/components/icons";

const toolIcons = {
  garment: TShirtIcon,
  upscale: ArrowsOutSimpleIcon,
  logo: PenNibIcon,
  pattern: GridFourIcon,
  bg_remover: ImageBrokenIcon,
  design_extract: StackIcon,
};

export default function WorkspaceToolThumbnail({ tool, className = "", children }) {
  const Icon = toolIcons[tool];
  if (!Icon) return null;
  return (
    <div
      className={`${styles.thumbnail} ${className}`}
      data-tool-thumbnail={tool}
      aria-hidden="true"
    >
      {children || <Icon size={78} weight="duotone" />}
    </div>
  );
}
