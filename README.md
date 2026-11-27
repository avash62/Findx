# FindX – Cloud-Based Community Resource & Service Finder
Google Cloud: Cloud Run (hosting) + Firestore (database) + Firebase Auth (login). Images: Supabase Storage.

## Run locally
1. `npm install`
2. Paste your Firebase web config into `public/firebase-config.js`
3. Download a service account key (Firebase Console > Project settings > Service accounts) as `serviceAccount.json`
4. `GOOGLE_APPLICATION_CREDENTIALS=./serviceAccount.json npm start` then open http://localhost:8080

## Environment variables
| Name | Purpose |
|---|---|
| GOOGLE_APPLICATION_CREDENTIALS | Local only. Cloud Run needs nothing |
| SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_BUCKET | Cloud image storage (otherwise saves to ./uploads) |

## Deploy
`gcloud run deploy findx --source . --region asia-south1 --allow-unauthenticated --set-env-vars SUPABASE_URL=...,SUPABASE_SERVICE_KEY=...`

## Matching
score = 40 (same category) + 40 (keyword overlap) + 20 (within 10 km, scaled). Matches below 40 are hidden.

## Profiles and post details
Users can choose a public display name from **Settings**. The name is stored in the Firestore `profiles` collection and is also synchronized to their existing posts and sent messages, so a Firebase account's old display name does not keep appearing everywhere.

Each post also has an intent such as **Need help fixing**, **Want to buy**, **Want to sell / give away**, or **Can help / offer**. Posts can include a nearby landmark (for example, “Near Central Library”) while exact coordinates remain optional and are used only for distance matching.
