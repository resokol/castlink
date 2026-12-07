import { NextRequest, NextResponse } from "next/server";
import { isSuperAdmin } from "@/lib/super-admin-access";
import { readNodeRoomInventory } from "@/lib/room-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET(request: NextRequest) {
  try {
    if (!(await isSuperAdmin(request))) return NextResponse.json({ error: "Недостаточно прав" }, { status: 403, headers });
    const rooms = (await readNodeRoomInventory()).map(({ studioId, name }) => ({ studioId, name }));
    return NextResponse.json({ rooms }, { headers });
  } catch {
    return NextResponse.json({ error: "Список комнат сервера недоступен" }, { status: 503, headers });
  }
}
