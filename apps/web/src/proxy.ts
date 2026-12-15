import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/env";
import { isPublicPath } from "@/lib/auth/public-paths";
import { isCatalogApiV1Path, isCatalogMcpPath } from "@/lib/catalog-api/paths";

const MACHINE_AUTH_CRON_PATH = "/api/official-import/cron";

function copyCookies(from: NextResponse, to: NextResponse): void {
  for (const cookie of from.cookies.getAll()) {
    to.cookies.set(cookie);
  }
}

/**
 * default-deny な認証境界（`specs/009-authentication-account-access/spec.md`）。
 *
 * `isPublicPath`（`src/lib/auth/public-paths.ts`）と、route 側の
 * Production / `CRON_SECRET` 検証に委ねる exact machine-auth Cron path 以外の
 * matcher 対象の全パスは、未認証アクセスを `/sign-in` へ redirect する。認証済みで
 * `/sign-in` に来た場合は `/` へ redirect する。
 *
 * 「元の行き先」は保持しない（`next` パラメータは付与しない）。これは
 * 現行と同じ挙動であり、`/auth/confirm` の `next` パラメータ（同一
 * オリジンのみ許可、`src/lib/auth/redirect-safety.ts`）とは別の
 * mechanism ——後者はメール内リンクの query string に由来する。
 *
 * この層自身が `createServerClient`（`@supabase/ssr`）を生成し、cookie の
 * 読み書き（トークン refresh）をレスポンスへ反映する。Server Component
 * 内の `createSupabaseServerClient`（`src/lib/supabase/server.ts`）が
 * cookie 書き込みに失敗しても安全なのは、この層が毎リクエストで refresh
 * を担保しているため。
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (
    pathname === MACHINE_AUTH_CRON_PATH ||
    isCatalogApiV1Path(pathname) ||
    isCatalogMcpPath(pathname)
  ) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          for (const [key, value] of Object.entries(headers)) {
            response.headers.set(key, value);
          }
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const authenticated = user !== null;
  if (!authenticated && !isPublicPath(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/sign-in";
    redirectUrl.search = "";
    const redirectResponse = NextResponse.redirect(redirectUrl);
    copyCookies(response, redirectResponse);
    return redirectResponse;
  }

  if (authenticated && pathname === "/sign-in") {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/";
    redirectUrl.search = "";
    const redirectResponse = NextResponse.redirect(redirectUrl);
    copyCookies(response, redirectResponse);
    return redirectResponse;
  }

  return response;
}

// Workflow SDK の予約 prefix は browser session の対象外とし、内部 consumer /
// webhook handler 自身の境界へ委ねる。dot は literal、末尾 slash は prefix 境界。
// 明示的な非 application path のみを除外する。ファイル拡張子ベースの
// 一般ルールは意図的に採用しない: `.*\.(png|svg|...)$` のようなパターンは
// `.png` 等で終わる application pathname（例: `/events/future-page.png`）
// も除外してしまい、default-deny 境界を素通りさせ得る。未知の application
// path は末尾に関わらず default-deny のままにする。
//
// PWA の manifest / icon は installability のための bounded public resource
//（`specs/010-installable-standalone-web-app/spec.md`、legacy の
// `PWA_PUBLIC_ASSET_PATHS`）は、サインイン前の installability 評価に必要な
// 明示例外。exact-path のみを対象にし（`$` で終端し、descendant を含めない）、
// 対応する asset 一覧との同期をテストで検証する。
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|\\.well-known/workflow/|favicon\\.ico$|manifest\\.webmanifest$|pwa/icon-192\\.png$|pwa/icon-512\\.png$|pwa/maskable-icon-512\\.png$|pwa/apple-touch-icon\\.png$).*)",
  ],
};
