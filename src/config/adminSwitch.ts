/**
 * AS (Admin Switch) — Master ON / OFF switch in code for the entire Admin system.
 *
 * - Set `ADMIN_SWITCH_ENABLED = true`  -> Admin ON  (Admin menu & all Admin functions open and work as normal)
 * - Set `ADMIN_SWITCH_ENABLED = false` -> Admin OFF (Every Admin option is completely hidden from the UI;
 *                                                    all saved data remains intact and works again when turned ON)
 */
export const ADMIN_SWITCH_ENABLED: boolean = true ;

export function AS(): boolean {
  return ADMIN_SWITCH_ENABLED;
}
