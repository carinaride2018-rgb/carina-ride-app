# Getting the app into the App Store and Google Play

This folder is the phone app for both stores. It is a native app that opens your
live website inside it, adds real phone notifications, an app icon, a launch
screen and an offline screen. Every update to the website shows up in the app
straight away, so you only send a new version to the stores when the app shell
itself changes.

The app name is a placeholder (**LimoRelay**, id `com.limorelay.app`). Change
both in `app-settings.json` before the first upload: the id can never change
once an app is in a store.

## Phone features (version 1.1, December 2026)

The app adds these on top of the website, so it is a real phone app and not
just a website in a frame. The code is `src/app-layer.js` (copied into the app
when it is built) plus a few lines in `MainActivity.java` (Android) and
`SceneDelegate.swift` (iPhone). The website itself did not change.

| Feature | What the person sees |
| --- | --- |
| Bottom tab bar with icons | My trips, Book a ride, Profile at the bottom, like other phone apps |
| Face ID / fingerprint sign-in | After the first sign-in: "Use Face ID to sign in?" Next time one tap signs in. Password kept in the phone's Keychain / Keystore |
| App lock | Settings > "Lock the app with Face ID": asks again after 1 minute away |
| App settings screen | Header button "Settings": notifications, Face ID, app lock, vibration, share, refresh, location, privacy, terms, delete account, sign out, app version |
| Push notifications | Same as before, through Apple and Google |
| Driver GPS in the background | Location keeps going to dispatch with the screen off during a trip. Android shows a "Trip in progress" notice. Screen stays on while sharing |
| Haptics | A short buzz on taps, a success / error buzz with messages |
| Native share sheet | Share the company booking page, trip links |
| Pull to refresh | iPhone's own pull-down control; same on Android |
| Swipe back (iPhone) | Swipe from the left edge to go back |
| In-app browser | Outside links, privacy and terms open in a browser sheet, not out of the app |
| Offline | "No internet connection" banner, and an offline screen if the app starts with no signal |
| Launch screen, status bar | LimoRelay launch screen; status bar matches the page (white or dark) |
| Sign-in screen | The app opens on a clean "Welcome / Sign in" screen, not the website's sales page |

## Review notes to paste (App Store Connect and Play Console)

> LimoRelay is a booking and dispatch app for limousine companies. Passengers
> book rides and follow their chauffeur. Chauffeurs get trips, update the trip
> status and share their location during a trip (background location, only
> while a trip is in progress). Dispatchers assign trips. Phone features:
> push notifications, Face ID sign-in and app lock, background trip location,
> share sheet, haptics, offline mode. Account deletion: Settings > Delete my account.
> Test logins: passenger `<email>` / `<password>`, chauffeur `<email>` / `<password>`.
> To see location sharing, sign in as the chauffeur, open the test trip and
> press "On the way".

Make the two test logins on the live site (a customer and a chauffeur in your
company, with one upcoming test trip for the chauffeur) before you submit.

Google Play also asks, because of the background trip location:
- **Foreground service form** (App content > Foreground service permissions):
  type "Location", reason "Chauffeur shares location with dispatch during a trip",
  plus a short screen video of pressing "On the way".
- **Data safety:** location (precise), collected, shared with the company, for app
  functionality; name, email, phone for account management.

## What's ready
- Android and iPhone projects (`android/`, `ios/`), icons and launch screens for every size.
- Notifications through Apple and Google (`web-app-additions/nativepush.js` for the server).
- Cloud build setup (`codemagic.yaml`): Codemagic builds both apps, including the
  iPhone app on its Macs, so you don't need a Mac.
- `web-app-additions/`: changes the website needs before submitting (see `WEB-APP-CHANGES.md`).

## Order of steps

1. **Website live first.** The app opens the live site, so finish the Render setup
   (`limo-app/DEPLOY.md`). Put the address in `app-settings.json` as `siteUrl`.
