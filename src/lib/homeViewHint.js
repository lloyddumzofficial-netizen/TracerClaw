// Cosmetic hint only. Session verification still controls all member content.
export const HOME_VIEW_HINT_KEY = "desaynclaw:member-home";
export const homeViewBootstrap = `if (location.pathname === "/") {
  try {
    if (localStorage.getItem(${JSON.stringify(HOME_VIEW_HINT_KEY)}) === "1") {
      document.documentElement.dataset.memberHomePending = "true";
    }
  } catch {}
}`;
