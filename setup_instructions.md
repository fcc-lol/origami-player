# Firebase Production Setup Instructions

This guide walks through creating or connecting a Firebase project and enabling **Authentication** (Google + Email/Password) and **Cloud Firestore** to move user accounts and prototype saving into production.

Because prototypes are stored directly in Firestore (metadata + WebP thumbnail + chunked binary subcollection, up to 20 MB per prototype), **Firebase Cloud Storage and a Blaze billing upgrade are not required** — this setup works on Firebase's free **Spark** plan.

---

## Prerequisites

- A Google account with access to the [Firebase Console](https://console.firebase.google.com/)
- Node.js 18+ (for `npx -y firebase-tools@latest`)
- Logged into the Firebase CLI:

  ```bash
  npx -y firebase-tools@latest login
  ```

---

## 1. Create (or Select) a Firebase Project

### Option A: Create a new project via CLI

Choose a globally unique `<PROJECT_ID>` (6–30 lowercase letters, digits, or hyphens, e.g. `origami-player-prod`):

```bash
npx -y firebase-tools@latest projects:create <PROJECT_ID> --display-name "Origami Player"
```

### Option B: Use an existing project

List your projects to find the Project ID:

```bash
npx -y firebase-tools@latest projects:list
```

---

## 2. Register a Web App & Get the Firebase Config

1. Create a Web App in the project (or skip if you already have one):

   ```bash
   npx -y firebase-tools@latest apps:create WEB "Origami Player Web" --project <PROJECT_ID>
   ```

2. Fetch the Web App SDK config (copy the `apiKey`, `authDomain`, `projectId`, and `appId` values):

   ```bash
   npx -y firebase-tools@latest apps:sdkconfig WEB --project <PROJECT_ID>
   ```

   *(Alternatively, in the Firebase Console go to **Project settings → Your apps → Web app → SDK setup and configuration**.)*

---

## 3. Enable Firebase Authentication (Google + Email/Password)

1. Open the Firebase Console → **Build → Authentication → Get started** (if not yet initialized).
2. Under the **Sign-in method** tab, enable both providers:
   - **Email/Password**: Toggle **Enable** (keep "Email link (passwordless sign-in)" off unless desired) → **Save**.
   - **Google**: Toggle **Enable**, set a **Public-facing name** (e.g. `Origami Player`) and a **Project support email** → **Save**.
3. Under **Authentication → Settings → Authorized domains**:
   - Ensure your production domain is listed (for example: `origami-player.fcc.lol`).
   - Do **not** include `https://` or port numbers — enter only the hostname (e.g. `origami-player.fcc.lol`). `localhost` is included by default for local testing.

---

## 4. Create the Cloud Firestore Database

Create the default Firestore database in your preferred region (for example `nam5` for US multi-region or `us-central1`):

```bash
npx -y firebase-tools@latest firestore:databases:create "(default)" --location=nam5 --project <PROJECT_ID>
```

*(You can list available regions with `npx -y firebase-tools@latest firestore:locations --project <PROJECT_ID>`, or create the database in the Firebase Console under **Build → Firestore Database → Create database → Production mode**.)*

---

## 5. Deploy Firestore Security Rules

Deploy the repository's rules from `cloud/firestore.rules`:

```bash
npx -y firebase-tools@latest deploy --only firestore:rules --project <PROJECT_ID>
```

These rules enforce:
- Anyone with a prototype's auto-generated link (`?p=<id>`) can load and play that prototype and its binary chunks.
- Only the signed-in owner can list, create, or delete their own prototypes.
- Strict schema, field-type, thumbnail format/size, and 20 MiB / 900 KiB chunk bounds on creation.

---

## 6. Add the Production Config to `src/config.js`

Open `src/config.js` and replace `const production = null;` with the web app config from Step 2:

```js
const production = {
  apiKey: 'YOUR_API_KEY',
  authDomain: '<PROJECT_ID>.firebaseapp.com',
  projectId: '<PROJECT_ID>',
  appId: 'YOUR_APP_ID',
};
```

> **Note:** Firebase Web App config values are public identifiers (not secrets); data security is enforced by `cloud/firestore.rules` and Firebase Auth.
>
> Once `production` is set, local development on `localhost` will talk to your production project by default unless you pass `?emulator` in the URL (`http://localhost:5173/?emulator`) while running `npm run emulators`.

---

## 7. Build, Deploy, and Verify

1. Build and deploy the site to your host (pushing to `main` builds `dist/` and deploys automatically).
2. Run a quick smoke test on the live production URL:
   - **Signed-out state**: Confirm example prototypes are visible and **Sign in** opens the Auth modal.
   - **Sign-up / Sign-in**: Test both **Continue with Google** and **Create account** (Email/Password), plus **Forgot password?**.
   - **Empty state**: Confirm example prototypes remain visible when signed in with 0 saved prototypes.
   - **Auto-save & rich cards**: Drop or open a `.origami` file, wait for the toolbar pill to change to **Saved**, click **Prototypes** to return home, and verify:
     - Example prototypes are now hidden.
     - Your prototype appears as a card with its rendered preview thumbnail, device dimensions, layer count, and file size.
   - **Public share link**: Copy the prototype's share link (`?p=<id>`) and open it in an incognito/private window to confirm it plays while signed out.
   - **Delete**: Delete the test prototype (two-click confirm) and confirm the empty state + example prototypes return.

---

## Troubleshooting

- **`auth/unauthorized-domain` on Google Sign-In**: Add your production hostname (without `https://` or port) under **Firebase Console → Authentication → Settings → Authorized domains**.
- **`permission-denied` when saving or listing**: Confirm `cloud/firestore.rules` has been deployed to `<PROJECT_ID>` via Step 5.
- **Password reset emails land in spam**: Customize the sender/template under **Firebase Console → Authentication → Templates → Password reset**.
- **Local testing with emulators**: Run `npm run emulators` (requires Java 25+) and `npm run dev`, then open `http://localhost:5173/?emulator`.
