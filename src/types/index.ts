// src/types/index.ts

export type UserRole = 'donor' | 'receiver';

export type FoodCategory =
  | 'bakery'
  | 'produce'
  | 'prepared_meals'
  | 'dairy'
  | 'pantry';

export type ListingStatus =
  | 'available'
  | 'ngo_available'
  | 'available_for_compost'
  | 'composted'
  | 'claimed'
  | 'completed'
  | 'expired';

export type DietaryTag =
  | 'vegan'
  | 'vegetarian'
  | 'gluten_free'
  | 'halal'
  | 'nut_free';

export interface FoodInspectionResult {
  isEdibleFood: boolean;
  safetyReason: string;
  title: string;
  description: string;
  category: FoodCategory;
  storageRequirement: 'ambient' | 'refrigerated' | 'frozen';
  dietaryTags: DietaryTag[];
  detectedAllergens: string[];
  recommendedExpiryHours: number;
  recommendedPickupWindow: string;
  source: 'ai' | 'fallback';
}

export type AuthProviderMode = 'supabase' | 'guest';

export interface AccountProfile {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  verifiedStore: boolean;
  businessRegCode?: string;
  maxWeightCapKg: number;
  authMode: AuthProviderMode;
}

export interface GeoLocation {
  lat: number;
  lng: number;
  address: string;
  neighborhood: string;
  distanceKm?: number; // Calculated dynamically relative to active user
}

export interface DonorProfile {
  id: string;
  name: string;
  businessType: 'Bakery' | 'Grocery' | 'Cafe' | 'Restaurant' | 'Community Fridge';
  verified: boolean;
  rating: number;
  location: GeoLocation;
}

export interface SurplusListing {
  id: string;
  donorId: string;
  donorName: string;
  donorType: DonorProfile['businessType'];
  title: string;
  description: string;
  category: FoodCategory;
  dietaryTags: DietaryTag[];
  weightKg: number;
  estimatedMeals: number;
  co2SavedKg: number;
  createdAt: number;
  expiresAt: number;
  pickupWindow: string;
  location: GeoLocation;
  status: ListingStatus;
  autoRouteToShelter: boolean;
  storageRequirement: 'ambient' | 'refrigerated' | 'frozen';
  imageUrl?: string;
  claimedById?: string;
  claimedByName?: string;
  claimedAt?: number;
  pickupCode?: string;
  compostedById?: string;
  compostedAt?: number;
}

export interface ClaimRecord {
  id: string;
  listingId: string;
  listingTitle: string;
  donorName: string;
  receiverId: string;
  receiverName: string;
  claimedAt: number;
  completedAt?: number;
  pickupCode: string;
  status: 'pending_pickup' | 'verified_complete' | 'cancelled';
  weightKg: number;
  co2SavedKg: number;
  mealsSaved: number;
}

export interface ImpactMetrics {
  totalWeightKg: number;
  totalMealsSaved: number;
  totalCo2SavedKg: number;
  activeClaimsCount: number;
  completedRescuesCount: number;
  compostedWeightKg: number;
  compostCo2AvoidedKg: number;
}

// Environmental Conversion Constants (FAO / EPA Standard Approximations)
export const IMPACT_CONSTANTS = {
  CO2_KG_PER_FOOD_KG: 2.5,
  KG_PER_STANDARD_MEAL: 0.45,
  CO2_KG_AVOIDED_PER_COMPOST_KG: 0.7,
} as const;