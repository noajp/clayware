// Public MCP endpoint: clayware.app/mcp — a streaming proxy in front of
// the clayware-mcp Edge Function. See ./proxy.ts for why this exists and
// what it rewrites. Node.js runtime: the Edge runtime must start answering
// within 25 seconds, and a tool that calls a model (ingestSustainmentFile,
// repairSustainmentApp) answers only once it is done.
import { proxyToMcp } from "./proxy";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return proxyToMcp(request);
}

export function POST(request: Request) {
  return proxyToMcp(request);
}

export function DELETE(request: Request) {
  return proxyToMcp(request);
}

export function OPTIONS(request: Request) {
  return proxyToMcp(request);
}
