# Time Chime Mobile (Android & iOS)

Cross-platform React Native + Expo (TypeScript) edition of **Time Chime** for Android and iOS, sharing a single codebase inside `mobile/`.

## Features

- **100% Offline Neural Voices (Single-Copy Asset Bundle)**: Bundles all 8 Kokoro-82M voices (6 English `12h` deduplicated + 2 Hindi `24h`, 480 speech clips + 1 harmonized bell WAV downsampled to `16 kHz` 16-bit mono PCM, ~34.5 MB total). Audio assets are stored once in Metro assets—never duplicated into `res/raw` or static Xcode bundle resources.
- **Full Background Audio Parity (Pre-Roll Bell, Speed `0.5x–2.0x`, Volume `0%–100%`)**:
  - **Android (`modules/time-chime-native` Kotlin `AlarmManager` + `MediaPlayer`)**: Schedules the single next chime via `setExactAndAllowWhileIdle`, chains the following chime when each alarm fires, survives device reboots (`BOOT_COMPLETED`), and plays `tc_bell.wav` -> `250 ms` pause -> `tc_<slotKey>.wav` with `PlaybackParams.setSpeed()` and volume scaling.
  - **iOS (`modules/time-chime-native` Swift + Hybrid Repeating/Rolling Scheduler)**: Dynamically renders the active voice's PCM clips (with configured volume, speed, and optional pre-roll bell + `250 ms` silence, capped at `<= 30s`) into `<AppContainer>/Library/Sounds/tc_active_<slotKey>.wav`. Schedules repeating `CALENDAR` triggers indefinitely whenever `<= 60` triggers suffice, or a rolling 60-notification queue replenished by `expo-background-task`.
  - **Expo Go Fallback**: Falls back safely to `expo-notifications` without crashing when the local native module is not compiled in.
- **Full Schedule Parity**: 15 / 30 / 60-minute interval alignment (`:00`, `:15`, `:30`, `:45`), daily active windows with overnight shift support (`22:00 → 06:00`), all-day mode, weekday chips, and quick presets.
- **Dark / Light / System Themes**: Matches the Windows Fluent palette.

## Local Development & Quick Preview (Expo Go)

```powershell
cd mobile
npm install
npx expo start
```

Scan the QR code with **Expo Go** on Android or iOS.
> **Note on Expo Go**: Expo Go lets you test the full UI, schedule logic, and foreground `expo-audio` playback immediately. Background native audio parity (iOS `Library/Sounds/` dynamic rendering and Android `AlarmManager` + `MediaPlayer`) requires a **Development Build** or **Preview/Production Build** via EAS.

## Regenerating Offline Voice Assets

If the source `.wav` files in `../assets/voices/` change, regenerate `mobile/assets/voices/` and `src/assets/voiceAssetMap.ts` with:

```powershell
cd mobile
npm run prepare-assets
```

## Running Tests & Type Checks

```powershell
cd mobile
npm test
npm run typecheck
```

## Releasing on Google Play

See [store/RELEASING-ANDROID.md](store/RELEASING-ANDROID.md) for the signed local build and Play Console answers.

## Building Android & iOS Installers from Windows (EAS Build)

Because iOS `.ipa` builds require macOS/Xcode locally, use **Expo Application Services (EAS)** to build both Android and iOS binaries in the cloud straight from Windows:

1. Install EAS CLI and log in:
   ```powershell
   npm install -g eas-cli
   eas login
   ```
2. Configure your Expo project ID in `app.config.ts` (`extra.eas.projectId`):
   ```powershell
   cd mobile
   eas init
   ```
3. Build Android APK (sideloadable preview) or App Bundle (Play Store):
   ```powershell
   eas build --platform android --profile preview
   eas build --platform android --profile production
   ```
4. Build iOS (cloud Mac build via EAS — bundle ID `com.musheerkhalid.timechime`):
   - **Physical iPhone (Ad-Hoc internal IPA)** — register test iPhone UDIDs once, then build:
     ```powershell
     eas device:create
     eas build --platform ios --profile preview
     ```
   - **Mac iOS Simulator** (no Apple Developer account required):
     ```powershell
     eas build --platform ios --profile preview-simulator
     ```
   - **TestFlight / App Store** (`store` distribution):
     ```powershell
     eas build --platform ios --profile production
     eas submit --platform ios --profile production
     ```
