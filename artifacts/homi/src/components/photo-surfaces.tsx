import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, ImagePlus, LoaderCircle, Trash2, Upload, X } from 'lucide-react';
import type { Household, Member } from '@workspace/api-client-react';
import { getListHouseholdsQueryKey, getListMembersQueryKey } from '@workspace/api-client-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { useOwnProfilePhotoPath, useOwnProfilePhotoUrl, usePrivatePhotoUrl } from '@/lib/photo-queries';
import { PHOTO_ACCEPT, PHOTO_MAX_BYTES, preparePhotoFile, removePhoto, uploadPhoto, validatePhotoFile } from '@/lib/photo-storage';
import { initials, errMsg } from '@/lib/util';
import { useToast } from '@/hooks/use-toast';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

type Owner = { kind: 'profile' | 'household'; ownerId: string };

function HouseFallback({ name, compact = false }: { name: string; compact?: boolean }) {
  return (
    <div className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-secondary/70 text-secondary-foreground ${compact ? '' : 'min-h-[168px]'}`} aria-label={`${name} photo placeholder`}>
      <div className="absolute -right-8 -top-10 h-32 w-32 rounded-full bg-accent/35" />
      <svg className="relative h-24 w-28 text-primary/75" viewBox="0 0 112 92" fill="none" aria-hidden="true">
        <path d="M12 42 56 10l44 32v39a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5V42Z" fill="currentColor" opacity=".14" />
        <path d="m8 43 48-35 48 35M20 41v39h72V41M44 80V55h24v25M31 52h6m38 0h6" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M51 24h10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <span className="sr-only">{initials(name)}</span>
    </div>
  );
}

export function HouseholdPhoto({ household, prominent = false }: { household: Household; prominent?: boolean }) {
  const imageUrl = usePrivatePhotoUrl(household.photoPath);
  const [editorOpen, setEditorOpen] = useState(false);
  const canManage = household.role === 'admin';
  return (
    <>
      <section
        data-testid={`household-photo-surface-${household.id}`}
        className={`overflow-hidden rounded-[1.65rem] border border-card-border bg-card ${prominent ? 'rise' : ''}`}
      >
        {prominent ? (
          <div className="grid sm:grid-cols-[1fr_1.1fr]">
            <div className="relative min-h-[190px] overflow-hidden bg-secondary/60 sm:min-h-[230px]">
              {imageUrl ? <img src={imageUrl} alt={`${household.name} household`} className="h-full w-full object-contain p-2" data-testid="img-household-photo" /> : <HouseFallback name={household.name} />}
            </div>
            <div className="flex flex-col justify-center p-5 sm:p-7">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Your shared place</p>
              <h2 className="font-display mt-2 text-2xl font-semibold leading-tight">{household.name}</h2>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">A familiar photo makes this little corner of Homi feel like yours.</p>
              {canManage
                ? <HouseholdPhotoActions household={household} openEditor={() => setEditorOpen(true)} />
                : <span className="mt-5 text-xs text-muted-foreground">Shared with your roommates</span>}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <div className="h-14 w-16 shrink-0 overflow-hidden rounded-xl bg-secondary/70">
              {imageUrl ? <img src={imageUrl} alt="" className="h-full w-full object-contain p-0.5" data-testid="img-dashboard-household-photo" /> : <HouseFallback name={household.name} compact />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">Your household</p>
              <p data-testid="text-dashboard-household-name" className="truncate font-display text-lg font-semibold">{household.name}</p>
            </div>
            {canManage && (
              <Button type="button" variant="ghost" size="icon" aria-label="Manage household photo" title="Manage household photo" data-testid="button-manage-household-photo" onClick={() => setEditorOpen(true)} className="mr-1 rounded-full text-muted-foreground">
                <Camera className="h-4 w-4" />
              </Button>
            )}
          </div>
        )}
      </section>
      {canManage && (
        <PhotoEditorDialog
          open={editorOpen}
          onOpenChange={setEditorOpen}
          owner={{ kind: 'household', ownerId: household.id }}
          currentPath={household.photoPath}
          title={`Photo for ${household.name}`}
          description="Choose a clear photo of the place you share. The full image stays in view."
          fallback={<HouseFallback name={household.name} />}
          householdId={household.id}
        />
      )}
    </>
  );
}

function HouseholdPhotoActions({ household, openEditor }: { household: Household; openEditor: () => void }) {
  return (
    <div className="mt-5 flex flex-wrap items-center gap-2">
      <Button data-testid="button-edit-household-photo" type="button" onClick={openEditor} className="rounded-full px-4">
        <Camera className="mr-2 h-4 w-4" />{household.photoPath ? 'Update photo' : 'Add a photo'}
      </Button>
      <span className="text-xs text-muted-foreground">Shared with your roommates</span>
    </div>
  );
}

export function ProfilePhotoManager({ name, onOpen }: { name: string; onOpen: () => void }) {
  const photoPathQuery = useOwnProfilePhotoPath();
  const ownPhoto = photoPathQuery.data ?? null;
  const imageQuery = useOwnProfilePhotoUrl(ownPhoto);
  const imageUrl = imageQuery.data ?? null;
  const loadError = photoPathQuery.error ?? imageQuery.error;
  return (
    <button
      type="button"
      data-testid="button-open-profile-photo"
      onClick={onOpen}
      aria-label="Manage your profile photo"
      className="group flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Avatar className="h-10 w-10 border border-border">
        {imageUrl && <AvatarImage src={imageUrl} alt={`${name || 'Your'} profile`} loading="lazy" decoding="async" data-testid="img-own-profile-photo" />}
        <AvatarFallback className="bg-secondary text-xs font-semibold text-secondary-foreground">{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">Your profile photo</span>
        {loadError
          ? <span role="status" className="block text-xs text-destructive">{errMsg(loadError)}</span>
          : <span className="block text-xs text-muted-foreground">{ownPhoto ? 'Change or remove photo' : 'Add a photo'}</span>}
      </span>
      <Camera className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-y-[-1px]" />
    </button>
  );
}

export function ProfilePhotoEditor({
  name,
  userId,
  open,
  onOpenChange,
}: {
  name: string;
  userId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const photoPathQuery = useOwnProfilePhotoPath();
  const ownPhoto = photoPathQuery.data ?? null;

  return (
    <PhotoEditorDialog
      open={open}
      onOpenChange={onOpenChange}
      owner={userId ? { kind: 'profile', ownerId: userId } : null}
      currentPath={ownPhoto}
      title="Your profile photo"
      description="A photo helps your roommates recognize you. Your complete image stays uncropped."
      fallback={<div className="flex w-full min-h-[168px] items-center justify-center rounded-2xl bg-secondary text-4xl font-semibold text-secondary-foreground">{initials(name)}</div>}
    />
  );
}

export function MemberPhotoAvatar({ member, className = '' }: { member: Member; className?: string }) {
  const imageUrl = usePrivatePhotoUrl(member.photoPath);
  return (
    <Avatar className={cn('h-10 w-10 border border-border/70', className)}>
      {imageUrl && <AvatarImage src={imageUrl} alt={`${member.displayName} profile`} loading="lazy" decoding="async" data-testid={`img-member-photo-${member.userId}`} />}
      <AvatarFallback className="bg-secondary font-semibold text-secondary-foreground">{initials(member.displayName)}</AvatarFallback>
    </Avatar>
  );
}

function PhotoEditorDialog({
  open,
  onOpenChange,
  owner,
  currentPath,
  title,
  description,
  fallback,
  householdId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  owner: Owner | null;
  currentPath: string | null;
  title: string;
  description: string;
  fallback: ReactNode;
  householdId?: string;
}) {
  const { client, session } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const remoteUrl = usePrivatePhotoUrl(currentPath);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [pending, setPending] = useState(false);
  const userId = session?.user.id ?? null;
  const sourceUrl = previewUrl ?? remoteUrl;

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const dismiss = (next: boolean) => {
    if (pending) return;
    onOpenChange(next);
    if (!next) {
      setFile(null);
      setError('');
      setSuccess('');
    }
  };

  const selectFile = async (selected: File | undefined) => {
    setError('');
    setSuccess('');
    if (!selected) return;
    try {
      validatePhotoFile(selected);
      setFile(selected);
    } catch (caught) {
      setFile(null);
      setError(errMsg(caught));
    }
  };

  const invalidatePhotoQueries = async () => {
    if (!owner) return;
    if (owner.kind === 'household') {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListHouseholdsQueryKey() }),
        ...(householdId ? [queryClient.invalidateQueries({ queryKey: getListMembersQueryKey(householdId) })] : []),
      ]);
    } else if (userId) {
      await queryClient.invalidateQueries({ queryKey: ['homi-profile-photo-path', userId] });
    }
  };

  const savePhoto = async () => {
    if (!owner || !client || !file || pending) return;
    setPending(true);
    setError('');
    setSuccess('');
    try {
      const prepared = await preparePhotoFile(file);
      const result = await uploadPhoto(client, owner, prepared);
      await invalidatePhotoQueries();
      setFile(null);
      setSuccess('Photo updated.');
      toast({ title: 'Photo updated', description: result.cleanupComplete ? 'Your new photo is ready.' : 'Your new photo is ready. Older photo cleanup will finish shortly.', variant: 'success' });
    } catch (caught) {
      setError(errMsg(caught));
    } finally {
      setPending(false);
    }
  };

  const removeCurrent = async () => {
    if (!owner || !client || pending) return;
    setPending(true);
    setError('');
    setSuccess('');
    try {
      const result = await removePhoto(client, owner);
      await invalidatePhotoQueries();
      setConfirmRemoval(false);
      setSuccess('Photo removed.');
      toast({ title: 'Photo removed', description: result.cleanupComplete ? 'The fallback is now shown.' : 'The photo is removed. Older file cleanup will finish shortly.', variant: 'success' });
    } catch (caught) {
      setError(errMsg(caught));
      setConfirmRemoval(false);
    } finally {
      setPending(false);
    }
  };

  const photoLabel = useMemo(() => file?.name ?? (currentPath ? 'Current photo' : 'No photo selected'), [file, currentPath]);

  return (
    <>
      <Dialog open={open} onOpenChange={dismiss}>
        <DialogContent data-testid={`dialog-photo-${owner?.kind ?? 'profile'}`} className="rounded-[1.6rem] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl">{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div data-testid={`preview-photo-${owner?.kind ?? 'profile'}`} className="flex min-h-[180px] max-h-[320px] items-center justify-center overflow-hidden rounded-2xl border border-border bg-secondary/45">
              {sourceUrl ? <img src={sourceUrl} alt={file ? `Preview of ${file.name}` : title} className="max-h-[320px] w-full object-contain" /> : fallback}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label data-testid={`label-upload-photo-${owner?.kind ?? 'profile'}`} className={`inline-flex cursor-pointer items-center justify-center rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold transition hover:bg-secondary focus-within:ring-2 focus-within:ring-ring ${pending ? 'pointer-events-none opacity-60' : ''}`}>
                <input
                  data-testid={`input-photo-file-${owner?.kind ?? 'profile'}`}
                  type="file"
                  accept={PHOTO_ACCEPT}
                  aria-label={`Choose ${owner?.kind ?? 'profile'} photo`}
                  className="sr-only"
                  disabled={pending}
                  onChange={(event) => {
                    const input = event.currentTarget;
                    const selected = input.files?.[0];
                    input.value = '';
                    void selectFile(selected);
                  }}
                />
                <ImagePlus className="mr-2 h-4 w-4" />Choose photo
              </label>
              {file && <Button type="button" variant="ghost" size="sm" data-testid={`button-clear-photo-${owner?.kind ?? 'profile'}`} onClick={() => setFile(null)} disabled={pending}><X className="mr-1 h-4 w-4" />Clear selection</Button>}
              {currentPath && !file && <Button type="button" variant="ghost" size="sm" data-testid={`button-remove-photo-${owner?.kind ?? 'profile'}`} onClick={() => setConfirmRemoval(true)} disabled={pending} className="text-destructive hover:text-destructive"><Trash2 className="mr-1 h-4 w-4" />Remove photo</Button>}
            </div>
            <p data-testid={`text-photo-file-${owner?.kind ?? 'profile'}`} className="text-xs text-muted-foreground">{photoLabel} · JPG, PNG or WebP · up to {PHOTO_MAX_BYTES / 1024 / 1024} MB</p>
            {pending && <p role="status" data-testid={`status-photo-pending-${owner?.kind ?? 'profile'}`} className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Saving photo…</p>}
            {error && <p role="alert" data-testid={`status-photo-error-${owner?.kind ?? 'profile'}`} className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
            {success && <p role="status" data-testid={`status-photo-success-${owner?.kind ?? 'profile'}`} className="rounded-xl bg-secondary p-3 text-sm text-secondary-foreground">{success}</p>}
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" data-testid={`button-cancel-photo-${owner?.kind ?? 'profile'}`} onClick={() => dismiss(false)} disabled={pending}>Done</Button>
            <Button type="button" data-testid={`button-save-photo-${owner?.kind ?? 'profile'}`} onClick={() => void savePhoto()} disabled={!file || !owner || !client || pending} className="rounded-full">
              {pending ? 'Saving…' : <><Upload className="mr-2 h-4 w-4" />Save photo</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmRemoval} onOpenChange={(next) => !pending && setConfirmRemoval(next)}>
        <AlertDialogContent className="rounded-[1.5rem]">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-xl">Remove this photo?</AlertDialogTitle>
            <AlertDialogDescription>This will remove the current photo for {owner?.kind === 'household' ? 'everyone in the household' : 'your profile'}. The illustrated fallback will appear instead.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid={`button-cancel-remove-photo-${owner?.kind ?? 'profile'}`} disabled={pending}>Keep photo</AlertDialogCancel>
            <AlertDialogAction data-testid={`button-confirm-remove-photo-${owner?.kind ?? 'profile'}`} onClick={(event) => { event.preventDefault(); void removeCurrent(); }} disabled={pending} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {pending ? 'Removing…' : 'Remove photo'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
