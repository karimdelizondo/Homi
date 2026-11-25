import { useState } from 'react';
import { Palette, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AppearanceDialog } from '@/components/appearance-dialog';
import { ProfilePhotoEditor, ProfilePhotoManager } from '@/components/photo-surfaces';

export function ProfileSettingsMenu({ name, userId }: { name: string; userId: string | null }) {
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [profilePhotoOpen, setProfilePhotoOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            data-testid="button-profile-settings"
            variant="ghost"
            size="icon"
            className="h-10 w-10 rounded-xl text-muted-foreground hover:text-primary"
            aria-label="Open profile and appearance settings"
            title="Profile and settings"
          >
            <UserRound className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="truncate font-normal text-muted-foreground">
            {name || 'Your account'}
          </DropdownMenuLabel>
          <div className="px-2 pb-1">
            <ProfilePhotoManager name={name} onOpen={() => setProfilePhotoOpen(true)} />
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-testid="menu-appearance"
            onSelect={() => setAppearanceOpen(true)}
          >
            <Palette className="h-4 w-4" aria-hidden="true" />
            Appearance
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AppearanceDialog open={appearanceOpen} onOpenChange={setAppearanceOpen} />
      <ProfilePhotoEditor
        name={name}
        userId={userId}
        open={profilePhotoOpen}
        onOpenChange={setProfilePhotoOpen}
      />
    </>
  );
}
