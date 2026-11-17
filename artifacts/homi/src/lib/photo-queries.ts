import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { PHOTO_BUCKET, PHOTO_URL_TTL_SECONDS } from '@/lib/photo-storage';

export function usePrivatePhotoUrl(photoPath: string | null | undefined): string | null {
  const { client } = useAuth();
  const query = useQuery({
    queryKey: ['homi-private-photo-url', photoPath],
    enabled: !!client && !!photoPath,
    staleTime: 10 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      if (!client || !photoPath) return null;
      const { data, error } = await client.storage.from(PHOTO_BUCKET)
        .createSignedUrl(photoPath, PHOTO_URL_TTL_SECONDS);
      if (error) throw new Error('Photo is temporarily unavailable.');
      return data.signedUrl;
    },
  });
  return query.data ?? null;
}

export function useOwnProfilePhotoPath() {
  const { client, session } = useAuth();
  const userId = session?.user.id ?? null;
  return useQuery({
    queryKey: ['homi-profile-photo-path', userId],
    enabled: !!client && !!userId,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async () => {
      if (!client || !userId) return null;
      const { data, error } = await client.from('profiles')
        .select('photo_path')
        .eq('id', userId)
        .maybeSingle();
      if (error && ['42703', 'PGRST204'].includes(error.code ?? '')) {
        throw new Error(`Profile photo support is missing from the connected Supabase project (${error.code}).`);
      }
      if (error) {
        console.error('[Homi photo] profile path read failed', { code: error.code ?? null });
        throw new Error(`Could not load your profile photo${error.code ? ` (${error.code})` : ''}.`);
      }
      return (data?.photo_path as string | null | undefined) ?? null;
    },
  });
}

export function useOwnProfilePhotoUrl(photoPath: string | null | undefined) {
  const { client } = useAuth();
  return useQuery({
    queryKey: ['homi-own-profile-photo-url', photoPath],
    enabled: !!client && !!photoPath,
    staleTime: 10 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      if (!client || !photoPath) return null;
      const { data, error } = await client.storage.from(PHOTO_BUCKET)
        .createSignedUrl(photoPath, PHOTO_URL_TTL_SECONDS);
      if (error) {
        const status = error.statusCode ?? null;
        console.error('[Homi photo] profile signed URL request failed', {
          code: error.name ?? null,
          status,
        });
        const diagnostic = status ? ` HTTP ${status}` : error.name ? ` (${error.name})` : '';
        throw new Error(`Your profile photo is saved, but its private image could not be loaded${diagnostic}.`);
      }
      return data.signedUrl;
    },
  });
}
