// src/components/dashboard/PostListingForm.tsx
import React, { useRef, useState } from 'react';
import {
  PlusCircle,
  Leaf,
  Utensils,
  Clock,
  MapPin,
  LocateFixed,
  Store,
  Search,
  AlertCircle,
  Camera,
  Trash2,
} from 'lucide-react';
import { useEcoStore } from '../../store/useEcoStore';
import type {
  FoodCategory,
  DietaryTag,
  DonorProfile,
  FoodInspectionResult,
  SurplusListing,
} from '../../types';
import { calculateListingImpact } from '../../db/database';
import { compressFoodImage } from '../../utils/imageUtils';
import { inspectFoodImage } from '../../services/foodInspector';
import { SHELTER_FALLBACK_MINUTES } from '../../services/listingLifecycle';
import {
  type Coordinates,
  requestBrowserGps,
  reverseGeocode,
  searchAddressCoordinates,
} from '../../utils/geoUtils';

interface PostListingFormProps {
  initialListing?: SurplusListing;
  onCancel?: () => void;
  onSaved?: () => void;
}

const CATEGORIES: { value: FoodCategory; label: string }[] = [
  { value: 'produce', label: '🥬 Fresh Produce & Vegetables' },
  { value: 'bakery', label: '🥐 Bakery & Breads' },
  { value: 'prepared_meals', label: '🍲 Prepared Meals & Catering' },
  { value: 'dairy', label: '🥛 Dairy & Chilled Goods' },
  { value: 'pantry', label: '🛍️ Packaged Pantry Items' },
];

const BUSINESS_TYPES: DonorProfile['businessType'][] = [
  'Grocery',
  'Bakery',
  'Restaurant',
  'Cafe',
  'Community Fridge',
];

const DIETARY_OPTIONS: { value: DietaryTag; label: string }[] = [
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'gluten_free', label: 'Gluten-Free' },
  { value: 'halal', label: 'Halal' },
  { value: 'nut_free', label: 'Nut-Free' },
];

