import { supabase } from '@/integrations/supabase/client';

export async function loadProfiles(ids: (string | null | undefined)[]) {
  const uniqueIds = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const profiles = new Map<string, { id: string; email: string; full_name?: string }>();
  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    const { data, error } = await supabase.from('profiles')
      .select('id, first_name, last_name, email')
      .in('id', uniqueIds.slice(offset, offset + 100));
    if (error) {
      console.error('Failed to load display names:', error.message);
      continue;
    }
    for (const profile of data ?? []) {
      profiles.set(profile.id, {
        id: profile.id,
        email: profile.email,
        full_name: deriveDisplayName(profile) ?? undefined,
      });
    }
  }
  return profiles;
}

export interface ProfileNameFields {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
}

export function deriveDisplayName(profile: ProfileNameFields | null | undefined): string | null {
  if (!profile) {
    return null;
  }

  const name = [profile.first_name, profile.last_name]
    .filter((part): part is string => part != null)
    .join(' ')
    .replace(/^ +| +$/g, '');

  return (name || profile.email) ?? null;
}
