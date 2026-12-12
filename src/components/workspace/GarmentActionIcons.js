import { ColumnsIcon, FileZipIcon, PaletteIcon, solarIconsEnabled } from "@/components/icons";

export function ArchiveMark() {
  if (solarIconsEnabled) return <FileZipIcon size={17} solarVariant="duotone" aria-hidden="true" />;
  return <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="2" y="3" width="20" height="6" rx="2" fill="#B16CCB" />
    <rect x="2" y="9" width="20" height="6" rx="2" fill="#609CE6" />
    <rect x="2" y="15" width="20" height="6" rx="2" fill="#6AB993" />
    <path d="M5 7h14M5 13h14M5 19h14" stroke="#F4F4F1" strokeOpacity=".55" />
    <rect x="10" y="2" width="4" height="20" rx="1" fill="#C89459" />
    <rect x="9" y="10" width="6" height="4" rx="1" fill="#F3C487" stroke="#653F24" />
  </svg>;
}

export function PaletteMark() {
  if (solarIconsEnabled) return <PaletteIcon size={17} solarVariant="duotone" aria-hidden="true" />;
  return <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 2a10 10 0 0 0 0 20h1a2.5 2.5 0 0 0 1.9-4.1 1.35 1.35 0 0 1 1-2.2H18a4 4 0 0 0 4-4C22 6.4 17.5 2 12 2Z" fill="#EAD9C4" />
    <circle cx="6.5" cy="11.7" r="1.8" fill="#DE767E" />
    <circle cx="9.5" cy="7" r="1.8" fill="#A66BCB" />
    <circle cx="15" cy="7" r="1.8" fill="#5598D8" />
    <circle cx="18.1" cy="11" r="1.8" fill="#419E7A" />
    <circle cx="9" cy="17" r="1.4" fill="#554D49" />
  </svg>;
}

export function CompareMark() {
  if (solarIconsEnabled) return <ColumnsIcon size={17} solarVariant="duotone" aria-hidden="true" />;
  return <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="2" y="4" width="20" height="16" rx="3" fill="#72B4EA" />
    <path d="M12 4h7a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-7Z" fill="#B395E5" />
    <path d="m4 16 4-5 4 5 4-5 4 5v2H4Z" fill="#F4F4F1" opacity=".7" />
    <path d="M12 4v16" stroke="#182239" strokeWidth="1.5" />
    <circle cx="12" cy="12" r="2.2" fill="#F4F4F1" stroke="#182239" />
  </svg>;
}
