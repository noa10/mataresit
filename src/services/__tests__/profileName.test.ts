import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveDisplayName, loadProfiles } from '@/services/profileName';
import { supabase } from '@/integrations/supabase/client';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: vi.fn()
  }
}));

const fromMock = supabase.from as unknown as ReturnType<typeof vi.fn>;

function createProfilesChain(result: unknown) {
  const chain = {
    select: vi.fn().mockReturnThis(),
    in: vi.fn(() => Promise.resolve(result))
  };
  return chain;
}

describe('deriveDisplayName', () => {
  it('combines first and last name', () => {
    expect(deriveDisplayName({ first_name: 'Aisyah', last_name: 'Rahman', email: 'a@example.com' }))
      .toBe('Aisyah Rahman');
  });

  it('supports partial names', () => {
    expect(deriveDisplayName({ first_name: 'Aisyah', last_name: null, email: 'a@example.com' }))
      .toBe('Aisyah');
    expect(deriveDisplayName({ first_name: null, last_name: 'Rahman', email: 'a@example.com' }))
      .toBe('Rahman');
    expect(deriveDisplayName({ first_name: 'Aisyah', email: 'a@example.com' }))
      .toBe('Aisyah');
    expect(deriveDisplayName({ last_name: 'Rahman', email: 'a@example.com' }))
      .toBe('Rahman');
  });

  it('falls back to email for missing, empty, or whitespace-only names', () => {
    expect(deriveDisplayName({ first_name: null, last_name: null, email: 'fallback@example.com' }))
      .toBe('fallback@example.com');
    expect(deriveDisplayName({ first_name: '', last_name: '', email: 'fallback@example.com' }))
      .toBe('fallback@example.com');
    expect(deriveDisplayName({ first_name: '   ', last_name: '  ', email: 'fallback@example.com' }))
      .toBe('fallback@example.com');
    expect(deriveDisplayName({ first_name: '   ', last_name: 'Rahman', email: 'fallback@example.com' }))
      .toBe('Rahman');
    expect(deriveDisplayName({ first_name: 'Aisyah', last_name: '   ', email: 'fallback@example.com' }))
      .toBe('Aisyah');
    expect(deriveDisplayName({ email: 'fallback@example.com' }))
      .toBe('fallback@example.com');
  });

  it('trims surrounding spaces from combined names', () => {
    expect(deriveDisplayName({ first_name: '  Aisyah ', last_name: ' Rahman  ', email: 'a@example.com' }))
      .toBe('Aisyah   Rahman');
  });

  it('matches edge cases for empty email and missing profiles', () => {
    expect(deriveDisplayName({ first_name: '   ', last_name: '', email: '' })).toBe('');
    expect(deriveDisplayName({ first_name: '   ', last_name: '  ', email: null })).toBeNull();
    expect(deriveDisplayName({ email: '' })).toBe('');
    expect(deriveDisplayName(null)).toBeNull();
    expect(deriveDisplayName(undefined)).toBeNull();
    expect(deriveDisplayName({})).toBeNull();
  });
});

describe('loadProfiles', () => {
  beforeEach(() => {
    fromMock.mockReset();
  });

  it('selects real profile columns, deduplicates ids, and derives compatible full_name', async () => {
    const chain = createProfilesChain({
      data: [
        { id: 'u1', first_name: 'Aisyah', last_name: 'Rahman', email: 'aisyah@example.com' },
        { id: 'u2', first_name: '   ', last_name: '', email: 'fallback@example.com' },
        { id: 'u3', first_name: 'Nur', last_name: null, email: 'nur@example.com' },
        { id: 'u4', first_name: '  Aisyah ', last_name: ' Rahman  ', email: 'space@example.com' },
        { id: 'u5', first_name: null, last_name: null, email: 'only@example.com' },
        { id: 'u6', first_name: '', last_name: '', email: '' },
        { id: 'u7', first_name: null, last_name: null, email: null }
      ],
      error: null
    });
    fromMock.mockReturnValue(chain);

    const profiles = await loadProfiles(['u1', null, 'u2', 'u1', undefined, 'u3', 'u4', 'u5', 'u6', 'u7', 'missing']);

    expect(supabase.from).toHaveBeenCalledTimes(1);
    expect(supabase.from).toHaveBeenCalledWith('profiles');
    const select = chain.select.mock.calls[0][0] as string;
    expect(select).toBe('id, first_name, last_name, email');
    expect(select).not.toContain('full_name');
    expect(chain.in).toHaveBeenCalledWith('id', ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'missing']);

    expect(profiles.get('u1')).toEqual({ id: 'u1', email: 'aisyah@example.com', full_name: 'Aisyah Rahman' });
    expect(profiles.get('u2')?.full_name).toBe('fallback@example.com');
    expect(profiles.get('u3')?.full_name).toBe('Nur');
    expect(profiles.get('u4')?.full_name).toBe('Aisyah   Rahman');
    expect(profiles.get('u5')?.full_name).toBe('only@example.com');
    expect(profiles.get('u6')?.full_name).toBe('');
    expect(profiles.get('u7')).toEqual({ id: 'u7', email: null, full_name: undefined });
    expect(profiles.get('u7')?.full_name).toBeUndefined();
    expect(profiles.get('missing')).toBeUndefined();
    expect(profiles.size).toBe(7);
  });

  it('loads profiles in batches of 100 ids', async () => {
    const firstChain = createProfilesChain({
      data: [{ id: 'u1', first_name: 'First', last_name: 'Batch', email: 'first@example.com' }],
      error: null
    });
    const secondChain = createProfilesChain({
      data: [{ id: 'u101', first_name: 'Second', last_name: null, email: 'second@example.com' }],
      error: null
    });
    fromMock.mockReturnValueOnce(firstChain).mockReturnValueOnce(secondChain);

    const ids = Array.from({ length: 101 }, (_, index) => `u${index + 1}`);
    const profiles = await loadProfiles(ids);

    expect(supabase.from).toHaveBeenCalledTimes(2);
    expect(firstChain.in).toHaveBeenCalledWith('id', ids.slice(0, 100));
    expect(secondChain.in).toHaveBeenCalledWith('id', ids.slice(100));
    expect(profiles.get('u1')?.full_name).toBe('First Batch');
    expect(profiles.get('u101')?.full_name).toBe('Second');
    expect(profiles.size).toBe(2);
  });

  it('logs profile query errors and returns the profiles that loaded', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const chain = createProfilesChain({
      data: null,
      error: { message: 'profiles unavailable' }
    });
    fromMock.mockReturnValue(chain);

    const profiles = await loadProfiles(['u1']);

    expect(profiles.size).toBe(0);
    expect(errorSpy).toHaveBeenCalledWith('Failed to load display names:', 'profiles unavailable');
    errorSpy.mockRestore();
  });
});