export const PostListingForm: React.FC<PostListingFormProps> = ({
  initialListing,
  onCancel,
  onSaved,
}) => {
  const {
    addListing,
    updateListing,
    userLocation,
    locationLabel,
    userName,
    setUserName,
  } = useEcoStore();

  const isEditing = Boolean(initialListing);
  const [formStartedAt] = useState(() => Date.now());
  const [donorName, setDonorName] = useState(
    initialListing?.donorName || userName || ''
  );
  const [donorType, setDonorType] =
    useState<DonorProfile['businessType']>(
      initialListing?.donorType || 'Grocery'
    );
  const [title, setTitle] = useState(initialListing?.title || '');
  const [description, setDescription] = useState(
    initialListing?.description || ''
  );
  const [category, setCategory] = useState<FoodCategory>(
    initialListing?.category || 'produce'
  );
  const [weightInput, setWeightInput] = useState<string>(
    String(initialListing?.weightKg ?? 3)
  );
  const [expiryInput, setExpiryInput] = useState<string>(
    initialListing
      ? Math.max(
          0.5,
          (initialListing.expiresAt - formStartedAt) / (60 * 60 * 1000)
        ).toFixed(1)
      : '4'
  );
  const [pickupWindow, setPickupWindow] = useState(
    initialListing?.pickupWindow || 'Today before closing'
  );
  const [autoRouteToShelter, setAutoRouteToShelter] = useState(
    initialListing?.autoRouteToShelter ?? true
  );
  const [storageRequirement, setStorageRequirement] = useState<
    'ambient' | 'refrigerated' | 'frozen'
  >(initialListing?.storageRequirement || 'ambient');
  const [selectedTags, setSelectedTags] = useState<DietaryTag[]>(
    initialListing?.dietaryTags || []
  );
  const [imageUrl, setImageUrl] = useState<string | undefined>(
    initialListing?.imageUrl
  );
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isInspectingFood, setIsInspectingFood] = useState(false);
  const [foodInspection, setFoodInspection] =
    useState<FoodInspectionResult | null>(null);
  const [manualFoodConfirmed, setManualFoodConfirmed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const inspectionRequestId = useRef(0);
  const photoInputRef = useRef<HTMLInputElement>(null);

  // Real Location State for the Store
  const [coordsOverride, setCoordsOverride] = useState<Coordinates | null>(
    initialListing
      ? {
          lat: initialListing.location.lat,
          lng: initialListing.location.lng,
        }
      : null
  );
  const [addressOverride, setAddressOverride] = useState<string | null>(
    initialListing?.location.address ?? null
  );
  const [neighborhoodOverride, setNeighborhoodOverride] = useState<
    string | null
  >(initialListing?.location.neighborhood ?? null);
  const hasUserLocation =
    userLocation !== null &&
    (userLocation.lat !== 0 || userLocation.lng !== 0);
  const coords = coordsOverride ?? userLocation;
  const address = addressOverride ?? (hasUserLocation ? locationLabel : '');
  const neighborhood =
    neighborhoodOverride ?? (hasUserLocation ? locationLabel : '');
  const [addressSearchQuery, setAddressSearchQuery] = useState('');
  const [isLocating, setIsLocating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const requestId = ++inspectionRequestId.current;
    setIsUploadingImage(true);
    setIsInspectingFood(false);
    setImageUrl(undefined);
    setFoodInspection(null);
    setManualFoodConfirmed(false);
    setPhotoError(null);
    setFormError(null);
    try {
      const compressed = await compressFoodImage(file);
      if (requestId !== inspectionRequestId.current) return;
      setImageUrl(compressed);
      setIsInspectingFood(true);
      const result = await inspectFoodImage(compressed);
      if (requestId !== inspectionRequestId.current) return;
      setFoodInspection(result);
      setManualFoodConfirmed(false);
      setTitle(result.title);
      setDescription(result.description);
      setCategory(result.category);
      setStorageRequirement(result.storageRequirement);
      setSelectedTags(result.dietaryTags);
      setExpiryInput(String(result.recommendedExpiryHours));
      setPickupWindow(result.recommendedPickupWindow);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to process photo'
      );
    } finally {
      if (requestId === inspectionRequestId.current) {
        setIsUploadingImage(false);
        setIsInspectingFood(false);
      }
    }
  };

  const handleRemovePhoto = () => {
    inspectionRequestId.current += 1;
    setImageUrl(undefined);
    setFoodInspection(null);
    setManualFoodConfirmed(false);
    setIsInspectingFood(false);
    setPhotoError(null);
  };

  const previewWeight = Math.min(50, Math.max(0, parseFloat(weightInput) || 0));
  const { co2SavedKg, estimatedMeals } = calculateListingImpact(previewWeight);
  const photoIsUnchanged =
    isEditing && imageUrl === initialListing?.imageUrl && Boolean(imageUrl);
  const inspectionPassed =
    foodInspection?.isEdibleFood === true &&
    (foodInspection.source === 'ai' ||
      (foodInspection.source === 'fallback' && manualFoodConfirmed));
  const canPublishPhoto =
    Boolean(imageUrl?.trim()) && (photoIsUnchanged || inspectionPassed);

  const handleUseCurrentGps = async () => {
    setIsLocating(true);
    setFormError(null);
    try {
      const liveCoords = await requestBrowserGps();
      const resolved = await reverseGeocode(liveCoords);
      setCoordsOverride({ lat: resolved.lat, lng: resolved.lng });
      setAddressOverride(resolved.displayName);
      setNeighborhoodOverride(resolved.cityOrArea);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Could not detect GPS. Please search your address below.'
      );
    } finally {
      setIsLocating(false);
    }
  };

  const handleSearchAddress = async () => {
    if (!addressSearchQuery.trim()) return;
    setIsLocating(true);
    setFormError(null);
    const result = await searchAddressCoordinates(addressSearchQuery);
    setIsLocating(false);

    if (!result) {
      setFormError(
        'Could not find coordinates for that address. Try a nearby landmark or city.'
      );
      return;
    }

    setCoordsOverride({ lat: result.lat, lng: result.lng });
    setAddressOverride(result.displayName);
    setNeighborhoodOverride(result.cityOrArea);
  };

  const toggleTag = (tag: DietaryTag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (isUploadingImage || isInspectingFood) {
      setFormError('Please wait for the food photo inspection to finish.');
      return;
    }
    if (!imageUrl?.trim()) {
      setPhotoError('Upload or capture a food photo before publishing this listing.');
      return;
    }
    if (foodInspection?.isEdibleFood === false) {
      setFormError(
        foodInspection.safetyReason ||
          'This image does not appear to show edible surplus food.'
      );
      return;
    }
    if (!canPublishPhoto) {
      setFormError(
        foodInspection?.source === 'fallback'
          ? 'Confirm that the food is edible and safe before publishing.'
          : 'Wait for a positive food inspection before publishing.'
      );
      return;
    }
    if (!donorName.trim()) {
      setFormError('Please enter your store or organization name.');
      return;
    }
    if (!title.trim()) {
      setFormError('Please enter a title for the surplus food listing.');
      return;
    }
    if (!coords) {
      setFormError(
        'Please set your store location using GPS or the address search bar.'
      );
      return;
    }

    const parsedWeight = Math.min(
      50,
      Math.max(0.5, parseFloat(weightInput) || 0.5)
    );
    const parsedExpiryHours = Math.min(
      48,
      Math.max(0.5, parseFloat(expiryInput) || 1)
    );

    const listingInput = {
      title,
      description,
      category,
      dietaryTags: selectedTags,
      weightKg: parsedWeight,
      expiryHours: parsedExpiryHours,
      autoRouteToShelter,
      pickupWindow,
      storageRequirement,
      address: address || neighborhood || 'Verified Store Location',
      neighborhood: neighborhood || 'Local Area',
      coordinates: coords,
      imageUrl: imageUrl!,
    };

    setIsSaving(true);
    try {
      if (initialListing) {
        await updateListing(initialListing.id, {
          ...listingInput,
          foodInspection: photoIsUnchanged ? undefined : foodInspection || undefined,
          manualFoodConfirmed,
        });
      } else {
        setUserName(donorName.trim());
        await addListing({
          ...listingInput,
          donorName,
          donorType,
          foodInspection: foodInspection!,
          manualFoodConfirmed,
        });
      }
      onSaved?.();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save listing.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl bg-[#101B18]/90 backdrop-blur-xl border border-emerald-500/35 p-6 shadow-[0_0_25px_rgba(16,185,129,0.12)] space-y-5"
    >
      <div className="border-b border-white/10 pb-4">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Store className="w-5 h-5 text-emerald-400" />
          {isEditing ? 'Edit Published Listing' : 'Publish Surplus Inventory'}
        </h2>
        <p className="text-xs text-slate-400 mt-0.5">
          {isEditing
            ? 'Update your unclaimed listing. Claimed and routed listings cannot be edited.'
            : 'List unsold, safe-to-eat surplus food for immediate local pickup.'}
        </p>
      </div>

      {formError && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      {/* Store Identity */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Store / Business Name *
          </label>
          <input
            type="text"
            required
            placeholder="e.g., Sunrise Artisan Bakery"
            value={donorName}
            onChange={(e) => setDonorName(e.target.value)}
            disabled={isEditing}
            className="w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Business Type
          </label>
          <select
            value={donorType}
            onChange={(e) =>
              setDonorType(e.target.value as DonorProfile['businessType'])
            }
            disabled={isEditing}
            className="w-full rounded-xl bg-slate-900 border border-white/15 px-3 py-2.5 text-sm text-white focus:border-emerald-400 focus:outline-none"
          >
            {BUSINESS_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Item Details */}
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Surplus Item Title *
          </label>
          <input
            type="text"
            required
            placeholder="e.g., 10x Assorted Sourdough Loaves & Baguettes"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Food Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as FoodCategory)}
              className="w-full rounded-xl bg-slate-900 border border-white/15 px-3 py-2.5 text-sm text-white focus:border-emerald-400 focus:outline-none"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Storage Handling
            </label>
            <select
              value={storageRequirement}
              onChange={(e) =>
                setStorageRequirement(
                  e.target.value as 'ambient' | 'refrigerated' | 'frozen'
                )
              }
              className="w-full rounded-xl bg-slate-900 border border-white/15 px-3 py-2.5 text-sm text-white focus:border-emerald-400 focus:outline-none"
            >
              <option value="ambient">Ambient / Room Temp</option>
              <option value="refrigerated">Refrigerated (Chilled)</option>
              <option value="frozen">Frozen</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Contents & Pickup Instructions *
          </label>
          <textarea
            rows={2}
            required
            placeholder="Specify quantity, packaging, allergen notes, and which counter to ask at..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
        </div>

        {/* Real Food Photo Capture / Upload */}
        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
            Food Photo (Camera or Upload) *
          </label>
          <p className="mb-2 text-xs text-slate-400">
            A photo of the surplus food is required for every listing.
          </p>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhotoChange}
            className="hidden"
          />
          {imageUrl ? (
            <div className="flex flex-wrap items-start gap-3">
              <div className="relative h-36 w-36 shrink-0 overflow-hidden rounded-xl border border-emerald-400/50 shadow-md">
                <img
                  src={imageUrl}
                  alt="Surplus food preview"
                  className="h-full w-full object-cover"
                />
                {isInspectingFood && (
                  <p className="absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-[10px] text-emerald-200">
                    Inspecting food photo...
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={isUploadingImage || isInspectingFood}
                  className="rounded-lg border border-emerald-500/40 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/10 disabled:opacity-50"
                >
                  Replace Photo
                </button>
                <button
                  type="button"
                  onClick={handleRemovePhoto}
                  className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/10"
                  title="Remove photo"
                >
                  <Trash2 className="h-4 w-4" />
                  Remove Photo
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={isUploadingImage}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-emerald-500/40 bg-black/35 px-4 py-3 text-xs font-semibold text-emerald-300 transition-colors hover:bg-black/50 disabled:opacity-50"
            >
              <Camera className="w-4 h-4 text-emerald-400" />
              <span>
                {isUploadingImage
                  ? 'Compressing photo...'
                  : 'Take Photo or Upload Image'}
              </span>
            </button>
          )}
          {photoError && (
            <p className="mt-2 text-xs text-rose-200" role="alert">
              {photoError}
            </p>
          )}
          {foodInspection && !isInspectingFood && (
            <div
              className={`mt-2 rounded-lg border p-2.5 text-xs ${
                foodInspection.isEdibleFood
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-100'
              }`}
              role={foodInspection.isEdibleFood ? 'status' : 'alert'}
            >
              <p className="font-semibold">
                {foodInspection.source === 'ai'
                  ? 'AI food inspection'
                  : 'Manual food check required'}
              </p>
              <p className="mt-1">{foodInspection.safetyReason}</p>
              {!foodInspection.isEdibleFood && (
                <p className="mt-1 font-semibold">
                  Replace this photo with one showing edible surplus food before publishing.
                </p>
              )}
              <p className="mt-1">
                Recommended pickup: {foodInspection.recommendedPickupWindow}
              </p>
              {foodInspection.detectedAllergens.length > 0 && (
                <p className="mt-1">
                  Detected allergens: {foodInspection.detectedAllergens.join(', ')}
                </p>
              )}
            </div>
          )}
          {foodInspection?.source === 'fallback' &&
            foodInspection.isEdibleFood &&
            !photoIsUnchanged && (
              <label className="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100">
                <input
                  type="checkbox"
                  checked={manualFoodConfirmed}
                  onChange={(event) =>
                    setManualFoodConfirmed(event.target.checked)
                  }
                  className="mt-0.5 accent-emerald-400"
                />
                <span>
                  I have checked the photo and confirm this is edible food in
                  safe condition.
                </span>
              </label>
            )}
        </div>
      </div>

      {/* Quantity, Expiry & Pickup Window */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 rounded-xl bg-black/30 border border-white/10">
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Total Weight (kg)
          </label>
          <input
            type="number"
            min="0.5"
            max="50"
            step="any"
            required
            placeholder="e.g., 2.5"
            value={weightInput}
            onChange={(e) => setWeightInput(e.target.value)}
            onBlur={() => {
              const val = parseFloat(weightInput);
              if (Number.isNaN(val) || val < 0.5) setWeightInput('0.5');
              else if (val > 50) setWeightInput('50');
            }}
            className="w-full rounded-lg bg-slate-900 border border-white/15 px-3 py-1.5 text-sm font-mono text-emerald-400 focus:border-emerald-400 focus:outline-none"
          />
        </div>

        <div className="p-3 rounded-xl bg-black/30 border border-white/10">
          <label className="block text-xs font-semibold text-slate-300 mb-1 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-amber-400" /> Valid For (Hours)
          </label>
          <input
            type="number"
            min="0.5"
            max="48"
            step="any"
            required
            placeholder="e.g., 2"
            value={expiryInput}
            onChange={(e) => setExpiryInput(e.target.value)}
            onBlur={() => {
              const val = parseFloat(expiryInput);
              if (Number.isNaN(val) || val < 0.5) setExpiryInput('0.5');
              else if (val > 48) setExpiryInput('48');
            }}
            className="w-full rounded-lg bg-slate-900 border border-white/15 px-3 py-1.5 text-sm font-mono text-amber-300 focus:border-emerald-400 focus:outline-none"
          />
        </div>

        <div className="p-3 rounded-xl bg-black/30 border border-white/10">
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Pickup Window Note
          </label>
          <input
            type="text"
            placeholder="e.g., 18:00 - 21:00"
            value={pickupWindow}
            onChange={(e) => setPickupWindow(e.target.value)}
            className="w-full rounded-lg bg-slate-900 border border-white/15 px-3 py-1.5 text-sm text-white focus:border-emerald-400 focus:outline-none"
          />
        </div>
      </div>

      <label className="flex items-start gap-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 p-3.5 cursor-pointer">
        <input
          type="checkbox"
          checked={autoRouteToShelter}
          onChange={(event) => setAutoRouteToShelter(event.target.checked)}
          className="mt-0.5 accent-emerald-400"
        />
        <span>
          <span className="block text-xs font-semibold text-slate-200">
          {`If unclaimed in the final ${SHELTER_FALLBACK_MINUTES} minutes → automatically offer to local shelters / community kitchens`}
          </span>
          <span className="block text-[11px] text-slate-400 mt-1">
            Unclaimed food moves to compost recovery after its expiry time.
          </span>
        </span>
      </label>

      {/* Store Geolocation Section */}
      <div className="p-4 rounded-xl bg-black/35 border border-white/10 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <MapPin className="w-4 h-4" /> Store Pickup Location *
            </h3>
            <p className="text-[11px] text-slate-400">
              Pin your exact coordinates so nearby consumers can navigate to you.
            </p>
          </div>
          <button
            type="button"
            onClick={handleUseCurrentGps}
            disabled={isLocating}
            className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-bold text-emerald-300 flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <LocateFixed
              className={`w-3.5 h-3.5 ${isLocating ? 'animate-spin' : ''}`}
            />
            Use My Live GPS
          </button>
        </div>

        {/* Address Geocode Lookup */}
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Or search street/city name to find coordinates..."
            value={addressSearchQuery}
            onChange={(e) => setAddressSearchQuery(e.target.value)}
            className="flex-1 rounded-xl bg-slate-900 border border-white/15 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleSearchAddress}
            disabled={isLocating}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" /> Find
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Street Address *
            </label>
            <input
              type="text"
              required
              placeholder="Street address & building number"
              value={address}
              onChange={(e) => setAddressOverride(e.target.value)}
              className="w-full rounded-xl bg-black/40 border border-white/15 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Neighborhood / City *
            </label>
            <input
              type="text"
              required
              placeholder="City or district"
              value={neighborhood}
              onChange={(e) => setNeighborhoodOverride(e.target.value)}
              className="w-full rounded-xl bg-black/40 border border-white/15 px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        {coords && (
          <p className="text-[11px] text-emerald-400 font-mono">
            ✓ Verified GPS Pin: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
          </p>
        )}
      </div>

      {/* Dietary Tags */}
      <div>
        <label className="block text-xs font-semibold text-slate-300 mb-1.5">
          Dietary & Allergen Tags
        </label>
        <div className="flex flex-wrap gap-1.5">
          {DIETARY_OPTIONS.map((tag) => {
            const active = selectedTags.includes(tag.value);
            return (
              <button
                key={tag.value}
                type="button"
                onClick={() => toggleTag(tag.value)}
                className={`px-3 py-1 rounded-full text-xs font-medium border transition-all cursor-pointer ${
                  active
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                    : 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {tag.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Calculated Impact Summary Footer */}
      <div className="flex flex-col items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-950/40 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
        <span className="flex items-center gap-1.5 text-emerald-300 font-semibold">
          <Leaf className="w-4 h-4" /> Estimated Impact: {co2SavedKg} kg CO₂e prevented
        </span>
        <span className="flex items-center gap-1.5 text-slate-300 font-semibold">
          <Utensils className="w-4 h-4 text-emerald-400" /> ~{estimatedMeals} meals
        </span>
      </div>

      <button
        type="submit"
        disabled={
          isSaving ||
          isUploadingImage ||
          isInspectingFood ||
          !canPublishPhoto
        }
        className="w-full py-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 text-slate-950 font-extrabold text-sm tracking-wide uppercase shadow-[0_0_20px_rgba(16,185,129,0.35)] hover:brightness-110 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
      >
        <PlusCircle className="w-4 h-4" />
        {isInspectingFood
          ? 'Inspecting Food Photo...'
          : isSaving
            ? 'Saving Listing...'
            : isEditing
              ? 'Save Listing Changes'
              : 'Publish Live Listing'}
      </button>
      {isEditing && onCancel && (
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="w-full rounded-xl border border-white/15 py-2.5 text-sm font-semibold text-slate-300 hover:bg-white/5 disabled:opacity-50"
        >
          Cancel
        </button>
      )}
    </form>
  );
};
