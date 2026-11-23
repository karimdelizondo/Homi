export type ExpiredSessionActions = {
  getCurrentIdentity: () => Promise<{ accessToken: string; userId: string } | null>;
  signOutLocal: (rejectedAccessToken: string, userId?: string) => Promise<boolean>;
  clearPrivateData: () => void;
  preserveHouseholdSelection: (userId?: string) => void;
  setSessionNull: () => void;
  isAtLoginPage: () => boolean;
  redirectToLogin: () => void;
};

export function createExpiredSessionHandler(actions: ExpiredSessionActions) {
  const pendingByAccount = new Map<string, Promise<void>>();

  return (rejectedAccessToken: string, rejectedUserId?: string): Promise<void> => {
    const key = rejectedUserId ?? rejectedAccessToken;
    const existing = pendingByAccount.get(key);
    if (existing) return existing;

    let pending!: Promise<void>;
    pending = (async () => {
      let currentIdentity: { accessToken: string; userId: string } | null = null;
      try {
        currentIdentity = await actions.getCurrentIdentity();
      } catch {
        // If the local session cannot be read, treat it as unusable and clear it.
      }

      // A newer sign-in may have completed while an older request was in flight.
      // Do not sign that account out because of the old request's 401. A
      // refreshed token for the same user is still eligible for local cleanup.
      if (rejectedUserId && currentIdentity && currentIdentity.userId !== rejectedUserId) return;
      if (!rejectedUserId && currentIdentity && currentIdentity.accessToken !== rejectedAccessToken) return;

      actions.clearPrivateData();
      actions.preserveHouseholdSelection(rejectedUserId ?? currentIdentity?.userId);

      let signedOut = false;
      try {
        signedOut = await actions.signOutLocal(rejectedAccessToken, rejectedUserId);
      } catch {
        // Local sign-out may remove storage before a remote revocation error.
        // Leave the error screen regardless; the browser still needs fresh login.
        signedOut = true;
      }
      if (!signedOut) return;

      actions.setSessionNull();
      if (!actions.isAtLoginPage()) actions.redirectToLogin();
    })().finally(() => {
      if (pendingByAccount.get(key) === pending) pendingByAccount.delete(key);
    });
    pendingByAccount.set(key, pending);

    return pending;
  };
}
