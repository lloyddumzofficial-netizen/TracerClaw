import { runTrace } from "@/server/runTrace";

export const runtime = "nodejs";
export const maxDuration = 120;

export function POST(request) {
  return runTrace(request);
}
