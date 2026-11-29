// src/store/useEcoStore.ts
import { create } from 'zustand';
import type {
  SurplusListing,
  ClaimRecord,
  FoodCategory,
  DietaryTag,
  UserRole,
  ImpactMetrics,
  DonorProfile,
  AccountProfile,
  FoodInspectionResult,
} from '../types';
import { db, calculateListingImpact } from '../db/database';
import {
  computeAggregateImpact,
  generatePickupCode,
} from '../utils/impactCalculator';
import { SAVED_LOCATION_KEY } from '../utils/geoUtils';
import type { Coordinates } from '../utils/geoUtils';
import { DAILY_CLAIM_LIMIT, getTodayClaimCount } from '../services/claims';
import { advanceListingStatus } from '../services/listingLifecycle';
import {
  supabase,
  isCloudConfigured,
  mapRowToListing,
  mapListingToRow,
  mapRowToClaim,
  mapRowToProfile,
  mapProfileToRow,
  startEcoLoopRealtime,
} from '../lib/supabase';

export type SortOption = 'urgency' | 'distance' | 'impact';

interface FilterState {
  searchQuery: string;
  category: FoodCategory | 'all';
  dietaryTags: DietaryTag[];
  maxDistanceKm: number;
  sortBy: SortOption;
}

export interface NewListingInput {
  donorName: string;
  donorType: DonorProfile['businessType'];
  title: string;
  description: string;
  category: FoodCategory;
  dietaryTags: DietaryTag[];
  weightKg: number;
  expiryHours: number;
  pickupWindow: string;
  storageRequirement: 'ambient' | 'refrigerated' | 'frozen';
  address: string;
  neighborhood: string;
  coordinates: Coordinates;
  imageUrl: string;
  autoRouteToShelter: boolean;
}

export type CreateListingInput = NewListingInput & {
  foodInspection: FoodInspectionResult;
  manualFoodConfirmed: boolean;
};

export type UpdateListingInput = Omit<
  NewListingInput,
  'donorName' | 'donorType'
> & {
  foodInspection?: FoodInspectionResult;
  manualFoodConfirmed?: boolean;
};

