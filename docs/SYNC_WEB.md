# Cashmemo Web — Central Sync Setup & Architecture Guide (Firebase)

Central Sync lets multiple devices (Android `Vishal_Nurshri_Cashmemo` and one or more `Cashmemo_AI_Web` browsers) share the same nursery data — bills, order memos, customers, payments, plant rates, notes, to-dos, shop settings, and live sequential bill/order numbers — through your own Firebase project.

**Off by default:** With Central Sync turned off (`Share data between my devices` unchecked), the web app works strictly on this device / Flask server and makes zero Firebase or external network calls.

---

## 1. Prerequisites in Firebase Console

This setup reuses the **same Firebase project** as the Android app (or creates a new one if starting fresh):

1. Open [Firebase Console](https://console.firebase.google.com/) and select your nursery project.
2. **Enable Email/Password Authentication:**
   - Go to **Build -> Authentication -> Sign-in method** and enable **Email/Password**.
   - Under **Users**, create the single shop owner account (same email & password you sign in with on Android).
3. **Create / Verify Cloud Firestore:**
   - Go to **Build -> Firestore Database** (Native mode).
   - Ensure Firestore Security Rules restrict access to authenticated users (your shop account):

   ```javascript
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /{document=**} {
         allow read, write: if request.auth != null;
       }
     }
   }
   ```
4. **Add a Firebase Web App to get your config JSON:**
   - Open **Project Settings (gear icon) -> Your apps -> Add app -> Web (`</>`)**.
   - Copy the `firebaseConfig` object fields as JSON:
     ```json
     {
       "apiKey": "YOUR_WEB_API_KEY",
       "authDomain": "your-project.firebaseapp.com",
       "projectId": "your-project",
       "appId": "1:1234567890:web:abcdef123456"
     }
     ```
   - Never commit real keys/credentials into `data/` or git. The config JSON is stored only in your browser's `localStorage` (`cashmemo_central_sync_state_v1`) and is explicitly stripped before saving `data/settings.json` on the Flask server.

---

## 2. Connecting Cashmemo Web

1. Open **Settings -> Central sync (Firebase)**.
2. Click **Edit JSON** under **Firebase Web App Config**, paste your JSON, and click **Save Config**.
3. Turn on **Share data between my devices**.
4. Enter your Firebase Auth **Email** and **Password** and click **Sign in & connect**.
5. Choose your **First-Time Setup** option after reviewing the dry-run counts (**This device** vs **In cloud**):
   - **Upload this device as starting data:** Use on your first/primary device when the cloud is empty. Uploads all local bills, orders, customers, plant rates, payments, notes, to-dos, and shop settings, claims bill/order numbers, and initializes `meta/counters`.
   - **Download & merge with cloud:** Takes a safety snapshot first (`localStorage` + `/api/snapshot` when Flask is connected), then merges cloud records into local state by ID and newest timestamp without overwriting existing derived customer balances cleanly.

---

## 3. Multi-Device Behaviour & Guarantees

- **Firestore Collections:** `bills`, `customers`, `plantRates`, `payments`, `notes`, `todos`, `settings/shop`, `meta/counters`, and `claims/{series}_{number}`.
- **Atomic Number Claiming:** Saving a new Cash Memo (`cash`) or Order Memo (`order`) while online runs an all-reads-before-writes Firestore transaction against `meta/counters` and `claims/{series}_{number}`:
  - Auto-assigned numbers claim the next live free number atomically across devices.
  - Typed custom numbers either claim cleanly or warn you when another device just claimed that number.
- **Offline Queue & Duplicate Resolution:**
  - Persistent Firestore IndexedDB cache is intentionally disabled (`memoryLocalCache()`). Local Flask `data/*.json` + `localStorage` remain the offline source of truth.
  - Bills saved offline receive a `PROVISIONAL` local number, queue in the persistent outbox (`SYNC_OP.CLAIM`), and carry a `"Not confirmed (offline)"` indicator (with a confirmation warning before sharing).
  - When reconnecting, the outbox flushes in FIFO order. If another device claimed that number first, the bill is marked `DUPLICATE` (`CONFLICT` state) so you can reassign a new free number or explicitly keep it under **Settings -> Central sync -> Duplicate bill numbers** or directly from the History card badge.
- **Last-Write-Wins (LWW) + Clock Guard:** Updates compare `updatedAt` timestamps and guard against far-future skewed client clocks (+24h clamp). Customers push only static profile fields (`name`, `phoneNumber`, `address`, `updatedAt`, plus optional `photoBase64` compact 256×256 JPEG ≤ 40 KB when a profile photo is set — omitted when absent/removed and ignored by older clients); `outstandingBalance`, `totalPurchased`, and `totalPaid` are always recomputed locally from cash bills + payments, and photos live locally isolated in `data/customer_photos.json` / `cashmemo.customerPhotos` so `customers` queries stay lightweight.
- **Foreground Listeners:** Realtime `onSnapshot` listeners subscribe only while signed in, online, and the browser tab is visible; they detach cleanly when backgrounded or offline.

---

## 4. Offline Bundle (Zero CDN)

The Firebase SDK (`@firebase/app`, `@firebase/auth`, `@firebase/firestore`) is bundled locally into [vendor/firebase-sync.bundle.js](../vendor/firebase-sync.bundle.js) so the web app never fetches scripts from CDNs.

To rebuild the bundle after updating Firebase dependencies:

```bash
FIREBASE_BUNDLE_NODE_MODULES=/path/to/node_modules node tools/build_sync_bundle.mjs
```

Where that `node_modules` directory contains `esbuild`, `@firebase/app`, `@firebase/auth`, and `@firebase/firestore` (or install them under `tools/node_modules/` temporarily without committing `node_modules`).
