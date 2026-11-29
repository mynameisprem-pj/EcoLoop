// src/App.tsx
import React, {
  Suspense,
  lazy,
  useEffect,
  useState,
  useMemo,
  useCallback,
} from 'react';
import {
  MapPin,
  Home,
  Map as MapIcon,
  PackageOpen,
  BarChart3,
  PlusCircle,
  Search,
  LocateFixed,
  Store,
  ShoppingBag,
  UserCheck,
  HeartHandshake,
  Recycle,
} from 'lucide-react';
import { useEcoStore } from './store/useEcoStore';
import { SurplusCard } from './components/dashboard/SurplusCard';
import { QrHandoffModal } from './components/modals/QrHandoffModal';
import { AuthModal } from './components/auth/AuthModal';
import { EcoLoopLogo } from './components/common/EcoLoopLogo';
import {
  getSavedLocation,
  requestBrowserGps,
  reverseGeocode,
  searchAddressCoordinates,
  calculateDistanceKm,
} from './utils/geoUtils';
import type { FoodCategory, SurplusListing } from './types';

const LiveStreetMap = lazy(() =>
  import('./components/dashboard/LiveStreetMap').then((module) => ({
    default: module.LiveStreetMap,
  }))
);
const PostListingForm = lazy(() =>
  import('./components/dashboard/PostListingForm').then((module) => ({
    default: module.PostListingForm,
  }))
);
const MyClaimsView = lazy(() =>
  import('./components/dashboard/MyClaimsView').then((module) => ({
    default: module.MyClaimsView,
  }))
);
const ImpactAnalyticsView = lazy(() =>
  import('./components/analytics/ImpactAnalyticsView').then((module) => ({
    default: module.ImpactAnalyticsView,
  }))
);

const DEFAULT_COORDS = { lat: 27.7172, lng: 85.324 };

