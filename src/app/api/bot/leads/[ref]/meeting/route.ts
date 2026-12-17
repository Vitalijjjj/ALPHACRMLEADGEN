import { serve } from "@/lib/botApi";

export const PUT = serve("PUT", "/api/bot/leads/[ref]/meeting");
