import { serve } from "@/lib/botApi";

export const GET = serve("GET", "/api/bot/leads/[ref]");
export const PATCH = serve("PATCH", "/api/bot/leads/[ref]");
