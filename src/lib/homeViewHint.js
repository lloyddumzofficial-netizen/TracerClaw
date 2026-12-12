// Cosmetic hint only. Session verification still controls all member content.
export const HOME_VIEW_HINT_KEY = "desaynclaw:member-home";
export const GOOGLE_HOME_PENDING_KEY = "desaynclaw:google-home-pending";
export const GOOGLE_HOME_PENDING_MS = 10 * 60 * 1000;
export const homeViewBootstrap = `if (location.pathname === "/") {
  let pending = false;
  try {
    pending = Number(sessionStorage.getItem(${JSON.stringify(GOOGLE_HOME_PENDING_KEY)})) > Date.now();
  } catch {}
  try {
    pending ||= localStorage.getItem(${JSON.stringify(HOME_VIEW_HINT_KEY)}) === "1";
  } catch {}
  if (pending) document.documentElement.dataset.memberHomePending = "true";
}`;
