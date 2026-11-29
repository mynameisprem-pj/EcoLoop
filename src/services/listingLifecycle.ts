import type { ListingStatus, SurplusListing } from '../types';

export const SHELTER_FALLBACK_MINUTES = 30;

export function advanceListingStatus(
  listing: SurplusListing,
  now = Date.now()
): ListingStatus {
  const canAdvance =
    (listing.status === 'available' ||
      listing.status === 'ngo_available' ||
      listing.status === 'expired') &&
    !listing.claimedById;

  if (!canAdvance) return listing.status;
  if (listing.status === 'expired' || listing.expiresAt <= now) {
    return 'available_for_compost';
  }
  if (
    listing.autoRouteToShelter !== false &&
    listing.expiresAt - now <= SHELTER_FALLBACK_MINUTES * 60 * 1000
  ) {
    return 'ngo_available';
  }

  return listing.status;
}
