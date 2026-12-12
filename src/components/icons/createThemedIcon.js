import { Icon } from "@iconify/react/offline";
import { solarIconsEnabled } from "./iconTheme";

export function createThemedIcon(OriginalIcon, name, data, defaultVariant = "linear") {
  function ThemedIcon({ solarVariant, ...props }) {
    if (!solarIconsEnabled) return <OriginalIcon {...props} />;

    const { size = "1em", weight, mirrored, color, style, ...svgProps } = props;
    const variant = solarVariant ?? (
      weight === "duotone" || weight === "fill" ? "duotone" : defaultVariant
    );
    return (
      <Icon
        width={size}
        height={size}
        hFlip={mirrored}
        style={color ? { color, ...style } : style}
        data-solar-icon={`solar:${name}-${variant === "duotone" ? "bold-duotone" : "linear"}`}
        {...svgProps}
        icon={data[variant]}
      />
    );
  }

  ThemedIcon.displayName = `Solar(${name})`;
  return ThemedIcon;
}
