import { handle, ok } from "@/lib/server/http";
import { clearSessionCookieHeader } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  return handle(async () => ok({ loggedOut: true }, 200, { "Set-Cookie": clearSessionCookieHeader(req) }));
}
