import { featureFlags } from "./feature-flags";

/**
 * Owner-pilot gate for the use-case library.
 *
 * The flag controls whether the feature exists in the build; the role check
 * controls who sees it during the pilot. This is a product gate, not a
 * security boundary: the conversion APIs keep their normal server-side
 * authorization and metering.
 */
export function canUseUseCaseLibrary(role?: string): boolean {
  if (!featureFlags.useCaseLibrary) return false;
  return role === "admin" || role === "super_admin";
}
