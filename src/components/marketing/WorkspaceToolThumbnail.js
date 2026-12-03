import styles from "./WorkspaceToolThumbnail.module.css";
import { GridFourIcon, ImageBrokenIcon, PenNibIcon, StackIcon, TShirtIcon } from "@phosphor-icons/react/ssr";

const toolIcons = {
  garment: TShirtIcon,
  logo: PenNibIcon,
  pattern: GridFourIcon,
  bg_remover: ImageBrokenIcon,
  design_extract: StackIcon,
};

export default function WorkspaceToolThumbnail({ tool, className = "" }) {
  const Icon = toolIcons[tool];
  if (!Icon) return null;
  return (
    <div
      className={`${styles.thumbnail} ${className}`}
      data-tool-thumbnail={tool}
      aria-hidden="true"
    >
      <Icon size={78} weight="duotone" />
    </div>
  );
}
