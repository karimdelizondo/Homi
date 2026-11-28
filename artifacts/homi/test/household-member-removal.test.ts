import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Member } from "@workspace/api-client-react";
import { canRemoveHouseholdMember } from "../src/lib/household-member-removal";

const householdPage = readFileSync(new URL("../src/pages/household.tsx", import.meta.url), "utf8");
const memberList = readFileSync(new URL("../src/components/views.tsx", import.meta.url), "utf8");

function member(userId: string, role: Member["role"] = "member"): Pick<Member, "userId" | "role"> {
  return { userId, role };
}

test("only an admin can remove a different regular member", () => {
  assert.equal(canRemoveHouseholdMember(member("roommate"), true, "admin"), true);
  assert.equal(canRemoveHouseholdMember(member("roommate"), false, "admin"), false);
  assert.equal(canRemoveHouseholdMember(member("admin", "admin"), true, "owner"), false);
  assert.equal(canRemoveHouseholdMember(member("admin"), true, undefined), false);
});

test("self-removal is hidden from the household member list", () => {
  assert.equal(canRemoveHouseholdMember(member("same-user"), true, "same-user"), false);
});

test("member list wires the removable-member predicate and pending state to the action", () => {
  assert.match(memberList, /canRemoveMember\?\.\(m\)\s*&&\s*onRemoveMember/);
  assert.match(memberList, /disabled=\{removalPending\}/);
  assert.match(memberList, /aria-label=\{`Remove \$\{m\.displayName\} from household`\}/);
  assert.match(householdPage, /canRemoveHouseholdMember\(member,\s*isAdmin,\s*session\?\.user\.id\)/);
});

test("confirmation explains that shared history and the user's account remain", () => {
  assert.match(householdPage, /They will lose access to this household/);
  assert.match(householdPage, /Homi account and profile will remain/);
  assert.match(householdPage, /Shared purchase, expense, inventory, and activity history will be kept/);
  assert.match(householdPage, /unpaid share for an approved purchase, removal will be blocked until it is paid/);
  assert.match(householdPage, /button-confirm-remove-household-member/);
});

test("successful removal refreshes only current-household members and summary", () => {
  assert.match(householdPage, /getListMembersQueryKey\(hid\)/);
  assert.match(householdPage, /getGetSummaryQueryKey\(hid\)/);
  assert.match(householdPage, /title: 'Roommate removed'/);
});
