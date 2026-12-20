import { ArrowsOutSimpleIcon, GridFourIcon, ImageIcon, PenNibIcon, StackIcon, TShirtIcon } from "@/components/icons";
import LogoLoader from "@/components/ui/LogoLoader";
import styles from "./WorkspaceChooserIcon.module.css";

// Solar Bold Duotone artwork (480 Design, CC BY 4.0). Keep the extra
// illustration details in the chooser, where there is room to read them.
function Garment() {
  return (
    <>
      <TShirtIcon className={styles.shirt} size={24} weight="duotone" />
      <path d="M8.1 3.1c1.9 3.3 5.9 3.3 7.8 0M4 5.2l2.1 1.9M20 5.2l-2.1 1.9" stroke="#F4F4F1" strokeWidth=".55" />
      <g transform="translate(8 9)">
        <LogoLoader size={8} animated={false} decorative filled />
      </g>
    </>
  );
}

function Layers() {
  return (
    <>
      <StackIcon className={styles.layers} weight="duotone" size={24} />
      <path d="m6.5 7 5.5-2.2L17.5 7 12 9.2Z" stroke="#F4F4F1" strokeWidth=".45" />
      <path d="M6.5 7h0M12 4.8h0M17.5 7h0M12 9.2h0" stroke="#F4F4F1" strokeWidth="1.4" />
    </>
  );
}

function Vector() {
  return (
    <>
      <g transform="translate(11.3 10.6) rotate(42) translate(-12 -12)">
        <PenNibIcon className={styles.nib} weight="duotone" size={24} />
        <path d="M8 6.25h8" stroke="#FFD700" strokeWidth="1.65" />
      </g>
      <path d="M2.5 20.5C10 20.5 16 20 21.5 12" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1 19h3v3H1zm19-8.5h3v3h-3z" fill="#FFD700" stroke="currentColor" strokeWidth="1" />
    </>
  );
}

function Pattern() {
  return (
    <>
      <GridFourIcon className={styles.tiles} size={24} weight="duotone" />
      {[0, 90, 180, 270].map(angle => (
        <path key={angle} transform={`rotate(${angle} 12 12)`} fill={angle === 90 ? "#FFD700" : "#F4F4F1"}
          d="M3.5 3.5h6a6 6 0 0 1-6 6Z" />
      ))}
    </>
  );
}

function Cutout() {
  return (
    <>
      <path d="M12 2h3v3h-3zm6 1h2v2h-2zm-3 2h3v3h-3zm-3 3h3v3h-3zm6 0h4v3h-4zm-3 3h3v3h-3zm3 3h4v3h-4z"
        fill="#929591" opacity=".48" />
      <ImageIcon size={24} weight="duotone" className={styles.gallery} />
      <circle cx="8" cy="7.7" r="2.05" fill="#FFD700" />
      <path d="M12 2v20" stroke="#F4F4F1" strokeWidth=".85" />
    </>
  );
}

function Upscale() {
  return (
    <>
      <ArrowsOutSimpleIcon size={24} weight="duotone" />
      <rect x="8" y="8" width="8" height="8" rx="2" fill="#FFD700" stroke="#111315" strokeWidth="1.4" />
    </>
  );
}

const artwork = { garment: Garment, design_extract: Layers, upscale: Upscale, logo: Vector, pattern: Pattern, bg_remover: Cutout };

export default function WorkspaceChooserIcon({ tool }) {
  const Illustration = artwork[tool];
  if (!Illustration) return null;
  return (
    <svg data-chooser-icon={tool} width="90" height="90" viewBox="0 0 24 24" fill="none"
      strokeLinecap="round" strokeLinejoin="round" focusable="false" aria-hidden="true">
      <Illustration />
    </svg>
  );
}
