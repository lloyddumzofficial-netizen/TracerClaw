"use client";

import { createClient } from "@/utils/supabase/client";

const supabase = createClient();

async function getAccessToken() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || "";
}

export async function integrationFetch(url, options = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error("Please sign in again.");

  const response = await fetch(url, {
    ...options,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Request failed");
    error.code = data.code || null;
    if (response.status === 429) error.retryAfter = Number(response.headers.get("Retry-After")) || 60;
    error.actionUrl = data.actionUrl || null;
    throw error;
  }
  return data;
}

export function saveProjectToGoogleDrive(projectId, signal) {
  return integrationFetch("/api/integrations/google-drive/export", {
    method: "POST",
    signal,
    body: JSON.stringify({ projectId }),
  });
}

export function getIntegrationStatus() {
  return integrationFetch("/api/integrations/status", {
    method: "GET",
    headers: {},
  });
}

export function getGoogleDriveConnectUrl(nextPath = "/") {
  return `/api/integrations/google-drive/connect?next=${encodeURIComponent(nextPath)}`;
}