2. **Website changes** in `web-app-additions/WEB-APP-CHANGES.md`: account deletion,
   privacy policy, store-app notifications, and hiding plan purchases in the iPhone app.
3. **Store accounts (you create these):**
   - Google Play Console, $25 once: https://play.google.com/console/signup
   - Apple Developer Program, $99 a year: https://developer.apple.com/programs/enroll/
     Enroll as an organization if you want your company name shown as the seller;
     that needs a free D-U-N-S number for your business and takes a few days.
4. **Notification keys** (free):
   - Google: make a Firebase project at https://console.firebase.google.com, add an
     Android app with the app id, download `google-services.json`. Also create a
     service account key (Project settings > Service accounts) for the server's
     `FCM_SERVICE_ACCOUNT` setting.
   - Apple: in your developer account, Keys > + > Apple Push Notifications service.
     Download the `.p8` file once and note the Key ID and your Team ID; these go in the
     server's `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` settings.
5. **Codemagic** (free tier, https://codemagic.io): sign in with GitHub, add the repo.
   - Environment variables: group `app_settings` with `APP_SITE_URL`; group `firebase`
     with `GOOGLE_SERVICES_JSON` (paste the file's contents).
   - Code signing: generate an Android upload keystore there, named `upload_key`.
     Keep a copy somewhere safe; Google needs the same key for every update.
   - Apple: in your developer account, register the app id (Identifiers > +) with
     Push Notifications ticked, and create the app in App Store Connect.
   - Integrations: add an App Store Connect API key named `apple_key`. Then, under
     Code signing identities, generate an iOS distribution certificate and fetch the
     App Store profile for the app id. Codemagic does both from its own screens.
   - If you changed the app id, also change `bundle_identifier` in `codemagic.yaml`.
6. **Build:** start "Android (Google Play)" and "iPhone (App Store)" in Codemagic.
   Android gives an `.aab` for Play and an `.apk` you can install on any Android phone
   to try it. The iPhone build goes straight to TestFlight, Apple's test app.
7. **Store listings:** name, short description, screenshots (phone sizes), the privacy
   policy link, a support email, the data-safety form (Google) and privacy labels (Apple),
   and the test logins from step 6 of the website changes in the review notes.
8. **Submit.** Google: start with an internal test, then production. Note that a new
   personal Play account must run a closed test with 12 testers for 14 days before it
   can publish; an organization account skips this. Apple: submit from TestFlight.

## Store review: what could get it rejected, and how this handles it

- **"Just a website in a wrapper"** (Apple guideline 4.2). Apple turns down apps that
  only show a website. This app adds the phone features listed above (Face ID,
  background trip location, notifications, share sheet, haptics, tab bar, settings
  screen, offline mode), and it is a signed-in work tool for chauffeurs and dispatch,
  which Apple treats well. Use the review notes above and give test logins.
- **Background location** (Apple 2.5.4 / 5.1.1): only while a trip is in progress, and
  the reason text says so. The reviewer must be able to see it: give a chauffeur login.
- **Account deletion** (Apple 5.1.1, Google user-data policy): required, see the website changes.
- **Selling the software in the iPhone app** (Apple 3.1.1): hidden in the iPhone app,
  see the website changes. Riders paying for rides by card is allowed.
- **One app per company later.** If limo companies want their own branded app in the
  stores, Apple requires each one to be published under that company's own developer
  account (guideline 4.2.6). This same project can produce those apps with a different
  name, id, icon and start page (`startPath`, for example `/#book.carina`).

## Settings (`app-settings.json`)

| Setting | What it is |
|---|---|
| `appName` | Name under the icon |
| `appId` | Store id, reverse domain, can't change after the first upload |
| `siteUrl` | The live website address |
| `startPath` | Page the app opens on, e.g. `/` or `/#book.carina` |
| `brandColor` | Launch screen and status bar color |

After changing settings or icons: `npm install`, `npm run assets` (if `assets/` changed),
then `npx cap sync`.
