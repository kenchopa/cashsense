/**
 * Lightweight platform detection.
 *
 * Tauri exposes platform info via `@tauri-apps/plugin-os`, but adding
 * the plugin for a single boolean is overkill. The webview's
 * `navigator.userAgent` is accurate enough to distinguish mobile vs.
 * desktop builds, which is all the scanner needs.
 *
 * We treat *anything* iOS-like or Android as "mobile" — the scanner
 * spawns a subprocess (`claude` CLI), and subprocess execution is
 * blocked by the iOS/Android sandbox.
 */

export function isMobilePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android/i.test(ua)) return true;
  // iPadOS 13+ reports "Macintosh" in the UA, but adds `Touch` support.
  // Tauri on iPad is rare today; the Android check above covers the
  // common phone case. Keep this conservative.
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return false;
}

export function isDesktopPlatform(): boolean {
  return !isMobilePlatform();
}
