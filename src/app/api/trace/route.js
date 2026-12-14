import { runTrace } from "@/server/runTrace";

export const runtime = "nodejs";
export const maxDuration = 240;

export function POST(request) {
  return runTrace(request);
}
