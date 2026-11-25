import type { PurchaseProposal } from '@workspace/api-client-react';

export type ApprovedPurchaseLocalDemoProposal = Pick<
  PurchaseProposal,
  | 'id'
  | 'itemName'
  | 'productTitle'
  | 'retailer'
  | 'productUrl'
  | 'listedPrice'
  | 'currencyCode'
  | 'estimatedTotalCents'
  | 'estimateBasis'
  | 'packageCount'
  | 'unitsPerPackage'
  | 'inventoryUnit'
>;

/**
 * Keep the demo bound to the exact stored proposal after its admin decision.
 * It does not create or authorize a purchase.
 */
export function getApprovedPurchaseForLocalDemo(
  proposal: PurchaseProposal,
): ApprovedPurchaseLocalDemoProposal | null {
  const isAgentSampleLine = proposal.productTitle.startsWith('[Homi sample] ');
  return proposal.status === 'approved' && !isAgentSampleLine ? proposal : null;
}
