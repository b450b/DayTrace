import { asObject } from "./native-protocol.js";

export const PREFERENCES_KEY = "daytracePreferences";
export const THEMES = ["system", "light", "dark"] as const;
export type ThemePreference = typeof THEMES[number];

export interface UserPreferences {
  theme: ThemePreference;
  trackingEnabled: boolean;
}

export function isTheme(value: unknown): value is ThemePreference {
  return THEMES.some(theme => theme === value);
}

export function readPreferences(value: unknown): UserPreferences {
  const stored = asObject(value);
  return {
    theme: isTheme(stored?.theme) ? stored.theme : "system",
    trackingEnabled: stored ? !Object.hasOwn(stored, "trackingEnabled") || stored.trackingEnabled === true : value === undefined,
  };
}
