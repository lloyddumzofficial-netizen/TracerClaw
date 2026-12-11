import StartScreen from "./StartScreen";
import { isPublicDesignExtractEnabled } from "@/lib/designExtractReadiness";

export default function HomePage() {
  // Render the configured tool before the browser can refresh availability.
  return (
    <StartScreen
      initialDesignExtractAvailable={isPublicDesignExtractEnabled()}
      publicArtworkBase={process.env.CLOUDFLARE_PUBLIC_URL}
    />
  );
}
