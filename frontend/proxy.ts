import { HOME_ROUTE } from "@/lib/nav/routes";
import { isAdminAddress } from "@/lib/admin";
import { NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";

const PUBLIC_PATHS = ["/", "/login"] as const;

const OPEN_PATHS = ["/analytics", "/partners"] as const;

const ADMIN_PREFIX = "/admin";

const AUTH_API_PREFIX = "/api/auth";

const API_PREFIX = "/api";

function matches(paths: readonly string[], pathname: string): boolean {
  return paths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith(AUTH_API_PREFIX)) return NextResponse.next();
  if (pathname.startsWith(API_PREFIX)) return NextResponse.next();
  if (matches(OPEN_PATHS, pathname)) return NextResponse.next();

  const token = await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  });

  const isAuthenticated = !!token?.sub;
  const isPublic = matches(PUBLIC_PATHS, pathname);

  if (!isAuthenticated && !isPublic) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  if (isAuthenticated && isPublic) {
    return NextResponse.redirect(new URL(HOME_ROUTE, req.url));
  }

  if (matches([ADMIN_PREFIX], pathname) && !isAdminAddress(token?.sub)) {
    return NextResponse.rewrite(new URL("/404", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|gif|webp|woff|woff2|ttf|otf)).*)",
  ],
};
