import { serveOpenapi } from "@/lib/botApi";

// OpenAPI 3.1 of the Bot API, built from the endpoint registry (src/lib/botApi.ts). Needs the bot token.
export const GET = serveOpenapi;
