import type { Member } from "@workspace/api-client-react";

export function canRemoveHouseholdMember(
  member: Pick<Member, "userId" | "role">,
  isAdmin: boolean,
  currentUserId: string | undefined,
): boolean {
  return isAdmin
    && Boolean(currentUserId)
    && member.role === "member"
    && member.userId !== currentUserId;
}
