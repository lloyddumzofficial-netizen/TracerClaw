import { runTraceSvg } from "@/server/runTraceSvg";

export const runtime = "nodejs";
export const maxDuration = 120;

export function POST(request) {
  return runTraceSvg(request);
}
