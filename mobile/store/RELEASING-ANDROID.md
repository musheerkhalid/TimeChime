# Releasing Time Chime on Google Play

## Build

The upload key stays outside this repository. Point `TIMECHIME_KEY_PROPERTIES` at a `key.properties` file with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`:

```sh
cd mobile
npm ci
npm test && npm run typecheck
export TIMECHIME_KEY_PROPERTIES=/absolute/path/to/key.properties
npm run build:android
```

Output: `android/app/build/outputs/bundle/release/app-release.aab`

For every upload after the first, raise `android.versionCode` in `app.config.ts`, and `version` when users should see a new version number. Always sign with the same upload key.

## Before the first upload

- `com.timechime.app` becomes permanent once uploaded. Change it in `app.config.ts` first if you want a different ID.
- Accept Play App Signing. The local key is then the upload key only.
- `PRIVACY.md` must be on the `main` branch so its public link works.
- Personal developer accounts created after 13 November 2023 need a closed test with at least 12 testers opted in for 14 days in a row before applying for production.

## App content answers

| Section | Answer |
| --- | --- |
| Ads | No |
| App access | All functionality is available without special access |
| Data safety | No data collected, no data shared |
| Government, financial or health app | No |
| Target audience | Choose the ages you intend. Including under-13s brings in the Families policy |
| Content rating | Complete the questionnaire. The app has no user content, violence, purchases or gambling |

### Foreground service: media playback

- **Use case:** Media playback
- **Description:** The user turns on spoken time announcements and picks their times, voice and volume. At each chosen time the app plays a short spoken recording, usually with the screen off. The service runs only while that recording plays and then stops.
- **If deferred or interrupted:** The time is announced late or cut off, so the announcement is wrong or useless.
- **Video:** Required. Show turning on the schedule, tapping **Test Alarm (10s)**, locking the phone and the announcement playing. An unlisted YouTube link is fine.

### Exact alarms

The app declares `SCHEDULE_EXACT_ALARM`, which the user grants in system settings. It does not use the restricted `USE_EXACT_ALARM`. If asked: announcing the time at user-chosen clock times is the app's core function.
