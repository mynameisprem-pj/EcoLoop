<div align="center">
  <img src="public/ecoloop-logo.svg" alt="EcoLoop Logo" width="84" height="84" />

  # EcoLoop
  **Real-Time Hyper-Local Surplus Food Rescue & Zero-Landfill Routing Platform**

  [![React](https://img.shields.io/badge/React-19.x-61DAFB?logo=react&logoColor=black)](https://react.dev/)
  [![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
  [![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
  [![Supabase](https://img.shields.io/badge/Supabase-Realtime_PostgreSQL-3ECF8E?logo=supabase&logoColor=black)](https://supabase.com/)
  [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
</div>

---

## Overview

EcoLoop is a real-time, offline-resilient web platform that connects food donors such as bakeries, grocery stores, cafes, restaurants, and community fridges with nearby consumers and community kitchens. It makes surplus food visible while it is still usable and continues routing unclaimed food through a zero-landfill recovery cascade.

The platform combines live listings, location-aware discovery, AI-assisted photo review, QR handoffs, user authentication, local data caching, and an environmental impact ledger.

---

## Key Features

### Live surplus marketplace

- Stores publish surplus food in real time; the listing feed updates across connected devices through Supabase Realtime.
- Consumers search by title, donor, neighborhood, address, or description.
- Listings can be filtered by category and dietary tags and sorted or browsed by expiry urgency and distance.
- Every listing displays weight, estimated meals, CO₂e estimate, storage requirement, pickup window, photo, location, and a live countdown.
- Listings support Normal, Warning, and Critical expiry urgency states. Expired inventory is swept automatically.
- Store owners can edit unclaimed listings while they remain available or delete their listings; non-owners can report and remove suspicious listings from the local flow.

### Authentication and roles

- Google sign-in is available when Supabase Auth is configured.
- Judge Demo Access creates a browser guest identity that persists across refreshes until the user signs out.
- The interface supports two active roles:
  - **Consumer** for browsing, claiming, tracking stores, and managing pickup passes.
  - **Store** for publishing surplus, viewing incoming claims, and verifying handoffs.
- Guest identities are saved in browser storage, while Supabase users can sync across devices.
- Profile records track display name, role, verified-store status, business registration code, and a weight-publishing limit.
- Demo accounts receive a 50 kg publishing cap; unverified community donors are limited to 5 kg, while verified stores can publish up to 50 kg.

### Daily claim limit

- Each consumer can complete up to **3 pending or verified claims per UTC day**.
- Pending and verified claims count toward the limit; cancelled claims do not.
- Cloud claim operations use an atomic Supabase RPC and database trigger to prevent concurrent or over-limit claims.
- The local IndexedDB fallback uses the matching `DAILY_CLAIM_LIMIT` client constant.

### Gemini AI Vision

- Store listings require a food photo, captured from the camera or selected from a device.
- Images are resized and compressed to WebP in the browser before inspection.
- A secure Vercel API route sends the image to Gemini for:
  - Edible-versus-spam/spoilage validation
  - A concise title and description
  - Category selection
  - Storage recommendation
  - Supported dietary tags
  - Visible allergen indications
  - Conservative expiry-hour and pickup-window suggestions
- The inspection service validates the structured AI response and falls back to a manual-check state when Gemini is unavailable or not configured. AI-rejected images cannot be published; fallback inspections require explicit confirmation that the food is edible and safe.

### Location, maps, and routing

- Browser GPS is used on launch and can be refreshed from the location picker.
- Users can search or enter a city or street through OpenStreetMap Nominatim forward/reverse geocoding.
- The app persists the selected location in browser storage.
- Listing distances use the Haversine formula.
- An embedded Google Maps view supports map/satellite modes, store pins, live consumer walking position updates, route tracking, and estimated walk time.

### Offline and local resilience

- Dexie.js mirrors listings and claims in IndexedDB.
- EcoLoop continues to read cached listings and pickup passes when Supabase is not configured or network access is unavailable.
- Supabase state is copied back into the local database after refresh and realtime changes.
- The app uses a web app manifest and stores location and guest/session preferences in local browser storage.
- This is a hybrid offline fallback rather than a service-worker-complete offline cache.

### QR handoff and claim verification

- Reserving a listing creates a claim, 6-character pickup code such as `ECO-ABC`, and a QR payload containing the claim ID and pickup code.
- Consumers can show their QR pass and pickup code from My Pickups.
- Store partners can open the handoff scanner with their rear camera using `html5-qrcode`.
- The store can also type or enter the customer's backup pickup code.
- Verification is restricted to the store that owns the listing. Successful verification changes both claim and listing status to completed.
- Consumers can track a pending pickup back to the store and cancel pending claims; cancellation restores eligible inventory to the marketplace.

### Impact Ledger

- The ledger counts only QR-verified completed rescues.
- Impact metrics include rescued food weight, meals saved, and CO₂e prevented.
- Environmental conversions use approximately 2.5 kg CO₂e per kg of rescued food and 0.45 kg per estimated meal.
- Category totals and a top-participating-stores leaderboard are displayed.
- The ledger also provides passenger-car-kilometer avoidance, tree-carbon, and smartphone-charging equivalencies.

### Zero-Landfill cascade

1. A listing starts in the normal consumer marketplace.
2. When less than 30 minutes remain and auto-routing is enabled, it moves to the Shelter & Community Kitchen Offers tab.
3. A community member or shelter claim reserves it through the normal pending-pickup and QR handoff flow.
4. When the expiry time passes without a claimed consumer or shelter rescue, the listing becomes available for compost recovery.
5. Logged-in users can record it as composted.
6. The Impact Ledger separately reports compost weight and estimated organic-recovery CO₂e avoided.

Compost recovery is estimated at **0.70 kg CO₂e avoided per kg composted**.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| Frontend | React 19, Vite, TypeScript | Component-based, strictly typed application |
| Styling | Tailwind CSS v4, Lucide React | Responsive dark UI and icons |
| State | Zustand | Listings, claims, roles, filters, authentication state, and UI state |
| Realtime and backend | Supabase PostgreSQL, Realtime, Auth, RPC | Cloud persistence, live updates, identity, and atomic actions |
| Offline storage | Dexie.js / IndexedDB | Local mirrored listings and claims |
| AI Vision | Gemini via Vercel API route | Food-image validation and structured listing auto-fill |
| Location | Browser Geolocation, OpenStreetMap Nominatim | GPS, reverse geocoding, address search |
| Maps | Google Maps embed | Store pins, walking routes, map/satellite views |
| QR | `qrcode.react`, `html5-qrcode` | QR passes and rear-camera scanning |
| Image processing | HTML5 Canvas / WebP | Client-side food photo compression |

---

## Project Architecture

```text
ecoloop/
├── api/
│   └── inspect-food.ts             # Gemini food-image inspection API
├── public/
│   ├── ecoloop-logo.svg            # Brand emblem
│   └── manifest.json               # Web app manifest
├── src/
│   ├── components/
│   │   ├── analytics/              # Impact ledger and store/category analytics
│   │   ├── auth/                   # Google, demo, and account modal
│   │   ├── common/                 # Logo and expiry countdown
│   │   ├── dashboard/              # Listings, map, claims, posting form
│   │   └── modals/                 # QR display and camera scanner
│   ├── db/database.ts              # Dexie IndexedDB tables
│   ├── lib/supabase.ts             # Supabase client, mappers, and realtime
│   ├── services/
│   │   ├── claims.ts               # Daily claim limit
│   │   ├── foodInspector.ts        # Browser-side AI inspection client
│   │   └── listingLifecycle.ts     # Shelter and compost status transitions
│   ├── store/useEcoStore.ts        # Zustand application store
│   ├── types/index.ts              # Shared domain types and impact constants
│   ├── utils/
│   │   ├── geoUtils.ts             # GPS, geocoding, distance, and location storage
│   │   ├── imageUtils.ts           # Photo compression
│   │   └── impactCalculator.ts     # Countdown and impact calculations
│   └── App.tsx                     # Desktop/mobile application shell
├── supabase/migrations/
│   ├── 20261128000000_daily_claim_limit.sql
│   └── 20261128000001_zero_landfill_cascade.sql
├── index.html
├── package.json
└── vite.config.ts
```

---

## Getting Started Locally

### 1. Install dependencies

```bash
git clone https://github.com/mynameisprem-pj/EcoLoop.git
cd EcoLoop
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and configure the services you want to use:

```env
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-public-key

GEMINI_API_KEY=your-gemini-api-key
GEMINI_MODEL=gemini-3.5-flash-lite
```

EcoLoop falls back to local IndexedDB if Supabase is omitted or unconfigured. Gemini photo inspection requires `GEMINI_API_KEY` on the server/API route.

### 3. Configure Supabase

Create a Supabase project and add the listings, claims, and profiles tables and realtime publication required by the application. The repository migrations should then be run in this order:

1. Create the base `listings`, `claims`, and `profiles` tables and enable Realtime.
2. Run [`supabase/migrations/20261128000000_daily_claim_limit.sql`](./supabase/migrations/20261128000000_daily_claim_limit.sql) to add the atomic claim RPC and three-claim daily limit.
3. Run [`supabase/migrations/20261128000001_zero_landfill_cascade.sql`](./supabase/migrations/20261128000001_zero_landfill_cascade.sql) to add shelter routing and compost recovery.

The claim limit in the SQL migration and `DAILY_CLAIM_LIMIT` in `src/services/claims.ts` should remain synchronized.

### 4. Run the development server

```bash
npm run dev
```

Open `http://localhost:5173`. Browser geolocation and hardware QR camera access work best over HTTPS or localhost.

---

## How It Works

1. **Set location:** EcoLoop detects GPS or lets the user search a city or street.
2. **Choose a role:** Consumers browse and claim food; store partners publish surplus and verify pickups.
3. **Publish surplus:** A store captures a photo, Gemini validates and auto-fills listing details, and the store confirms weight, expiry, pickup window, storage, location, and shelter auto-routing.
4. **Discover and reserve:** Consumers filter the live marketplace or use the map, then claim an eligible listing.
5. **Complete handoff:** The consumer shows a QR pass and backup `ECO-XXX` code. The store scans or enters the code to verify the rescue.
6. **Record impact:** Verified weight, meals, and CO₂e appear in the ledger.
7. **Protect the remaining cascade:** A listing with less than 30 minutes left can move to shelters, and an unclaimed expired listing can move to compost recovery.

---

## Deployment

1. Push the repository to GitHub.
2. Import the project into Vercel.
3. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `GEMINI_API_KEY` in the Vercel environment settings.
4. Configure Supabase and run the migrations.
5. Deploy. HTTPS enables secure geolocation and camera access on supported mobile browsers.

---

## License

Distributed under the MIT License. See [LICENSE](./LICENCE) for more information.

