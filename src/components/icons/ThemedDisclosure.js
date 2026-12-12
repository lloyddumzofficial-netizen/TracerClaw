import { CaretRightIcon, solarIconsEnabled } from "./index";

export default function ThemedDisclosure({ children }) {
  return (
    <summary data-solar-disclosure={solarIconsEnabled || undefined}>
      {solarIconsEnabled && <CaretRightIcon size={14} aria-hidden="true" />}
      {children}
    </summary>
  );
}
