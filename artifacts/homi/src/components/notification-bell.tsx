import { useEffect, useRef, useState } from 'react';
import { Bell, Check, CircleAlert, CircleCheck, Clock3, ShoppingBag, ShoppingCart } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { formatDistanceToNow } from 'date-fns';
import {
  getListNotificationsQueryKey,
  useListNotifications,
  useMarkNotificationRead,
  type Notification,
} from '@workspace/api-client-react';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { playSound } from '@/lib/sound-effects';
import { collectNewNotificationIds } from '@/lib/sound-preferences';

function NotificationIcon({ type }: { type: Notification['type'] }) {
  if (type === 'low_stock') return <CircleAlert className="h-4 w-4" aria-hidden="true" />;
  if (type === 'purchase_proposed') return <ShoppingCart className="h-4 w-4" aria-hidden="true" />;
  if (type === 'purchase_decision') return <CircleCheck className="h-4 w-4" aria-hidden="true" />;
  return <ShoppingBag className="h-4 w-4" aria-hidden="true" />;
}

export function NotificationBell({ householdId }: { householdId: string }) {
  const { client, session } = useAuth();
  const queryClient = useQueryClient();
  const userId = session?.user.id;
  const queryKey = getListNotificationsQueryKey(householdId);
  const [open, setOpen] = useState(false);
  const [bellPulse, setBellPulse] = useState(false);
  const knownNotificationIds = useRef(new Set<string>());
  const observedHouseholdId = useRef(householdId);
  const hasHydratedSnapshot = useRef(false);
  const pulseTimeout = useRef<number | null>(null);
  const notificationsQuery = useListNotifications(householdId, {
    query: {
      enabled: Boolean(householdId && userId),
      queryKey,
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
    },
  });
  const markRead = useMarkNotificationRead({
    mutation: {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey });
      },
    },
  });

  useEffect(() => {
    if (!client || !userId || !householdId) return;

    const channel = client
      .channel(`homi-notifications:${userId}:${householdId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${userId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: getListNotificationsQueryKey(householdId) });
        },
      )
      .subscribe((status) => {
        // Rehydrate after subscribing or reconnecting; polling remains the fallback.
        if (status === 'SUBSCRIBED') {
          void queryClient.invalidateQueries({ queryKey: getListNotificationsQueryKey(householdId) });
        }
      });

    return () => {
      void client.removeChannel(channel);
    };
  }, [client, householdId, queryClient, userId]);

  const notifications = notificationsQuery.data?.notifications ?? [];
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const notificationIds = notifications.map((notification) => notification.id).sort().join('|');

  useEffect(() => {
    if (observedHouseholdId.current !== householdId) {
      observedHouseholdId.current = householdId;
      knownNotificationIds.current.clear();
      hasHydratedSnapshot.current = false;
      setBellPulse(false);
      if (pulseTimeout.current) {
        window.clearTimeout(pulseTimeout.current);
        pulseTimeout.current = null;
      }
    }
    if (!householdId || !notificationsQuery.isSuccess) return;

    const freshIds = collectNewNotificationIds(
      notifications.map((notification) => notification.id),
      knownNotificationIds.current,
      hasHydratedSnapshot.current,
    );
    if (!hasHydratedSnapshot.current) {
      hasHydratedSnapshot.current = true;
      return;
    }
    if (freshIds.length === 0) return;

    playSound('notification', userId ?? null, {
      eventKey: `${householdId}:${freshIds.sort().join(',')}`,
    });
    setBellPulse(true);
    if (pulseTimeout.current) window.clearTimeout(pulseTimeout.current);
    pulseTimeout.current = window.setTimeout(() => {
      setBellPulse(false);
      pulseTimeout.current = null;
    }, 700);
  }, [householdId, notificationIds, notificationsQuery.isSuccess, userId]);

  useEffect(() => () => {
    if (pulseTimeout.current) window.clearTimeout(pulseTimeout.current);
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative h-10 w-10 shrink-0 rounded-xl sm:h-10 sm:w-10"
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
          data-testid="button-notifications"
        >
          <Bell className={`h-4 w-4 ${bellPulse ? 'bell-arrival' : ''}`} aria-hidden="true" />
          {unreadCount > 0 && (
            <span
              aria-live="polite"
              className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-accent-foreground ring-2 ring-background"
              data-testid="status-notification-count"
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        className="w-[min(92vw,390px)] overflow-hidden rounded-2xl border-card-border bg-card p-0 shadow-xl"
        data-testid="panel-notifications"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
          <div>
            <h2 className="font-display text-lg font-semibold">Notifications</h2>
            <p className="text-xs text-muted-foreground">
              {unreadCount === 0 ? 'You’re all caught up.' : `${unreadCount} unread`}
            </p>
          </div>
          <span className="rounded-full bg-secondary p-2 text-secondary-foreground">
            <Bell className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>

        <div className="max-h-[min(65dvh,460px)] overflow-y-auto">
          {notificationsQuery.isLoading ? (
            <div className="space-y-3 p-4" aria-label="Loading notifications">
              <div className="h-16 animate-pulse rounded-xl bg-muted/70" />
              <div className="h-16 animate-pulse rounded-xl bg-muted/50" />
            </div>
          ) : notificationsQuery.error ? (
            <div className="p-5 text-center">
              <p className="text-sm text-muted-foreground">Notifications couldn’t be loaded.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3 rounded-full"
                onClick={() => void notificationsQuery.refetch()}
                data-testid="button-retry-notifications"
              >
                Try again
              </Button>
            </div>
          ) : notifications.length === 0 ? (
            <div className="flex flex-col items-center px-5 py-9 text-center">
              <span className="rounded-2xl bg-secondary p-3 text-secondary-foreground">
                <Check className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-medium">Nothing new right now</p>
              <p className="mt-1 max-w-[240px] text-xs text-muted-foreground">
                Low-stock alerts and household purchase updates will show here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {notifications.map((notification) => (
                <li
                  key={notification.id}
                  className={`px-4 py-3.5 ${notification.readAt ? 'bg-card' : 'bg-secondary/35'}`}
                  data-testid={`row-notification-${notification.id}`}
                >
                  <div className="flex items-start gap-3">
                    <span className={`mt-0.5 rounded-xl p-2 ${notification.readAt ? 'bg-muted text-muted-foreground' : 'bg-accent/12 text-primary'}`}>
                      <NotificationIcon type={notification.type} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <Link
                        href={notification.targetPath}
                        onClick={() => {
                          if (!notification.readAt) {
                            markRead.mutate({ householdId, notificationId: notification.id });
                          }
                          setOpen(false);
                        }}
                        className="block rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        data-testid={`link-notification-${notification.id}`}
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold leading-snug">{notification.title}</span>
                          {!notification.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
                        </span>
                        <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">{notification.message}</span>
                        <span className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Clock3 className="h-3 w-3" aria-hidden="true" />
                          {formatDistanceToNow(new Date(notification.createdAt), { addSuffix: true })}
                        </span>
                      </Link>
                      {!notification.readAt && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="-ml-2 mt-1 min-h-10 rounded-full px-3 text-xs"
                          onClick={() => markRead.mutate({ householdId, notificationId: notification.id })}
                          disabled={markRead.isPending}
                          data-testid={`button-mark-notification-read-${notification.id}`}
                        >
                          Mark as read
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
