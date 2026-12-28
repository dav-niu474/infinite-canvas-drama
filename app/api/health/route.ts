import { handle, ok } from "@/lib/server/http";
import { readDb } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const db = await readDb();
    const byStatus: Record<string, number> = {};
    for (const t of db.tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    return ok({
      status: "ok",
      time: new Date().toISOString(),
      projects: db.projects.length,
      tasks: byStatus,
    });
  });
}
