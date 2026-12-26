import { useEffect, useState } from "react";

// The saved provider file stays untouched. Preview and export use the same
// local PNG, so switching sharpness never submits another generation.
export default function useUpscaleOutput(url, enabled) {
  const [output, setOutput] = useState(null);
  const [sharpen, setSharpen] = useState(true);
  const source = enabled ? url : null;

  useEffect(() => {
    if (!source) {
      setOutput(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let worker, raw, enhanced, timeout;
    function finish(blob) {
      if (signal.aborted) return;
      clearTimeout(timeout);
      controller.abort();
      worker?.terminate();
      if (blob) enhanced = URL.createObjectURL(blob);
      setOutput({ source, raw: raw || source, enhanced, done: true });
    }
    async function prepare() {
      let response;
      try {
        response = await fetch(source, { signal });
      } catch {
        if (signal.aborted) return;
        // Cross-origin storage may allow display but disallow pixel access.
        response = await fetch(`/api/proxy?url=${encodeURIComponent(source)}`, { signal });
      }
      if (!response.ok) return finish(null);
      const file = await response.blob();
      const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => byte === signature[index])) return finish(null);
      if (signal.aborted) return;
      raw = URL.createObjectURL(file.slice(0, file.size, "image/png"));
      setOutput({ source, raw });
      worker = new Worker(new URL("./sharpen.worker.js", import.meta.url));
      worker.onmessage = event => finish(event.data);
      worker.onerror = () => finish(null);
      worker.postMessage(file);
    }
    timeout = setTimeout(() => finish(null), 45000);
    prepare().catch(() => finish(null));
    return () => {
      clearTimeout(timeout);
      controller.abort();
      worker?.terminate();
      if (raw) URL.revokeObjectURL(raw);
      if (enhanced) URL.revokeObjectURL(enhanced);
    };
  }, [source]);

  const current = source && output?.source === source ? output : null;
  return {
    url: source ? (sharpen && current?.enhanced) || current?.raw : url,
    busy: Boolean(source && (!current || (sharpen && !current.done))),
    unavailable: Boolean(current?.done && !current.enhanced),
    sharpen, setSharpen,
  };
}
