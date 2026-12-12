const theme = process.env.NEXT_PUBLIC_ICON_THEME;

export const solarIconsEnabled = theme === "solar" || (!theme && process.env.NODE_ENV === "development");
