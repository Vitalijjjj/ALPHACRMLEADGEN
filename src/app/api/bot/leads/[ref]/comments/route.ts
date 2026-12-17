import { serve } from "@/lib/botApi";

export const POST = serve("POST", "/api/bot/leads/[ref]/comments");
