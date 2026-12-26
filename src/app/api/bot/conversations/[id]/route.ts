import { serve } from "@/lib/botApi";

export const GET = serve("GET", "/api/bot/conversations/[id]");
