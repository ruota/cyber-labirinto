// Next.js middleware (Edge runtime). Place at middleware.ts / src/middleware.ts.
import { NextResponse, type NextRequest } from 'next/server';
import { createFetchLabirinto } from 'cyber-labirinto/adapters/fetch';

const lab = createFetchLabirinto({
  preset: 'balanced',
  secret: process.env.LABIRINTO_SECRET,
});

export const config = {
  // Everything except static assets.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt).*)'],
};

export default async function middleware(request: NextRequest) {
  const decision = lab.inspect(request);
  if (decision.action === 'pass' || decision.action === 'monitor') {
    // Middleware cannot rewrite the body of downstream responses, so the
    // honeypot is not injected here; use the Node adapter for that.
    return NextResponse.next();
  }
  // Tarpit / block: fake SaaS pages, endless streams, 429.
  return lab.respond(decision, request);
}
