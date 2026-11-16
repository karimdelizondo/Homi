type DeletionRpcError = { code?: string; message: string };
type DeletionRpc = (
  name: "homi_delete_household",
  args: { p_household_id: string },
) => PromiseLike<{ error: DeletionRpcError | null }>;
type DeletionDependencies = {
  HttpError: new (status: number, message: string, code?: string) => Error;
  checkDb: (error: DeletionRpcError | null) => void;
};

export async function invokeHouseholdDeletion(
  rpc: DeletionRpc,
  householdId: string,
  dependencies: DeletionDependencies,
): Promise<void> {
  const { error } = await rpc("homi_delete_household", { p_household_id: householdId });
  if (!error) return;

  if (error.code === "P0002") {
    throw new dependencies.HttpError(404, "Household not found or you do not have permission to delete it.");
  }
  if (["23503", "55000"].includes(error.code ?? "")) {
    throw new dependencies.HttpError(
      409,
      "Household data has an unsupported link. No data was deleted; refresh and contact support.",
      "HOUSEHOLD_DELETE_BLOCKED",
    );
  }
  if (["55P03", "40P01"].includes(error.code ?? "")) {
    throw new dependencies.HttpError(
      409,
      "Another household change is in progress. No data was deleted; refresh and try again.",
      "HOUSEHOLD_DELETE_CONFLICT",
    );
  }
  if (error.code === "57014") {
    throw new dependencies.HttpError(
      503,
      "Household deletion did not finish. No data was deleted; please try again.",
      "HOUSEHOLD_DELETE_TIMEOUT",
    );
  }
  dependencies.checkDb(error);
}
