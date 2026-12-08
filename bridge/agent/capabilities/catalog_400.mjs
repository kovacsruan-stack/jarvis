/**
 * JARVIS 4.0 — Unified 1000-Capability Catalog Loader.
 * Original 400 entries remain unchanged; 600 additions are explicitly planned.
 */
import { CATALOG_400_PART1 } from './catalog_400_part1.mjs'
import { CATALOG_400_PART2 } from './catalog_400_part2.mjs'
import { CATALOG_600_ADDITIONS } from './catalog_600_additions.mjs'
export const CANONICAL_1000_CAPABILITIES = Object.freeze([...CATALOG_400_PART1,...CATALOG_400_PART2,...CATALOG_600_ADDITIONS])
export const CANONICAL_400_CAPABILITIES = CANONICAL_1000_CAPABILITIES
export function populateCapabilityRegistry(registry) { return registry.registerMany(CANONICAL_1000_CAPABILITIES) }
