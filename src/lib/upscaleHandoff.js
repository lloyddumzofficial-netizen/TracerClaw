// Keep a dashboard drop in this tab only, across the client-side route change.
let pending = null;

export function stageUpscaleFile(file) {
  pending = file;
  if (file) setTimeout(() => {
    if (pending === file) pending = null;
  }, 60000);
}

export function takeUpscaleFile() {
  const file = pending;
  pending = null;
  return file;
}
