# SYNORA Native Android (rebuild)

This is a new, isolated Android application project. The existing `android/` app and the production web application are intentionally left unchanged.

## Current milestone

- Native Android Activity and native navigation shell.
- Dedicated native screen routes for Home, Chat, Image Studio, Video Studio, History, Tools, and Settings.
- Dark navy/cyan visual foundation aligned with SYNORA.
- No WebView is used in this new project.
- No provider/API calls are made yet. Screens are scaffolding only.

## Build

Open the `android-native` directory in Android Studio and sync the Gradle project. The project uses Android Gradle Plugin 8.7.3, Java 17, and no third-party runtime dependencies.

## Planned integration

Subsequent approved milestones will connect the native screens to the existing SYNORA Worker APIs. Provider credentials, Cloudflare bindings, KV, Durable Objects, and other Workers must remain untouched. Do not copy secrets into the Android app; all provider calls must continue through the existing server-side routes.
