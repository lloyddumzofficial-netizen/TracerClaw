import { defaultDescription, siteName } from "@/lib/siteMetadata";

export default function manifest() {
  return {
    name: siteName,
    short_name: siteName,
    description: defaultDescription,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#050505",
    theme_color: "#050505",
    icons: [
      {
        src: "/new-logo/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/new-logo/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
