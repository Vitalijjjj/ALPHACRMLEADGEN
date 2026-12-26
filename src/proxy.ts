import { auth } from "@/lib/auth";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { appHosts, crossSiteWrite } from "@/lib/csrf";

const pages = auth(function (request) {
  const { pathname } = request.nextUrl;
  const isLoggedIn = !!request.auth;

  if (pathname === "/login") {
    if (isLoggedIn) return NextResponse.redirect(new URL("/", request.url));
    return NextResponse.next();
  }

  if (!isLoggedIn) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return NextResponse.next();
});

// API: every handler checks the session / secret itself; here — only the CSRF lock for writes from other sites
export function proxy(request: NextRequest, event: NextFetchEvent) {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    const h = request.headers;
    if (crossSiteWrite({ method: request.method, origin: h.get("origin"), secFetchSite: h.get("sec-fetch-site"), host: h.get("x-forwarded-host") ?? h.get("host") }, appHosts())) {
      return NextResponse.json({ error: "Запит з іншого сайту відхилено" }, { status: 403 });
    }
    return NextResponse.next();
  }
  return (pages as unknown as (r: NextRequest, e: NextFetchEvent) => ReturnType<typeof NextResponse.next>)(request, event);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
