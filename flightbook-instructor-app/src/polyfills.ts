/**
 * Loaded before the app (see `polyfills` in angular.json).
 *
 * No Zone.js: the app runs zoneless (provideZonelessChangeDetection in
 * main.ts), so change detection is driven by signals, template events and
 * markForCheck() - not by patched browser APIs.
 */
export {};
