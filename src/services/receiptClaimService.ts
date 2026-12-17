import { supabase } from '@/integrations/supabase/client';
import { loadProfiles } from '@/services/profileName';
import type { Json } from '@/integrations/supabase/types';
import { Claim } from '@/types/claims';
import { Receipt } from '@/types/receipt';

export interface ReceiptClaimUsage {
  receiptId: string;
  isUsedInClaim: boolean;
  claimId?: string;
  claimTitle?: string;
  claimStatus?: string;
}

type AttachmentRecord = Record<string, unknown>;

function isAttachmentRecord(value: unknown): value is AttachmentRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalize the claim attachments JSONB value into an array of raw entries.
 * Live rows can store a JSON string containing the array (double-encoded
 * JSONB), native arrays of serialized strings or objects, or null. Returns
 * null for values that are not a recognizable container so mutations can
 * avoid destructive writes.
 */
export function parseAttachmentContainer(value: Json | undefined): Json[] | null {
  if (value === null || value === undefined) {
    return [];
  }

  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value !== 'string') {
    return null;
  }

  let parsed: unknown = value;
  for (let depth = 0; depth < 3 && typeof parsed === 'string'; depth += 1) {
    const trimmed = parsed.trim();
    if (!trimmed) {
      return null;
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  return Array.isArray(parsed) ? parsed : null;
}

function parseAttachmentRecord(attachment: unknown): AttachmentRecord | null {
  if (isAttachmentRecord(attachment)) {
    return attachment;
  }

  if (typeof attachment !== 'string') {
    return null;
  }

  const trimmed = attachment.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isAttachmentRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getReceiptIdFromAttachment(attachment: unknown): string | null {
  const parsed = parseAttachmentRecord(attachment);
  if (!parsed || parsed.type !== 'receipt') {
    return null;
  }

  return typeof parsed.receiptId === 'string' && parsed.receiptId.length > 0
    ? parsed.receiptId
    : null;
}

/**
 * Check if receipts are already used in claims
 */
export async function checkReceiptClaimUsage(receiptIds: string[]): Promise<ReceiptClaimUsage[]> {
  if (receiptIds.length === 0) {
    return [];
  }

  try {
    // Fetch all claims that might contain these receipts
    const { data: claims, error } = await supabase
      .from('claims')
      .select('id, title, status, attachments')
      .not('attachments', 'is', null);

    if (error) {
      console.error('Error fetching claims for receipt usage check:', error);
      return receiptIds.map(id => ({
        receiptId: id,
        isUsedInClaim: false,
      }));
    }

    // Create a map to track receipt usage
    const usageMap = new Map<string, ReceiptClaimUsage>();

    // Initialize all receipts as unused
    receiptIds.forEach(id => {
      usageMap.set(id, {
        receiptId: id,
        isUsedInClaim: false,
      });
    });

    // Check each claim's attachments for receipt references
    claims?.forEach(claim => {
      const attachments = parseAttachmentContainer(claim.attachments);
      if (!attachments || attachments.length === 0) return;

      attachments.forEach(attachment => {
        const receiptId = getReceiptIdFromAttachment(attachment);
        if (receiptId && usageMap.has(receiptId)) {
          usageMap.set(receiptId, {
            receiptId,
            isUsedInClaim: true,
            claimId: claim.id,
            claimTitle: claim.title,
            claimStatus: claim.status,
          });
        }
      });
    });

    return Array.from(usageMap.values());
  } catch (error) {
    console.error('Error checking receipt claim usage:', error);
    return receiptIds.map(id => ({
      receiptId: id,
      isUsedInClaim: false,
    }));
  }
}

/**
 * Get all receipts that are used in claims for a specific user
 */
export async function getUsedReceiptIds(): Promise<string[]> {
  try {
    const { data: user } = await supabase.auth.getUser();
    if (!user.user) return [];

    // Get all claims for the user's teams
    const { data: claims, error } = await supabase
      .from('claims')
      .select('attachments')
      .not('attachments', 'is', null);

    if (error) {
      console.error('Error fetching used receipt IDs:', error);
      return [];
    }

    const usedReceiptIds = new Set<string>();

    claims?.forEach(claim => {
      const attachments = parseAttachmentContainer(claim.attachments);
      if (!attachments || attachments.length === 0) return;

      attachments.forEach(attachment => {
        const receiptId = getReceiptIdFromAttachment(attachment);
        if (receiptId) {
          usedReceiptIds.add(receiptId);
        }
      });
    });

    return Array.from(usedReceiptIds);
  } catch (error) {
    console.error('Error getting used receipt IDs:', error);
    return [];
  }
}

/**
 * Get claims that use a specific receipt
 */
export async function getClaimsForReceipt(receiptId: string): Promise<Claim[]> {
  try {
    const { data: claims, error } = await supabase
      .from('claims')
      .select('*')
      .not('attachments', 'is', null);

    if (error) {
      console.error('Error fetching claims for receipt:', error);
      return [];
    }

    const matchingClaims: Claim[] = [];

    claims?.forEach(claim => {
      const attachments = parseAttachmentContainer(claim.attachments);
      if (!attachments || attachments.length === 0) return;

      const hasReceipt = attachments.some(
        attachment => getReceiptIdFromAttachment(attachment) === receiptId
      );

      if (hasReceipt) {
        matchingClaims.push(claim as Claim);
      }
    });

    const profiles = await loadProfiles(matchingClaims.flatMap(claim => [
      claim.claimant_id, claim.reviewed_by, claim.approved_by,
    ]));
    return matchingClaims.map(claim => ({
      ...claim,
      claimant_name: profiles.get(claim.claimant_id)?.full_name,
      reviewer_name: profiles.get(claim.reviewed_by)?.full_name,
      approver_name: profiles.get(claim.approved_by)?.full_name,
    }));
  } catch (error) {
    console.error('Error getting claims for receipt:', error);
    return [];
  }
}

/**
 * Remove a receipt from a claim's attachments
 */
export async function removeReceiptFromClaim(claimId: string, receiptId: string): Promise<boolean> {
  try {
    // First, get the current claim
    const { data: claim, error: fetchError } = await supabase
      .from('claims')
      .select('attachments')
      .eq('id', claimId)
      .single();

    if (fetchError || !claim) {
      console.error('Error fetching claim for receipt removal:', fetchError);
      return false;
    }

    const attachments = parseAttachmentContainer(claim.attachments);
    if (attachments === null) {
      return false;
    }

    if (attachments.length === 0) {
      return true; // Nothing to remove
    }

    // Filter out the receipt attachment while preserving unrelated entries
    const updatedAttachments = attachments.filter(
      attachment => getReceiptIdFromAttachment(attachment) !== receiptId
    );

    if (updatedAttachments.length === attachments.length) {
      return true; // Receipt not present, nothing to write
    }

    // Update the claim with the filtered attachments
    const { error: updateError } = await supabase
      .from('claims')
      .update({ attachments: updatedAttachments })
      .eq('id', claimId);

    if (updateError) {
      console.error('Error updating claim attachments:', updateError);
      return false;
    }

    return true;
  } catch (error) {
    console.error('Error removing receipt from claim:', error);
    return false;
  }
}

/**
 * Add a receipt to a claim's attachments
 */
export async function addReceiptToClaim(claimId: string, receipt: Receipt): Promise<boolean> {
  try {
    // First, get the current claim
    const { data: claim, error: fetchError } = await supabase
      .from('claims')
      .select('attachments')
      .eq('id', claimId)
      .single();

    if (fetchError || !claim) {
      console.error('Error fetching claim for receipt addition:', fetchError);
      return false;
    }

    const attachments = parseAttachmentContainer(claim.attachments);
    if (attachments === null) {
      return false;
    }

    // Create the receipt attachment object
    const receiptAttachment = {
      type: 'receipt',
      receiptId: receipt.id,
      url: receipt.image_url,
      metadata: {
        merchant: receipt.merchant,
        date: receipt.date,
        total: receipt.total,
        currency: receipt.currency,
      }
    };

    // Add to existing attachments, preserving all existing entries as-is
    const updatedAttachments = [...attachments, JSON.stringify(receiptAttachment)];

    // Update the claim
    const { error: updateError } = await supabase
      .from('claims')
      .update({ attachments: updatedAttachments })
      .eq('id', claimId);

    if (updateError) {
      console.error('Error updating claim with new receipt:', updateError);
      return false;
    }

    return true;
  } catch (error) {
    console.error('Error adding receipt to claim:', error);
    return false;
  }
}
