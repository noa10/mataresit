import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '@/integrations/supabase/client';
import {
  addReceiptToClaim,
  checkReceiptClaimUsage,
  getClaimsForReceipt,
  getUsedReceiptIds,
  parseAttachmentContainer,
  removeReceiptFromClaim,
} from '@/services/receiptClaimService';
import { claimService } from '@/services/claimService';
import type { Receipt } from '@/types/receipt';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: { getUser: vi.fn() },
  },
}));

vi.mock('@/services/profileName', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/profileName')>(),
  loadProfiles: vi.fn(async () => new Map()),
}));

const fromMock = supabase.from as unknown as ReturnType<typeof vi.fn>;
const rpcMock = supabase.rpc as unknown as ReturnType<typeof vi.fn>;
const getUserMock = supabase.auth.getUser as unknown as ReturnType<typeof vi.fn>;

type QueryResult = { data?: unknown; error?: unknown };

function createQuery(result: QueryResult) {
  const methods = {
    select: vi.fn(),
    not: vi.fn(),
    eq: vi.fn(),
    update: vi.fn(),
    single: vi.fn(),
  };
  const chain = Object.assign(Promise.resolve(result), methods);
  methods.select.mockReturnValue(chain);
  methods.not.mockReturnValue(chain);
  methods.eq.mockReturnValue(chain);
  methods.update.mockReturnValue(chain);
  methods.single.mockResolvedValue(result);
  return chain;
}

function mockFrom(result: QueryResult) {
  const chain = createQuery(result);
  fromMock.mockReturnValueOnce(chain);
  return chain;
}

const receipt = {
  id: 'r2',
  image_url: 'https://img.example/r2.png',
  merchant: 'Kedai',
  date: '2026-01-01',
  total: 12.5,
  currency: 'MYR',
} as unknown as Receipt;

const receiptAttachment = JSON.stringify({
  type: 'receipt',
  receiptId: 'r2',
  url: 'https://img.example/r2.png',
  metadata: {
    merchant: 'Kedai',
    date: '2026-01-01',
    total: 12.5,
    currency: 'MYR',
  },
});

beforeEach(() => {
  fromMock.mockReset();
  rpcMock.mockReset();
  getUserMock.mockReset();
});

describe('parseAttachmentContainer', () => {
  it('handles native arrays, stringified and double-stringified arrays, and null', () => {
    const entries = [JSON.stringify({ type: 'receipt', receiptId: 'r1' })];

    expect(parseAttachmentContainer(null)).toEqual([]);
    expect(parseAttachmentContainer(undefined)).toEqual([]);
    expect(parseAttachmentContainer(entries)).toBe(entries);
    expect(parseAttachmentContainer(JSON.stringify(entries))).toEqual(entries);
    expect(parseAttachmentContainer(JSON.stringify(JSON.stringify(entries)))).toEqual(entries);
  });

  it('rejects malformed or non-array containers', () => {
    expect(parseAttachmentContainer('not-json')).toBeNull();
    expect(parseAttachmentContainer('')).toBeNull();
    expect(parseAttachmentContainer('{"type":"receipt"}')).toBeNull();
    expect(parseAttachmentContainer({ type: 'receipt' })).toBeNull();
    expect(parseAttachmentContainer(42)).toBeNull();
  });
});

