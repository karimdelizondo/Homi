import { Router, type IRouter } from "express";
import {
  ListNotificationsParams,
  ListNotificationsResponse,
  MarkNotificationReadParams,
  MarkNotificationReadResponse,
} from "@workspace/api-zod";
import { authenticate, checkDb, HttpError, requireMember } from "../lib/supabase";

const router: IRouter = Router();

function parse<T>(
  schema: { safeParse(value: unknown): { success: boolean; data?: T } },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid request.");
  return result.data as T;
}

function mapNotification(row: any) {
  return {
    id: row.id,
    householdId: row.household_id,
    type: row.type,
    title: row.title,
    message: row.message,
    targetPath: row.target_path,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

router.get("/households/:householdId/notifications", async (req, res): Promise<void> => {
  const { householdId } = parse(ListNotificationsParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);

  const [rows, unread] = await Promise.all([
    auth.db.from("notifications")
      .select("id,household_id,type,title,message,target_path,read_at,created_at")
      .eq("household_id", householdId)
      .eq("recipient_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(100),
    auth.db.from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("household_id", householdId)
      .eq("recipient_id", auth.userId)
      .is("read_at", null),
  ]);
  checkDb(rows.error);
  checkDb(unread.error);

  res.json(ListNotificationsResponse.parse({
    notifications: (rows.data ?? []).map(mapNotification),
    unreadCount: unread.count ?? 0,
  }));
});

router.post(
  "/households/:householdId/notifications/:notificationId/read",
  async (req, res): Promise<void> => {
    const { householdId, notificationId } = parse(MarkNotificationReadParams, req.params);
    const auth = await authenticate(req);
    await requireMember(auth, householdId);
    const { data, error } = await auth.db.rpc("homi_mark_notification_read", {
      p_household_id: householdId,
      p_notification_id: notificationId,
    });
    checkDb(error);
    res.json(MarkNotificationReadResponse.parse(mapNotification(data)));
  },
);

export default router;
