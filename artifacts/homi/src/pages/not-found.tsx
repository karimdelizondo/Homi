import { Link } from 'wouter';
import { usePageMeta } from '@/lib/util';
import { Logo } from '@/components/homi';

export default function NotFound() {
  usePageMeta('Not found');
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center p-6 text-center">
      <Logo />
      <p className="font-display mt-10 text-8xl font-semibold text-accent">404</p>
      <h1 className="font-display mt-2 text-3xl font-semibold">This room is not in the house.</h1>
      <Link href="/" data-testid="link-home" className="mt-6 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground">Go home</Link>
    </div>
  );
}