describe('receipt claim reads', () => {
  it('checks usage when attachments are stored as a stringified array', async () => {
    const attachments = JSON.stringify([
      JSON.stringify({ type: 'receipt', receiptId: 'r1' }),
    ]);
    mockFrom({
      data: [{ id: 'c1', title: 'Trip', status: 'submitted', attachments }],
      error: null,
    });

    const usage = await checkReceiptClaimUsage(['r1', 'r2']);

    expect(usage).toEqual([
      {
        receiptId: 'r1',
        isUsedInClaim: true,
        claimId: 'c1',
        claimTitle: 'Trip',
        claimStatus: 'submitted',
      },
      { receiptId: 'r2', isUsedInClaim: false },
    ]);
  });

  it('collects used receipt ids from all supported encodings', async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockFrom({
      data: [
        {
          attachments: JSON.stringify([
            JSON.stringify({ type: 'receipt', receiptId: 'r1' }),
          ]),
        },
        {
          attachments: [
            JSON.stringify({ type: 'receipt', receiptId: 'r2' }),
            { type: 'receipt', receiptId: 'r3' },
            'https://legacy.example/file.pdf',
            '{broken',
            { type: 'note', url: 'note' },
          ],
        },
        { attachments: null },
        { attachments: 'not-json' },
        { attachments: 42 },
      ],
      error: null,
    });

    await expect(getUsedReceiptIds()).resolves.toEqual(['r1', 'r2', 'r3']);
  });

  it('finds claims for a receipt across stringified and native arrays', async () => {
    mockFrom({
      data: [
        {
          id: 'c1',
          claimant_id: 'u1',
          attachments: JSON.stringify([
            JSON.stringify({ type: 'receipt', receiptId: 'r1' }),
          ]),
        },
        {
          id: 'c2',
          claimant_id: 'u2',
          attachments: [{ type: 'receipt', receiptId: 'r1' }],
        },
        {
          id: 'c3',
          claimant_id: 'u3',
          attachments: [
            'legacy',
            JSON.stringify({ type: 'receipt', receiptId: 'other' }),
          ],
        },
        { id: 'c4', claimant_id: 'u4', attachments: 'malformed' },
      ],
      error: null,
    });

    const claims = await getClaimsForReceipt('r1');

    expect(claims.map(claim => claim.id)).toEqual(['c1', 'c2']);
  });
});

describe('removeReceiptFromClaim', () => {
  it('removes only the target receipt from a stringified array and preserves unrelated entries', async () => {
    const unrelated = JSON.stringify({ type: 'receipt', receiptId: 'r9' });
    const legacy = 'https://legacy.example/file.pdf';
    const malformed = '{broken';
    const note = { type: 'note', url: 'note' };

    mockFrom({
      data: {
        attachments: JSON.stringify([
          JSON.stringify({ type: 'receipt', receiptId: 'r1' }),
          unrelated,
          legacy,
          malformed,
          note,
        ]),
      },
      error: null,
    });
    const update = mockFrom({ error: null });

    await expect(removeReceiptFromClaim('c1', 'r1')).resolves.toBe(true);

    expect(update.update).toHaveBeenCalledWith({
      attachments: [unrelated, legacy, malformed, note],
    });
    expect(update.eq).toHaveBeenCalledWith('id', 'c1');
  });

  it('removes a matching native attachment object', async () => {
    const keep = { type: 'file', url: 'https://legacy.example/file.pdf' };
    mockFrom({
      data: {
        attachments: [
          { type: 'receipt', receiptId: 'r1' },
          keep,
        ],
      },
      error: null,
    });
    const update = mockFrom({ error: null });

    await expect(removeReceiptFromClaim('c1', 'r1')).resolves.toBe(true);

    expect(update.update).toHaveBeenCalledWith({ attachments: [keep] });
  });

  it('treats null attachments as nothing to remove', async () => {
    mockFrom({ data: { attachments: null }, error: null });

    await expect(removeReceiptFromClaim('c1', 'r1')).resolves.toBe(true);
    expect(fromMock).toHaveBeenCalledTimes(1);
  });

  it('does not write when the receipt is not attached', async () => {
    mockFrom({ data: { attachments: ['legacy'] }, error: null });

    await expect(removeReceiptFromClaim('c1', 'r1')).resolves.toBe(true);
    expect(fromMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: 'malformed string', value: 'not-json' },
    { label: 'plain object', value: { receiptId: 'r1' } },
    { label: 'number', value: 42 },
  ])('avoids destructive writes for an invalid container ($label)', async ({ value }) => {
    mockFrom({ data: { attachments: value }, error: null });

    await expect(removeReceiptFromClaim('c1', 'r1')).resolves.toBe(false);
    expect(fromMock).toHaveBeenCalledTimes(1);
  });
});

