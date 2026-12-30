// Emergency AI-service pause, explicitly enabled with AI_MAINTENANCE_MODE=on.
export const MAINTENANCE_MESSAGE = "DesaynClaw is temporarily unavailable for maintenance. Please check back later. This request did not use any Claws.";

export function isMaintenanceEnabled() {
  return process.env.AI_MAINTENANCE_MODE === "on";
}

export function isMaintenancePage(path) {
  return path === "/" || /^\/(workspace|design-extract|garment-pair|upscale|bg-remover|mobile)(\/|$)/.test(path);
}

export function isPausedGeneration(path, method) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return false;
  return /^\/api\/(trace|trace-step3|garment-pair|upscale|remove-bg|crop|upload|upload-url|upload-direct|upload-mobile|svg-upload-url)\/?$/.test(path)
    || (method === "POST" && /^\/api\/design-extract(?:\/[^/]+(?:\/(upscale|remove-background|svg))?)?\/?$/.test(path))
    || /^\/api\/projects\/[^/]+\/artwork-edits\/?$/.test(path);
}
