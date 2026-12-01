import { NextResponse } from "next/server";
import { getLive } from "@/lib/server/live";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const live = await getLive();
    return NextResponse.json(live, {
      headers: { "Cache-Control": "public, s-maxage=1, stale-while-revalidate=4" },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message.split("\n")[0] : "unknown error";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