export function App() {
  const {
    initializeStore,
    isInitialized,
    isLiveConnected,
    activeTab,
    setActiveTab,
    trackedListing,
    setTrackedListing,
    activeRole,
    setActiveRole,
    currentUser,
    listings,
    setAuthModalOpen,
    userLocation,
    locationLabel,
    setUserLocation,
    setLocationError,
    claimListing,
    compostListing,
    getFilteredListings,
    getMyConsumerClaims,
    getIncomingStoreClaims,
    filters,
    setCategoryFilter,
    setSearchQuery,
    sweepExpiredListings,
  } = useEcoStore();

  const [viewMode, setViewMode] = useState<'listings' | 'map'>('listings');
  const [isLocating, setIsLocating] = useState<boolean>(true);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState<boolean>(false);
  const [customCityQuery, setCustomCityQuery] = useState<string>('');
  const [editingListing, setEditingListing] = useState<SurplusListing | null>(
    null
  );
  const accountAvatarLetter = (
    currentUser?.displayName.trim() ||
    currentUser?.email ||
    'U'
  )
    .charAt(0)
    .toUpperCase();

  const detectLiveGpsLocation = useCallback(async () => {
    try {
      const coords = await requestBrowserGps();
      const resolved = await reverseGeocode(coords);
      const cleanLabel =
        resolved.cityOrArea && resolved.cityOrArea !== 'Unknown'
          ? resolved.cityOrArea
          : `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`;
      setUserLocation({ lat: coords.lat, lng: coords.lng }, cleanLabel);
      setLocationError(null);
    } catch (err) {
      setLocationError(
        err instanceof Error ? err.message : 'Location permission needed'
      );
    } finally {
      setIsLocating(false);
    }
  }, [setUserLocation, setLocationError]);

  useEffect(() => {
    const savedLocation = getSavedLocation();
    if (savedLocation) {
      setUserLocation(savedLocation.coords, savedLocation.label);
    }
    initializeStore();
    detectLiveGpsLocation();

    const sweepTimer = setInterval(() => {
      sweepExpiredListings();
    }, 10000);
    return () => clearInterval(sweepTimer);
  }, [
    initializeStore,
    sweepExpiredListings,
    detectLiveGpsLocation,
    setUserLocation,
  ]);

  const handleManualLocationSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customCityQuery.trim()) return;
    setIsLocating(true);
    const result = await searchAddressCoordinates(customCityQuery.trim());
    setIsLocating(false);
    if (result) {
      setUserLocation({ lat: result.lat, lng: result.lng }, result.cityOrArea);
      setShowLocationPicker(false);
      setCustomCityQuery('');
    }
  };

  const rawFilteredListings = getFilteredListings();
  const liveListings = useMemo(() => {
    return rawFilteredListings
      .map((item) => {
        const hasValidUserCoords =
          userLocation && (userLocation.lat !== 0 || userLocation.lng !== 0);
        const distanceKm = hasValidUserCoords
          ? calculateDistanceKm(userLocation, {
              lat: item.location.lat,
              lng: item.location.lng,
            })
          : undefined;

        return {
          ...item,
          location: {
            ...item.location,
            distanceKm,
          },
        };
      })
      .sort(
        (a, b) =>
          (a.location.distanceKm ?? 9999) - (b.location.distanceKm ?? 9999)
      );
  }, [rawFilteredListings, userLocation]);

  const myScopedClaims =
    activeRole === 'donor' ? getIncomingStoreClaims() : getMyConsumerClaims();
  const pendingClaimsCount = myScopedClaims.filter(
    (c) => c.status === 'pending_pickup'
  ).length;
  const shelterListings = listings.filter(
    (listing) => listing.status === 'ngo_available'
  );
  const compostListings = listings.filter(
    (listing) => listing.status === 'available_for_compost'
  );

  const handleRescueClaim = async (listingId: string) => {
    setClaimError(null);
    const claim = await claimListing(listingId);
    if (claim) {
      setActiveTab('claims');
    } else {
      setClaimError(useEcoStore.getState().error);
    }
  };

  const handleShelterClaim = async (listingId: string) => {
    setClaimError(null);
    const claim = await claimListing(listingId, undefined, true);
    if (claim) {
      setActiveTab('claims');
    } else {
      setClaimError(useEcoStore.getState().error);
    }
  };

  const handleCompostListing = async (listingId: string) => {
    setClaimError(null);
    const composted = await compostListing(listingId);
    if (!composted) {
      setClaimError(useEcoStore.getState().error);
    }
  };

  const handleTrackListingOnMap = (listing: SurplusListing) => {
    setTrackedListing(listing);
    setActiveTab('browse');
    setViewMode('map');
  };

  const handleEditListing = (listing: SurplusListing) => {
    setEditingListing(listing);
    setActiveTab('post');
  };

  const handleNewListing = () => {
    setEditingListing(null);
    setActiveTab('post');
  };

  const activeMapCenter = useMemo(() => {
    if (userLocation && (userLocation.lat !== 0 || userLocation.lng !== 0)) {
      return userLocation;
    }
    if (liveListings.length > 0) {
      return {
        lat: liveListings[0].location.lat,
        lng: liveListings[0].location.lng,
      };
    }
    return DEFAULT_COORDS;
  }, [userLocation, liveListings]);

  if (!isInitialized) {
    return (
      <div className="min-h-screen bg-[#061411] text-white flex items-center justify-center p-4">
        <div className="flex items-center gap-3 text-emerald-400 font-semibold text-sm">
          <EcoLoopLogo size={32} className="w-8 h-8" />
          <span>Loading EcoLoop...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#07221B] via-[#081514] to-[#090D16] text-slate-100 pb-24 lg:pb-12 overflow-x-hidden">
      <div className="fixed top-0 right-0 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* 320px-Safe Single-Line Topbar */}
      <header className="sticky top-0 z-30 bg-[#071A15]/95 backdrop-blur-xl border-b border-white/10">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-2">
          {/* Left: Brand + Location */}
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                setActiveTab('browse');
                setViewMode('listings');
              }}
              className="flex items-center gap-1.5 sm:gap-2 text-left cursor-pointer shrink-0"
            >
              <EcoLoopLogo size={28} className="w-7 h-7 sm:w-8 sm:h-8" />
              <div className="flex items-center gap-1">
                <span className="text-base sm:text-xl font-extrabold tracking-tight text-white">
                  Eco<span className="text-emerald-400">Loop</span>
                </span>
                <span
                  title={isLiveConnected ? 'Live Cloud Connected' : 'Offline Mode'}
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isLiveConnected ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
              </div>
            </button>

            <div className="relative min-w-0">
              <button
                type="button"
                onClick={() => setShowLocationPicker((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-medium text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-full transition-colors cursor-pointer max-w-[84px] sm:max-w-[160px]"
              >
                <MapPin className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{locationLabel}</span>
                <LocateFixed
                  className={`w-3 h-3 text-emerald-400 shrink-0 ${
                    isLocating ? 'animate-spin' : ''
                  }`}
                />
              </button>

              {showLocationPicker && (
                <div className="absolute left-0 mt-2 w-64 sm:w-72 rounded-2xl bg-[#0D1916] border border-emerald-500/40 p-3 shadow-2xl z-50 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsLocating(true);
                      detectLiveGpsLocation();
                      setShowLocationPicker(false);
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-bold text-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <LocateFixed className="w-3.5 h-3.5" /> Refresh Exact GPS
                  </button>
                  <form
                    onSubmit={handleManualLocationSearch}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      placeholder="Search city or street..."
                      value={customCityQuery}
                      onChange={(e) => setCustomCityQuery(e.target.value)}
                      className="flex-1 min-w-0 rounded-xl bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white placeholder-slate-400 focus:border-emerald-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold shrink-0 cursor-pointer"
                    >
                      Set
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>

          {/* Center: Desktop Navigation */}
          <nav className="hidden lg:flex items-center gap-1 bg-black/35 p-1 rounded-2xl border border-white/10">
            <button
              type="button"
              onClick={() => setActiveTab('browse')}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'browse'
                  ? 'bg-emerald-500 text-slate-950 shadow-md'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Home className="w-3.5 h-3.5" /> Marketplace
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('claims')}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'claims'
                  ? 'bg-emerald-500 text-slate-950 shadow-md'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <PackageOpen className="w-3.5 h-3.5" />
              {activeRole === 'donor' ? 'Store Orders' : 'My Pickups'}
              {pendingClaimsCount > 0 && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                  {pendingClaimsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'analytics'
                  ? 'bg-emerald-500 text-slate-950 shadow-md'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" /> Impact
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('shelters')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'shelters'
                  ? 'bg-emerald-500 text-slate-950 shadow-md'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <HeartHandshake className="w-3.5 h-3.5" /> Shelters
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('compost')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'compost'
                  ? 'bg-lime-400 text-slate-950 shadow-md'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Recycle className="w-3.5 h-3.5" /> Compost
            </button>

            {activeRole === 'donor' && (
              <button
                type="button"
                onClick={handleNewListing}
                className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'post'
                    ? 'bg-emerald-500 text-slate-950 shadow-md'
                    : 'text-emerald-400 hover:bg-emerald-500/10'
                }`}
              >
                <PlusCircle className="w-3.5 h-3.5" /> Publish Food
              </button>
            )}
          </nav>

          {/* Right: Role Switch + Account */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() =>
                setActiveRole(activeRole === 'donor' ? 'receiver' : 'donor')
              }
              className="inline-flex items-center gap-1 px-2 py-1 sm:px-3 sm:py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-[11px] sm:text-xs font-bold text-emerald-300 transition-all cursor-pointer shrink-0"
            >
              {activeRole === 'donor' ? (
                <>
                  <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
                  <span>Store</span>
                </>
              ) : (
                <>
                  <ShoppingBag className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
                  <span className="hidden sm:inline">Consumer</span>
                  <span className="sm:hidden">Shop</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] sm:text-xs font-semibold text-white cursor-pointer shrink-0"
              title={currentUser ? currentUser.displayName : 'Sign In'}
            >
              {currentUser?.authMode === 'supabase' ? (
                <span className="inline-flex w-5 h-5 sm:w-6 sm:h-6 items-center justify-center rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] sm:text-xs font-extrabold text-emerald-200 shrink-0">
                  {accountAvatarLetter}
                </span>
              ) : (
                <UserCheck className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
              )}
              <span className="hidden md:inline">
                {currentUser ? currentUser.displayName.split(' ')[0] : 'Sign In'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-6">
        {claimError && (
          <p
            role="alert"
            className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            {claimError}
          </p>
        )}
        {activeTab === 'browse' && (
          <div className="space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#101B18]/85 border border-emerald-500/25 p-3 rounded-2xl backdrop-blur-xl">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search stores, food items, or streets..."
                  value={filters.searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-xl bg-black/40 border border-white/15 pl-10 pr-4 py-2 text-sm text-white placeholder-slate-400 focus:border-emerald-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
                {(
                  [
                    'all',
                    'produce',
                    'bakery',
                    'prepared_meals',
                    'dairy',
                    'pantry',
                  ] as (FoodCategory | 'all')[]
                ).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize shrink-0 transition-all cursor-pointer ${
                      filters.category === cat
                        ? 'bg-emerald-500 text-slate-950 font-bold shadow-sm'
                        : 'bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {cat.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 p-1 rounded-full bg-[#111C19]/90 border border-white/15 lg:hidden">
              <button
                type="button"
                onClick={() => setViewMode('listings')}
                className={`py-2 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  viewMode === 'listings'
                    ? 'bg-[#2A3733] text-white shadow-inner border border-white/10'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Listings ({liveListings.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('map')}
                className={`py-2 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  viewMode === 'map'
                    ? 'bg-[#2A3733] text-white shadow-inner border border-white/10'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Live Map
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div
                className={`lg:col-span-7 space-y-3.5 min-w-0 ${
                  viewMode === 'map' ? 'hidden lg:block' : 'block'
                }`}
              >
                {liveListings.length === 0 ? (
                  <div className="rounded-2xl bg-[#101B18]/85 border border-emerald-500/25 p-10 text-center space-y-3">
                    <Store className="w-10 h-10 text-emerald-400 mx-auto opacity-80" />
                    <h3 className="text-base font-bold text-white">
                      No Active Surplus Listings Nearby
                    </h3>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      Local bakeries, grocery stores, and restaurants can publish unsold surplus inventory in real time.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveRole('donor');
                        handleNewListing();
                      }}
                      className="mt-2 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-extrabold uppercase tracking-wider cursor-pointer"
                    >
                      <PlusCircle className="w-4 h-4" /> Publish First Listing
                    </button>
                  </div>
                ) : (
                  liveListings.map((listing) => (
                    <SurplusCard
                      key={listing.id}
                      listing={listing}
                      onClaim={handleRescueClaim}
                      onTrackOnMap={handleTrackListingOnMap}
                      onEdit={handleEditListing}
                    />
                  ))
                )}
              </div>

              <div
                className={`lg:col-span-5 lg:sticky lg:top-24 min-w-0 ${
                  viewMode === 'listings' ? 'hidden lg:block' : 'block'
                }`}
              >
                <Suspense fallback={null}>
                  <LiveStreetMap
                    listings={liveListings}
                    userLocation={activeMapCenter}
                    trackedListing={trackedListing}
                    onClearTracking={() => setTrackedListing(null)}
                    onClaim={handleRescueClaim}
                    isVisible={viewMode === 'map'}
                  />
                </Suspense>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'post' && (
          <div className="max-w-2xl mx-auto">
            <Suspense fallback={null}>
              <PostListingForm
                key={editingListing?.id ?? 'new'}
                initialListing={editingListing ?? undefined}
                onCancel={() => {
                  setEditingListing(null);
                  setActiveTab('browse');
                }}
                onSaved={() => {
                  setEditingListing(null);
                  setActiveTab('browse');
                }}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'shelters' && (
          <section className="max-w-5xl mx-auto space-y-4">
            <div className="rounded-2xl bg-[#101B18]/85 border border-emerald-500/25 p-5">
              <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                <HeartHandshake className="w-5 h-5 text-emerald-400" />
                Shelter & Community Kitchen Offers
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Food with 30 minutes or less remaining is offered here before it moves to organic recovery.
              </p>
            </div>
            {shelterListings.length === 0 ? (
              <p className="rounded-2xl bg-[#101B18]/85 border border-white/10 p-8 text-center text-sm text-slate-400">
                No listings are currently available to local shelters or community kitchens.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {shelterListings.map((listing) => (
                  <SurplusCard
                    key={listing.id}
                    listing={listing}
                    claimMode="shelter"
                    onClaim={handleShelterClaim}
                    onTrackOnMap={handleTrackListingOnMap}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab === 'compost' && (
          <section className="max-w-5xl mx-auto space-y-4">
            <div className="rounded-2xl bg-[#101B18]/85 border border-lime-500/25 p-5">
              <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                <Recycle className="w-5 h-5 text-lime-300" />
                Compost & Organic Recovery
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Expired, unclaimed food is listed here for logged-in community members to divert into compost.
              </p>
            </div>
            {compostListings.length === 0 ? (
              <p className="rounded-2xl bg-[#101B18]/85 border border-white/10 p-8 text-center text-sm text-slate-400">
                No food is currently waiting for compost recovery.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {compostListings.map((listing) => (
                  <SurplusCard
                    key={listing.id}
                    listing={listing}
                    claimMode="compost"
                    onClaim={handleCompostListing}
                    onTrackOnMap={handleTrackListingOnMap}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab === 'claims' && (
          <div className="max-w-3xl mx-auto">
            <Suspense fallback={null}>
              <MyClaimsView onTrackClaimedListing={handleTrackListingOnMap} />
            </Suspense>
          </div>
        )}

        {activeTab === 'analytics' && (
          <div className="max-w-4xl mx-auto">
            <Suspense fallback={null}>
              <ImpactAnalyticsView />
            </Suspense>
          </div>
        )}
      </main>

      {/* Mobile Bottom Dock */}
      <nav className="lg:hidden fixed bottom-4 inset-x-3 max-w-md mx-auto h-16 rounded-3xl bg-[#131D1B]/95 backdrop-blur-2xl border border-white/15 shadow-[0_10px_30px_rgba(0,0,0,0.65)] px-2 flex items-center justify-around z-30">
        <button
          type="button"
          onClick={() => {
            setActiveTab('browse');
            setViewMode('listings');
          }}
          className={`flex flex-col items-center justify-center flex-1 h-full cursor-pointer ${
            activeTab === 'browse' && viewMode === 'listings'
              ? 'text-emerald-400'
              : 'text-slate-400'
          }`}
        >
          <Home className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-1">Home</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('browse');
            setViewMode('map');
          }}
          className={`flex flex-col items-center justify-center flex-1 h-full cursor-pointer ${
            activeTab === 'browse' && viewMode === 'map'
              ? 'text-emerald-400'
              : 'text-slate-400'
          }`}
        >
          <MapIcon className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-1">Map</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('claims')}
          className={`flex flex-col items-center justify-center flex-1 h-full cursor-pointer ${
            activeTab === 'claims' ? 'text-emerald-400' : 'text-slate-400'
          }`}
        >
          <div className="relative">
            <PackageOpen className="w-5 h-5" />
            {pendingClaimsCount > 0 && (
              <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-emerald-400 text-slate-950 font-extrabold text-[10px] flex items-center justify-center">
                {pendingClaimsCount}
              </span>
            )}
          </div>
          <span className="text-[10px] font-medium mt-1">
            {activeRole === 'donor' ? 'Orders' : 'My Pickups'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('analytics')}
          className={`flex flex-col items-center justify-center flex-1 h-full cursor-pointer ${
            activeTab === 'analytics' ? 'text-emerald-400' : 'text-slate-400'
          }`}
        >
          <BarChart3 className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-1">Impact</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('shelters')}
          className={`flex flex-col items-center justify-center flex-1 h-full cursor-pointer ${
            activeTab === 'shelters' ? 'text-emerald-400' : 'text-slate-400'
          }`}
        >
          <HeartHandshake className="w-5 h-5" />
          <span className="text-[9px] font-medium mt-1">Shelters</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('compost')}
          className={`flex flex-col items-center justify-center flex-1 h-full cursor-pointer ${
            activeTab === 'compost' ? 'text-lime-300' : 'text-slate-400'
          }`}
        >
          <Recycle className="w-5 h-5" />
          <span className="text-[9px] font-medium mt-1">Compost</span>
        </button>

        {activeRole === 'donor' && (
          <button
            type="button"
            onClick={handleNewListing}
            className={`flex flex-col items-center justify-center flex-1 h-full cursor-pointer ${
              activeTab === 'post' ? 'text-emerald-400' : 'text-slate-400'
            }`}
          >
            <PlusCircle className="w-5 h-5" />
            <span className="text-[10px] font-medium mt-1">Publish</span>
          </button>
        )}
      </nav>

      <AuthModal />
      <QrHandoffModal />
    </div>
  );
}

export default App;