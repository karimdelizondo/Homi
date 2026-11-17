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

export function ProfileSettingsMenu({ name }: { name: string }) {
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            data-testid="button-profile-settings"
            variant="ghost"
            size="icon"
            className="rounded-full text-muted-foreground hover:text-primary"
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
    </>
  );
}
