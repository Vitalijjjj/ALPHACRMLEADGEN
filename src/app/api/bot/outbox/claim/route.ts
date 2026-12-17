import { serve } from "@/lib/botApi";

export const POST = serve("POST", "/api/bot/outbox/claim");