function getOrCreateDeviceUserId(): string {
  const storageKey = 'ecoloop_device_user_id';
  let existing = localStorage.getItem(storageKey);
  if (!existing) {
    existing = `usr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    localStorage.setItem(storageKey, existing);
  }
  return existing;
}

function getOrCreateGuestUserId(): string {
  const storageKey = 'ecoloop_guest_user_id';
  let existing = localStorage.getItem(storageKey);
  if (!existing) {
    existing = `guest-${crypto.randomUUID()}`;
    localStorage.setItem(storageKey, existing);
  }
  return existing;
}

function isFoodInspectionApproved(
  inspection: FoodInspectionResult,
  manualFoodConfirmed: boolean
): boolean {
  return (
    inspection.isEdibleFood &&
    (inspection.source === 'ai' ||
      (inspection.source === 'fallback' && manualFoodConfirmed))
  );
}

interface EcoStoreState {
  listings: SurplusListing[];
  claims: ClaimRecord[];
  verifiedDonorIds: string[];
  impact: ImpactMetrics;
  isInitialized: boolean;
  isLoading: boolean;
  isLiveConnected: boolean;
  error: string | null;

  userLocation: Coordinates | null;
  locationLabel: string;
  locationError: string | null;

  userId: string;
  activeRole: UserRole;
  userName: string;
  currentUser: AccountProfile | null;
  authModalOpen: boolean;
  pendingAuthAction: (() => void) | null;

  activeTab:
    | 'browse'
    | 'post'
    | 'claims'
    | 'shelters'
    | 'compost'
    | 'analytics';
  selectedClaimForModal: ClaimRecord | null;
  trackedListing: SurplusListing | null;
  filters: FilterState;

  initializeStore: () => Promise<void>;
  refreshData: () => Promise<void>;
  sweepExpiredListings: () => Promise<void>;

  setUserLocation: (coords: Coordinates, label: string) => void;
  setLocationError: (err: string | null) => void;
  setActiveRole: (role: UserRole) => void;
  setUserName: (name: string) => void;
  setActiveTab: (tab: EcoStoreState['activeTab']) => void;
  setSelectedClaimForModal: (claim: ClaimRecord | null) => void;
  setTrackedListing: (listing: SurplusListing | null) => void;

  setAuthModalOpen: (open: boolean, afterAuth?: () => void) => void;
  signInWithGoogle: () => Promise<void>;
  signInAsDemo: () => Promise<void>;
  signOutAccount: () => Promise<void>;

  setSearchQuery: (query: string) => void;
  setCategoryFilter: (category: FoodCategory | 'all') => void;
  toggleDietaryTag: (tag: DietaryTag) => void;
  setMaxDistance: (km: number) => void;
  setSortBy: (sort: SortOption) => void;
  resetFilters: () => void;

  addListing: (input: CreateListingInput) => Promise<SurplusListing | null>;
  updateListing: (
    listingId: string,
    input: UpdateListingInput
  ) => Promise<SurplusListing>;
  claimListing: (
    listingId: string,
    consumerName?: string,
    allowDonorRole?: boolean
  ) => Promise<ClaimRecord | null>;
  compostListing: (listingId: string) => Promise<boolean>;
  verifyPickupCode: (claimId: string, enteredCode: string) => Promise<boolean>;
  cancelClaim: (claimId: string) => Promise<void>;
  deleteOrReportListing: (listingId: string) => Promise<void>;

  getFilteredListings: () => SurplusListing[];
  getMyConsumerClaims: () => ClaimRecord[];
  getIncomingStoreClaims: () => ClaimRecord[];
}

const DEFAULT_FILTERS: FilterState = {
  searchQuery: '',
  category: 'all',
  dietaryTags: [],
  maxDistanceKm: 50,
  sortBy: 'urgency',
};

let authListenerAttached = false;
let refreshSequence = 0;
let sessionSequence = 0;

async function hydrateProfileFromCloud(
  uid: string,
  email: string,
  fallbackName: string,
  role: UserRole,
  authMode: 'supabase' | 'guest',
  defaultVerified: boolean,
  set: (partial: Partial<EcoStoreState>) => void,
  refreshData: () => Promise<void>,
  sessionVersion: number
) {
  let profile: AccountProfile = {
    id: uid,
    email,
    displayName: fallbackName || email.split('@')[0] || 'EcoLoop Member',
    role,
    verifiedStore: defaultVerified,
    maxWeightCapKg: defaultVerified ? 50 : 5,
    authMode,
  };

  if (supabase && isCloudConfigured && authMode === 'supabase') {
    const { data: existingRow } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle();

    if (existingRow) {
      profile = mapRowToProfile(existingRow, authMode);
      if (fallbackName.trim() && existingRow.display_name !== fallbackName.trim()) {
        profile.displayName = fallbackName.trim();
        await supabase.from('profiles').upsert(mapProfileToRow(profile));
      }
    } else {
      await supabase.from('profiles').upsert(mapProfileToRow(profile));
    }
  }

  if (sessionVersion !== sessionSequence) return;

  localStorage.setItem('ecoloop_user_name', profile.displayName);

  set({
    userId: uid,
    userName: profile.displayName,
    currentUser: profile,
  });

  await refreshData();
}

export const useEcoStore = create<EcoStoreState>((set, get) => ({
  listings: [],
  claims: [],
  verifiedDonorIds: ['demo-judge-01'],
  impact: {
    totalWeightKg: 0,
    totalMealsSaved: 0,
    totalCo2SavedKg: 0,
    activeClaimsCount: 0,
    completedRescuesCount: 0,
    compostedWeightKg: 0,
    compostCo2AvoidedKg: 0,
  },
  isInitialized: false,
  isLoading: false,
  isLiveConnected: false,
  error: null,

  userLocation: null,
  locationLabel: 'Detecting location...',
  locationError: null,

  userId: getOrCreateDeviceUserId(),
  activeRole:
    (localStorage.getItem('ecoloop_active_role') as UserRole) || 'receiver',
  userName: localStorage.getItem('ecoloop_user_name') || '',
  currentUser: null,
  authModalOpen: false,
  pendingAuthAction: null,

  activeTab: 'browse',
  selectedClaimForModal: null,
  trackedListing: null,
  filters: DEFAULT_FILTERS,

  initializeStore: async () => {
    if (get().isInitialized) return;
    set({ isLoading: true, error: null });

    try {
      await get().refreshData();
      await get().sweepExpiredListings();

      if (supabase && isCloudConfigured && !authListenerAttached) {
        authListenerAttached = true;
        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData.session?.user) {
          localStorage.removeItem('ecoloop_demo_session');
          const u = sessionData.session.user;
          const sessionVersion = ++sessionSequence;
          await hydrateProfileFromCloud(
            u.id,
            u.email || '',
            u.user_metadata?.full_name || u.email?.split('@')[0] || '',
            get().activeRole,
            'supabase',
            false,
            set,
            get().refreshData,
            sessionVersion
          );
        } else if (localStorage.getItem('ecoloop_demo_session') === 'true') {
          const guestId = getOrCreateGuestUserId();
          const sessionVersion = ++sessionSequence;
          await hydrateProfileFromCloud(
            guestId,
            'demo-judge@ecoloop.app',
            'Judge Demo',
            get().activeRole,
            'guest',
            true,
            set,
            get().refreshData,
            sessionVersion
          );
        }

        supabase.auth.onAuthStateChange(async (event, session) => {
          if (event === 'SIGNED_IN' && session?.user) {
            localStorage.removeItem('ecoloop_demo_session');
            const u = session.user;
            const action = get().pendingAuthAction;
            const sessionVersion = ++sessionSequence;
            set({
              userId: getOrCreateDeviceUserId(),
              currentUser: null,
              selectedClaimForModal: null,
            });
            await hydrateProfileFromCloud(
              u.id,
              u.email || '',
              u.user_metadata?.full_name || u.email?.split('@')[0] || '',
              get().activeRole,
              'supabase',
              false,
              set,
              get().refreshData,
              sessionVersion
            );
            if (sessionVersion !== sessionSequence) return;
            set({ authModalOpen: false, pendingAuthAction: null });
            if (action) action();
          } else if (event === 'SIGNED_OUT') {
            sessionSequence += 1;
            const deviceId = getOrCreateDeviceUserId();
            set({
              userId: deviceId,
              currentUser: null,
              selectedClaimForModal: null,
              authModalOpen: false,
              pendingAuthAction: null,
            });
            await get().refreshData();
          }
        });
      } else if (localStorage.getItem('ecoloop_demo_session') === 'true') {
        const guestId = getOrCreateGuestUserId();
        const sessionVersion = ++sessionSequence;
        await hydrateProfileFromCloud(
          guestId,
          'demo-judge@ecoloop.app',
          'Judge Demo',
          get().activeRole,
          'guest',
          true,
          set,
          get().refreshData,
          sessionVersion
        );
      }

      if (supabase && isCloudConfigured) {
        startEcoLoopRealtime(
          () => {
            void get().refreshData();
          },
          (isLiveConnected) => set({ isLiveConnected })
        );
      }

      set({ isInitialized: true, isLoading: false });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to initialize network';
      set({ error: message, isLoading: false, isInitialized: true });
    }
  },

  refreshData: async () => {
    const requestId = ++refreshSequence;
    try {
      if (supabase && isCloudConfigured) {
        const [
          { data: cloudListings, error: lErr },
          { data: cloudClaims, error: cErr },
          { data: cloudProfiles },
        ] = await Promise.all([
          supabase
            .from('listings')
            .select('*')
            .order('created_at', { ascending: false }),
          supabase
            .from('claims')
            .select('*')
            .order('claimed_at', { ascending: false }),
          supabase.from('profiles').select('id, verified_store'),
        ]);

        if (requestId !== refreshSequence) return;

        const verifiedIds = new Set<string>(['demo-judge-01']);
        if (cloudProfiles) {
          for (const p of cloudProfiles) {
            if (p.verified_store && p.id) {
              verifiedIds.add(String(p.id));
            }
          }
        }
        const cur = get().currentUser;
        if (cur?.verifiedStore) {
          verifiedIds.add(cur.id);
        }

        if (!lErr && !cErr && cloudListings && cloudClaims) {
          const parsedListings = cloudListings.map(mapRowToListing);
          const parsedClaims = cloudClaims.map(mapRowToClaim);

          await db.transaction('rw', db.listings, db.claims, async () => {
            await db.listings.clear();
            await db.claims.clear();
            await db.listings.bulkPut(parsedListings);
            await db.claims.bulkPut(parsedClaims);
          });

          const impact = computeAggregateImpact(parsedListings, parsedClaims);
          if (requestId !== refreshSequence) return;
          const selectedClaim = get().selectedClaimForModal;
          set({
            listings: parsedListings,
            claims: parsedClaims,
            selectedClaimForModal: selectedClaim
              ? parsedClaims.find((claim) => claim.id === selectedClaim.id) || null
              : null,
            verifiedDonorIds: Array.from(verifiedIds),
            impact,
          });
          return;
        }
      }

      const [localListings, localClaims] = await Promise.all([
        db.listings.orderBy('createdAt').reverse().toArray(),
        db.claims.orderBy('claimedAt').reverse().toArray(),
      ]);

      const verifiedIds = new Set<string>(get().verifiedDonorIds);
      if (get().currentUser?.verifiedStore) {
        verifiedIds.add(get().currentUser!.id);
      }

      const impact = computeAggregateImpact(localListings, localClaims);
      if (requestId !== refreshSequence) return;
      const selectedClaim = get().selectedClaimForModal;
      set({
        listings: localListings,
        claims: localClaims,
        selectedClaimForModal: selectedClaim
          ? localClaims.find((claim) => claim.id === selectedClaim.id) || null
          : null,
        verifiedDonorIds: Array.from(verifiedIds),
        impact,
      });
    } catch (err) {
      console.error('[EcoLoop]: Sync error:', err);
    }
  },

  sweepExpiredListings: async () => {
    const now = Date.now();
    try {
      const transitions = get()
        .listings.map((listing) => ({
          listing,
          status: advanceListingStatus(listing, now),
        }))
        .filter(({ listing, status }) => status !== listing.status);
      if (transitions.length === 0) return;

      const advancedIds: string[] = [];
      if (supabase && isCloudConfigured) {
        for (const { listing, status } of transitions) {
          const { data, error } = await supabase
            .from('listings')
            .update({ status })
            .eq('id', listing.id)
            .eq('status', listing.status)
            .is('claimed_by_id', null)
            .select('id');
          if (error) throw new Error(error.message);
          if (data?.length) advancedIds.push(listing.id);
        }
      } else {
        advancedIds.push(...transitions.map(({ listing }) => listing.id));
      }

      if (advancedIds.length === 0) {
        await get().refreshData();
        return;
      }

      const statusById = new Map(
        transitions.map(({ listing, status }) => [listing.id, status])
      );
      await db.transaction('rw', db.listings, async () => {
        for (const listingId of advancedIds) {
          const status = statusById.get(listingId);
          if (status) await db.listings.update(listingId, { status });
        }
      });
      await get().refreshData();
    } catch (err) {
      console.error('[EcoLoop]: Expiry sweep error:', err);
    }
  },

  setUserLocation: (coords, label) => {
    localStorage.setItem(
      SAVED_LOCATION_KEY,
      JSON.stringify({ coords, label })
    );
    set({ userLocation: coords, locationLabel: label, locationError: null });
  },

  setLocationError: (err) => set({ locationError: err }),

  setActiveRole: (role) => {
    localStorage.setItem('ecoloop_active_role', role);
    set({
      activeRole: role,
      activeTab: role === 'donor' ? 'post' : 'browse',
    });
  },

  setUserName: (name) => {
    localStorage.setItem('ecoloop_user_name', name);
    set((s) => ({
      userName: name,
      currentUser: s.currentUser ? { ...s.currentUser, displayName: name } : null,
    }));
  },

  setActiveTab: (tab) => set({ activeTab: tab }),
  setSelectedClaimForModal: (claim) =>
    set({
      selectedClaimForModal: claim
        ? get().claims.find((current) => current.id === claim.id) || claim
        : null,
    }),
  setTrackedListing: (listing) => set({ trackedListing: listing }),

  setAuthModalOpen: (open, afterAuth) =>
    set({
      authModalOpen: open,
      pendingAuthAction: open ? afterAuth || null : null,
    }),

  signInWithGoogle: async () => {
    if (!supabase || !isCloudConfigured) {
      throw new Error('Supabase cloud is not configured.');
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (error) throw new Error(error.message);
  },

  signInAsDemo: async () => {
    const guestId = getOrCreateGuestUserId();
    localStorage.setItem('ecoloop_demo_session', 'true');
    const sessionVersion = ++sessionSequence;
    set({
      userId: getOrCreateDeviceUserId(),
      currentUser: null,
      selectedClaimForModal: null,
    });
    await hydrateProfileFromCloud(
      guestId,
      'demo-judge@ecoloop.app',
      'Judge Demo',
      get().activeRole,
      'guest',
      true,
      set,
      get().refreshData,
      sessionVersion
    );
    if (sessionVersion !== sessionSequence) return;

    const action = get().pendingAuthAction;
    set({ authModalOpen: false, pendingAuthAction: null, error: null });
    if (action) action();
  },

  signOutAccount: async () => {
    sessionSequence += 1;
    localStorage.removeItem('ecoloop_demo_session');
    const supabaseClient = supabase;
    const shouldSignOutFromSupabase =
      supabaseClient !== null &&
      isCloudConfigured &&
      get().currentUser?.authMode === 'supabase';
    const deviceId = getOrCreateDeviceUserId();
    set({
      userId: deviceId,
      currentUser: null,
      selectedClaimForModal: null,
      authModalOpen: false,
      pendingAuthAction: null,
    });

    if (shouldSignOutFromSupabase && supabaseClient) {
      await supabaseClient.auth.signOut();
    }
    await get().refreshData();
  },

  setSearchQuery: (searchQuery) =>
    set((state) => ({ filters: { ...state.filters, searchQuery } })),

  setCategoryFilter: (category) =>
    set((state) => ({ filters: { ...state.filters, category } })),

  toggleDietaryTag: (tag) =>
    set((state) => {
      const exists = state.filters.dietaryTags.includes(tag);
      const dietaryTags = exists
        ? state.filters.dietaryTags.filter((t) => t !== tag)
        : [...state.filters.dietaryTags, tag];
      return { filters: { ...state.filters, dietaryTags } };
    }),

  setMaxDistance: (maxDistanceKm) =>
    set((state) => ({ filters: { ...state.filters, maxDistanceKm } })),

  setSortBy: (sortBy) =>
    set((state) => ({ filters: { ...state.filters, sortBy } })),

  resetFilters: () => set({ filters: DEFAULT_FILTERS }),

  addListing: async (input: CreateListingInput) => {
    if (!input.imageUrl?.trim()) {
      const message = 'A food photo is required before publishing a surplus listing.';
      set({ error: message });
      throw new Error(message);
    }
    if (
      !isFoodInspectionApproved(
        input.foodInspection,
        input.manualFoodConfirmed
      )
    ) {
      const message =
        input.foodInspection.source === 'fallback'
          ? 'Confirm that the food is edible and safe before publishing.'
          : input.foodInspection.safetyReason ||
            'This image does not appear to show edible surplus food.';
      set({ error: message });
      throw new Error(message);
    }

    const { userId: storedUserId, currentUser } = get();
    const userId = currentUser?.id || storedUserId;

    if (!currentUser) {
      get().setAuthModalOpen(true, () => {
        get().addListing(input);
      });
      return null;
    }

    const capKg = currentUser.maxWeightCapKg;
    if (!currentUser.verifiedStore && input.weightKg > capKg) {
      const msg = `Unverified Community Donor limit is ${capKg} kg. Verify your store badge to publish up to 50 kg.`;
      set({ error: msg });
      throw new Error(msg);
    }

    const now = Date.now();
    const { co2SavedKg, estimatedMeals } = calculateListingImpact(input.weightKg);

    const newListing: SurplusListing = {
      id: `lst-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      donorId: userId,
      donorName: input.donorName.trim(),
      donorType: input.donorType,
      title: input.title.trim(),
      description: input.description.trim(),
      category: input.category,
      dietaryTags: input.dietaryTags,
      weightKg: input.weightKg,
      estimatedMeals,
      co2SavedKg,
      createdAt: now,
      expiresAt: now + input.expiryHours * 60 * 60 * 1000,
      pickupWindow: input.pickupWindow.trim(),
      location: {
        lat: input.coordinates.lat,
        lng: input.coordinates.lng,
        address: input.address.trim(),
        neighborhood: input.neighborhood.trim(),
      },
      status: 'available',
      autoRouteToShelter: input.autoRouteToShelter,
      storageRequirement: input.storageRequirement,
      imageUrl: input.imageUrl,
    };

    if (supabase && isCloudConfigured) {
      const { error } = await supabase
        .from('listings')
        .insert(mapListingToRow(newListing));
      if (error) throw new Error(error.message);
    }

    await db.listings.put(newListing);
    await get().refreshData();
    set({ activeTab: 'browse', error: null });
    return newListing;
  },

  updateListing: async (listingId, input) => {
    const currentUser = get().currentUser;
    if (!currentUser) {
      const message = 'Sign in as the store owner to edit this listing.';
      set({ error: message });
      throw new Error(message);
    }
    if (!input.imageUrl?.trim()) {
      const message = 'A food photo is required for this listing.';
      set({ error: message });
      throw new Error(message);
    }
    if (
      !Number.isFinite(input.weightKg) ||
      input.weightKg < 0.5 ||
      input.weightKg > currentUser.maxWeightCapKg
    ) {
      const message = `Listing weight must be between 0.5 kg and your ${currentUser.maxWeightCapKg} kg publishing limit.`;
      set({ error: message });
      throw new Error(message);
    }
    if (
      !Number.isFinite(input.expiryHours) ||
      input.expiryHours < 0.5 ||
      input.expiryHours > 48
    ) {
      const message = 'Listing expiry must be between 0.5 and 48 hours.';
      set({ error: message });
      throw new Error(message);
    }

    const validateEditableListing = (listing: SurplusListing) => {
      if (listing.donorId !== currentUser.id) {
        throw new Error('Only the store owner can edit this listing.');
      }
      if (
        listing.status !== 'available' ||
        listing.claimedById ||
        listing.expiresAt <= Date.now()
      ) {
        throw new Error(
          'This listing can no longer be edited because it is claimed or has moved to another stage.'
        );
      }
      if (input.imageUrl !== listing.imageUrl) {
        if (!input.foodInspection) {
          throw new Error(
            'The replacement photo must be inspected before saving.'
          );
        }
        if (
          !isFoodInspectionApproved(
            input.foodInspection,
            input.manualFoodConfirmed ?? false
          )
        ) {
          throw new Error(
            input.foodInspection.source === 'fallback'
              ? 'Confirm that the replacement food is edible and safe before saving.'
              : input.foodInspection.safetyReason ||
                'The replacement photo must be confirmed as edible food before saving.'
          );
        }
      }
    };

    const buildUpdatedListing = (
      listing: SurplusListing
    ): SurplusListing => {
      const now = Date.now();
      const { co2SavedKg, estimatedMeals } = calculateListingImpact(
        input.weightKg
      );
      return {
        ...listing,
        title: input.title.trim(),
        description: input.description.trim(),
        category: input.category,
        dietaryTags: input.dietaryTags,
        weightKg: input.weightKg,
        estimatedMeals,
        co2SavedKg,
        expiresAt: now + input.expiryHours * 60 * 60 * 1000,
        pickupWindow: input.pickupWindow.trim(),
        location: {
          lat: input.coordinates.lat,
          lng: input.coordinates.lng,
          address: input.address.trim(),
          neighborhood: input.neighborhood.trim(),
        },
        autoRouteToShelter: input.autoRouteToShelter,
        storageRequirement: input.storageRequirement,
        imageUrl: input.imageUrl,
      };
    };

    try {
      let updatedListing: SurplusListing;
      if (supabase && isCloudConfigured) {
        const now = Date.now();
        const { data: row, error: lookupError } = await supabase
          .from('listings')
          .select('*')
          .eq('id', listingId)
          .eq('donor_id', currentUser.id)
          .eq('status', 'available')
          .is('claimed_by_id', null)
          .gt('expires_at', now)
          .maybeSingle();
        if (lookupError) throw new Error(lookupError.message);
        if (!row) {
          throw new Error(
            'This listing is not available to edit. Only its owner can edit an unclaimed listing.'
          );
        }

        const existingListing = mapRowToListing(row);
        validateEditableListing(existingListing);
        updatedListing = buildUpdatedListing(existingListing);
        const { data, error } = await supabase
          .from('listings')
          .update({
            title: updatedListing.title,
            description: updatedListing.description,
            category: updatedListing.category,
            dietary_tags: updatedListing.dietaryTags,
            weight_kg: updatedListing.weightKg,
            estimated_meals: updatedListing.estimatedMeals,
            co2_saved_kg: updatedListing.co2SavedKg,
            expires_at: updatedListing.expiresAt,
            pickup_window: updatedListing.pickupWindow,
            lat: updatedListing.location.lat,
            lng: updatedListing.location.lng,
            address: updatedListing.location.address,
            neighborhood: updatedListing.location.neighborhood,
            auto_route_to_shelter: updatedListing.autoRouteToShelter,
            storage_requirement: updatedListing.storageRequirement,
            image_url: updatedListing.imageUrl,
          })
          .eq('id', listingId)
          .eq('donor_id', currentUser.id)
          .eq('status', 'available')
          .is('claimed_by_id', null)
          .gt('expires_at', Date.now())
          .select('id');
        if (error) throw new Error(error.message);
        if (!data?.length) {
          throw new Error(
            'This listing was claimed or moved to another stage before the edit could be saved.'
          );
        }
        await db.listings.put(updatedListing);
      } else {
        await db.transaction('rw', db.listings, async () => {
          const existingListing = await db.listings.get(listingId);
          if (!existingListing) {
            throw new Error('This listing could not be found.');
          }
          validateEditableListing(existingListing);
          updatedListing = buildUpdatedListing(existingListing);
          await db.listings.put(updatedListing);
        });
      }

      await get().refreshData();
      set({ error: null });
      return updatedListing!;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update listing.';
      set({ error: message });
      throw new Error(message);
    }
  },

  claimListing: async (
    listingId: string,
    consumerName?: string,
    allowDonorRole = false
  ) => {
    const { userId: storedUserId, userName, currentUser, activeRole } = get();
    const userId = currentUser?.id || storedUserId;
    const activeActorId = currentUser?.id ?? null;

    if (
      !allowDonorRole &&
      activeActorId &&
      get().listings.some(
        (listing) =>
          listing.id === listingId && listing.donorId === activeActorId
      )
    ) {
      const message = 'You cannot claim your own listing.';
      set({ error: message });
      return null;
    }

    if (!currentUser) {
      get().setAuthModalOpen(true, () => {
        get().claimListing(listingId, consumerName, allowDonorRole);
      });
      return null;
    }

    if (activeRole === 'donor' && !allowDonorRole) {
      set({ error: 'Switch to Consumer Mode to claim surplus food.' });
      return null;
    }

    set({ error: null });
    const claimant =
      consumerName?.trim() ||
      currentUser.displayName ||
      userName.trim() ||
      'Community Consumer';
    const now = Date.now();
    const pickupCode = generatePickupCode();

    try {
      const todayClaimCount = await getTodayClaimCount(userId);
      if (todayClaimCount >= DAILY_CLAIM_LIMIT) {
        const message = `You have reached your daily claim limit of ${DAILY_CLAIM_LIMIT} items. Come back tomorrow!`;
        set({ error: message });
        return null;
      }

      const target = get().listings.find((l) => l.id === listingId);
      if (
        !target ||
        (target.status !== 'available' && target.status !== 'ngo_available') ||
        target.expiresAt <= Date.now()
      ) {
        throw new Error('This listing has just been claimed by someone else.');
      }

      const newClaim: ClaimRecord = {
        id: `clm-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        listingId: target.id,
        listingTitle: target.title,
        donorName: target.donorName,
        receiverId: userId,
        receiverName: claimant,
        claimedAt: now,
        pickupCode,
        status: 'pending_pickup',
        weightKg: target.weightKg,
        co2SavedKg: target.co2SavedKg,
        mealsSaved: target.estimatedMeals,
      };

      if (supabase && isCloudConfigured) {
        const { error: claimErr } = await supabase.rpc(
          'claim_surplus_listing',
          {
            p_claim_id: newClaim.id,
            p_listing_id: target.id,
            p_receiver_id: userId,
            p_receiver_name: claimant,
            p_pickup_code: pickupCode,
          }
        );
        if (claimErr) throw new Error(claimErr.message);
      }

      await db.transaction('rw', db.listings, db.claims, async () => {
        await db.listings.update(listingId, {
          status: 'claimed',
          claimedById: userId,
          claimedByName: claimant,
          claimedAt: now,
          pickupCode,
        });
        await db.claims.put(newClaim);
      });

      await get().refreshData();
      set({ selectedClaimForModal: newClaim });
      return newClaim;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to claim listing';
      set({ error: message });
      return null;
    }
  },

  compostListing: async (listingId: string) => {
    const { currentUser } = get();
    if (!currentUser) {
      get().setAuthModalOpen(true, () => {
        void get().compostListing(listingId);
      });
      return false;
    }

    set({ error: null });
    try {
      const target = get().listings.find((listing) => listing.id === listingId);
      if (!target || target.status !== 'available_for_compost') {
        throw new Error('This listing is no longer available for composting.');
      }

      const compostedAt = Date.now();
      if (supabase && isCloudConfigured) {
        const { error } = await supabase.rpc('compost_surplus_listing', {
          p_listing_id: listingId,
          p_composter_id: currentUser.id,
        });
        if (error) throw new Error(error.message);
      } else {
        await db.transaction('rw', db.listings, async () => {
          const currentListing = await db.listings.get(listingId);
          if (!currentListing || currentListing.status !== 'available_for_compost') {
            throw new Error('This listing is no longer available for composting.');
          }
          await db.listings.update(listingId, {
            status: 'composted',
            compostedById: currentUser.id,
            compostedAt,
          });
        });
      }

      if (supabase && isCloudConfigured) {
        await db.listings.update(listingId, {
          status: 'composted',
          compostedById: currentUser.id,
          compostedAt,
        });
      }
      await get().refreshData();
      return true;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to record compost recovery.';
      set({ error: message });
      return false;
    }
  },

  verifyPickupCode: async (claimId: string, enteredCode: string) => {
    const normalizedInput = enteredCode.trim().toUpperCase();
    const now = Date.now();
    const { userId: storedUserId, userName, listings, currentUser } = get();
    const userId = currentUser?.id || storedUserId;

    try {
      const claim = get().claims.find((c) => c.id === claimId);
      if (!claim) return false;

      const parentListing = listings.find((l) => l.id === claim.listingId);
      const isStoreOwner =
        parentListing &&
        (parentListing.donorId === userId ||
          (userName.trim() !== '' &&
            parentListing.donorName.toLowerCase() ===
              userName.trim().toLowerCase()));

      if (!isStoreOwner) {
        set({ error: 'Only the store that created this listing can verify pickup QR/codes.' });
        return false;
      }

      if (claim.pickupCode.toUpperCase() !== normalizedInput) {
        return false;
      }

      if (supabase && isCloudConfigured) {
        const [{ error: claimError }, { error: listingError }] = await Promise.all([
          supabase
            .from('claims')
            .update({ status: 'verified_complete', completed_at: now })
            .eq('id', claimId),
          supabase
            .from('listings')
            .update({ status: 'completed' })
            .eq('id', claim.listingId),
        ]);
        if (claimError || listingError) {
          throw new Error(
            claimError?.message || listingError?.message || 'Pickup verification failed.'
          );
        }
      }

      await db.transaction('rw', db.listings, db.claims, async () => {
        await db.claims.update(claimId, {
          status: 'verified_complete',
          completedAt: now,
        });
        await db.listings.update(claim.listingId, {
          status: 'completed',
        });
      });

      await get().refreshData();
      const updated = get().claims.find((c) => c.id === claimId) || null;
      set({ selectedClaimForModal: updated });
      return true;
    } catch (err) {
      console.error('[EcoLoop]: Error verifying pickup code:', err);
      return false;
    }
  },

  cancelClaim: async (claimId: string) => {
    try {
      const claim = get().claims.find((c) => c.id === claimId);
      if (!claim) return;
      const listing = get().listings.find((item) => item.id === claim.listingId);
      const restoredStatus = listing
        ? advanceListingStatus(
            { ...listing, status: 'available', claimedById: undefined },
            Date.now()
          )
        : 'available';

      if (supabase && isCloudConfigured) {
        const [{ error: claimError }, { error: listingError }] = await Promise.all([
          supabase
            .from('claims')
            .update({ status: 'cancelled' })
            .eq('id', claimId),
          supabase
            .from('listings')
            .update({
              status: restoredStatus,
              claimed_by_id: null,
              claimed_by_name: null,
              claimed_at: null,
              pickup_code: null,
            })
            .eq('id', claim.listingId),
        ]);
        if (claimError || listingError) {
          throw new Error(
            claimError?.message || listingError?.message || 'Claim cancellation failed.'
          );
        }
      }

      await db.transaction('rw', db.listings, db.claims, async () => {
        await db.claims.update(claimId, { status: 'cancelled' });
        await db.listings.update(claim.listingId, {
          status: restoredStatus,
          claimedById: undefined,
          claimedByName: undefined,
          claimedAt: undefined,
          pickupCode: undefined,
        });
      });

      await get().refreshData();
      set({ selectedClaimForModal: null });
    } catch (err) {
      console.error('[EcoLoop]: Failed to cancel claim:', err);
    }
  },

  deleteOrReportListing: async (listingId: string) => {
    const { userId: storedUserId, userName, listings, currentUser } = get();
    const userId = currentUser?.id || storedUserId;
    try {
      const target = listings.find((l) => l.id === listingId);
      const isOwner =
        target &&
        (target.donorId === userId ||
          (userName.trim() !== '' &&
            target.donorName.toLowerCase() === userName.trim().toLowerCase()));

      if (!isOwner) {
        set({ error: 'Only the store owner who published this listing can delete it.' });
        return;
      }

      if (supabase && isCloudConfigured) {
        await supabase.from('listings').delete().eq('id', listingId);
      }
      await db.listings.delete(listingId);
      await get().refreshData();
    } catch (err) {
      console.error('[EcoLoop]: Failed to remove listing:', err);
    }
  },

  getMyConsumerClaims: () => {
    const { claims, currentUser } = get();
    const activeActorId = currentUser?.id ?? null;
    if (!activeActorId) return [];
    return claims.filter((c) => c.receiverId === activeActorId);
  },

  getIncomingStoreClaims: () => {
    const { claims, listings, currentUser } = get();
    const activeActorId = currentUser?.id ?? null;
    if (!activeActorId) return [];
    const myStoreListingIds = new Set(
      listings
        .filter((l) => l.donorId === activeActorId)
        .map((l) => l.id)
    );
    return claims.filter((c) => myStoreListingIds.has(c.listingId));
  },

  getFilteredListings: () => {
    const { listings, filters, verifiedDonorIds } = get();
    const now = Date.now();
    const verifiedSet = new Set(verifiedDonorIds);

    return listings
      .filter((item) => {
        if (
          item.status !== 'available' ||
          item.expiresAt <= now ||
          item.claimedById
        ) {
          return false;
        }

        if (filters.category !== 'all' && item.category !== filters.category) {
          return false;
        }

        if (filters.dietaryTags.length > 0) {
          const hasAllTags = filters.dietaryTags.every((tag) =>
            item.dietaryTags.includes(tag)
          );
          if (!hasAllTags) return false;
        }

        if (filters.searchQuery.trim() !== '') {
          const q = filters.searchQuery.toLowerCase();
          const matchTitle = item.title.toLowerCase().includes(q);
          const matchDonor = item.donorName.toLowerCase().includes(q);
          const matchNeighborhood = item.location.neighborhood
            .toLowerCase()
            .includes(q);
          const matchAddress = item.location.address.toLowerCase().includes(q);
          const matchDesc = item.description.toLowerCase().includes(q);
          if (
            !matchTitle &&
            !matchDonor &&
            !matchNeighborhood &&
            !matchAddress &&
            !matchDesc
          ) {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        const aVer = verifiedSet.has(a.donorId) ? 1 : 0;
        const bVer = verifiedSet.has(b.donorId) ? 1 : 0;
        if (aVer !== bVer) return bVer - aVer;
        return a.expiresAt - b.expiresAt;
      });
  },
}));