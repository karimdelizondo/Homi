type RemovalRpcError = { code?: string; message: string };
type RemovalRpc = (
  name: "homi_remove_household_member",
  args: { p_household_id: string; p_member_user_id: string },
) => PromiseLike<{ error: RemovalRpcError | null }>;

export async function invokeHouseholdMemberRemoval(
  requireAdmin: (householdId: string) => Promise<unknown>,
  rpc: RemovalRpc,
  householdId: string,
  memberUserId: string,
  checkDb: (error: RemovalRpcError | null) => void,
): Promise<void> {
  await requireAdmin(householdId);
  const { error } = await rpc("homi_remove_household_member", {
    p_household_id: householdId,
    p_member_user_id: memberUserId,
  });
  checkDb(error);
}