describe('addReceiptToClaim', () => {
  it('appends a receipt to a stringified array without dropping existing entries', async () => {
    const existing = JSON.stringify({ type: 'receipt', receiptId: 'r1' });
    const legacy = 'https://legacy.example/file.pdf';
    mockFrom({
      data: { attachments: JSON.stringify([existing, legacy]) },
      error: null,
    });
    const update = mockFrom({ error: null });

    await expect(addReceiptToClaim('c1', receipt)).resolves.toBe(true);

    expect(update.update).toHaveBeenCalledWith({
      attachments: [existing, legacy, receiptAttachment],
    });
    expect(update.eq).toHaveBeenCalledWith('id', 'c1');
  });

  it('preserves native attachment objects and adds the receipt', async () => {
    const existing = { type: 'file', url: 'https://legacy.example/file.pdf' };
    mockFrom({ data: { attachments: [existing] }, error: null });
    const update = mockFrom({ error: null });

    await expect(addReceiptToClaim('c1', receipt)).resolves.toBe(true);

    expect(update.update).toHaveBeenCalledWith({
      attachments: [existing, receiptAttachment],
    });
  });

  it('adds a receipt when attachments are null', async () => {
    mockFrom({ data: { attachments: null }, error: null });
    const update = mockFrom({ error: null });

    await expect(addReceiptToClaim('c1', receipt)).resolves.toBe(true);

    expect(update.update).toHaveBeenCalledWith({
      attachments: [receiptAttachment],
    });
  });

  it.each([
    { label: 'malformed string', value: 'not-json' },
    { label: 'plain object', value: { receiptId: 'r1' } },
    { label: 'number', value: 42 },
  ])('avoids destructive writes for an invalid container ($label)', async ({ value }) => {
    mockFrom({ data: { attachments: value }, error: null });

    await expect(addReceiptToClaim('c1', receipt)).resolves.toBe(false);
    expect(fromMock).toHaveBeenCalledTimes(1);
  });
});

describe('claimService attachments', () => {
  it('passes create_claim attachments as a JSONB array', async () => {
    rpcMock.mockResolvedValue({ data: 'claim-1', error: null });
    const attachments = [JSON.stringify({ type: 'receipt', receiptId: 'r1' })];

    const id = await claimService.createClaim({
      team_id: 'team-1',
      title: 'Trip',
      amount: 10,
      attachments,
    });

    expect(id).toBe('claim-1');
    expect(rpcMock).toHaveBeenCalledWith('create_claim', expect.objectContaining({
      _attachments: attachments,
    }));
  });

  it('defaults create_claim attachments to an empty array', async () => {
    rpcMock.mockResolvedValue({ data: 'claim-2', error: null });

    await claimService.createClaim({
      team_id: 'team-1',
      title: 'Trip',
      amount: 10,
    });

    expect(rpcMock).toHaveBeenCalledWith('create_claim', expect.objectContaining({
      _attachments: [],
    }));
  });

  it('normalizes stringified updateClaim attachments before writing', async () => {
    const update = mockFrom({ error: null });
    const entry = JSON.stringify({ type: 'receipt', receiptId: 'r1' });

    await claimService.updateClaim('claim-1', {
      attachments: JSON.stringify([entry]) as unknown as string[],
    });

    expect(update.update).toHaveBeenCalledWith(expect.objectContaining({
      attachments: [entry],
    }));
    expect(update.eq).toHaveBeenCalledWith('id', 'claim-1');
  });

  it('rejects invalid updateClaim attachments without writing', async () => {
    await expect(claimService.updateClaim('claim-1', {
      attachments: 'not-json' as unknown as string[],
    })).rejects.toThrow('Invalid claim attachments');

    expect(fromMock).not.toHaveBeenCalled();
  });
});

it('reads a legacy linked receipt and derives a last-name-only claimant', async () => {
  const entry = JSON.stringify({ type: 'receipt', receiptId: 'r1' });
  mockFrom({ data: { claimant_id: 'u1', attachments: JSON.stringify([entry]) } });
  rpcMock.mockResolvedValueOnce({
    data: [{ id: 'u1', last_name: 'Ali', email: 'user@example.com' }],
    error: null,
  });
  expect(await claimService.getClaim('c1')).toMatchObject({
    claimant_name: 'Ali',
    attachments: [entry],
  });
});
