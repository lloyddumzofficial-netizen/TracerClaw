import { solarIconsEnabled } from "./iconTheme";

export default function ThemedSelect(props) {
  return <select {...props} data-solar-select={solarIconsEnabled || undefined} />;
}
