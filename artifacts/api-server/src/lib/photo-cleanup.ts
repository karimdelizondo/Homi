import type { SupabaseClient } from "@supabase/supabase-js";

const PHOTO_BUCKET = "homi-private-photos";
type CleanupItem = { cleanup_id: string; object_path: string };

export async function drainPhotoCleanup(db: SupabaseClient): Promise<boolean> {
  for (let batch = 0; batch < 10; batch += 1) {
    const { data, error } = await db.rpc("homi_list_photo_cleanup");
    if (error) {
      return ["PGRST202", "42883"].includes(error.code ?? "");
    }
    const rows = (data ?? []) as CleanupItem[];
    if (rows.length === 0) return true;

    let allFinished = true;
    for (const row of rows) {
      await db.storage.from(PHOTO_BUCKET).remove([row.object_path]);
      const { error: finishError } = await db.rpc("homi_finish_photo_cleanup", {
        p_cleanup_id: row.cleanup_id,
      });
      if (finishError) allFinished = false;
    }
    if (!allFinished) return false;
  }
  return false;
}
