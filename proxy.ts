import { NextRequest, NextResponse } from "next/server";

/**
 * Content Security Policy for every page. Scripts run only if they carry this request's
 * random nonce, so injected markup cannot execute code, and the page may only talk to its
 * own origin: no third-party script, frame, font or API is allowed anywhere.
 *
 * Styles allow inline attributes because the charts and the PDF viewer position elements
 * with them; nothing sensitive can be read or sent through a style rule under this policy.
 * Set CSP_REPORT_ONLY=1 to log violations in the browser without blocking (for debugging).
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    // 'wasm-unsafe-eval' lets pdf.js compile its image decoders; it does not permit eval().
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
  const header = process.env.CSP_REPORT_ONLY === "1" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";

  // Next.js reads the nonce from the request's CSP header and stamps it on its own scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(header, csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: API routes return data, and static files carry no markup to protect.
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon.svg|pdf.worker.min.mjs|brand/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
