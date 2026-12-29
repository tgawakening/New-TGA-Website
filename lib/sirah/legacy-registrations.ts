/* Which registrations My account shows as legacy ones. Display only: nothing
 * here decides payment or access. */

/** Ids of the registration rows written by these Sīrah orders. */
export function orderRegistrationIds(orders: readonly { registrationId: string | null }[]): Set<string> {
  return new Set(orders.flatMap((order) => (order.registrationId ? [order.registrationId] : [])));
}

/** Registrations that are neither on the current Sīrah pricing version nor
 *  written by one of the student's Sīrah orders (such as a custom-link order,
 *  whose row has its own pricing version and holds the link amount). */
export function legacyRegistrationsOf<T extends { id: string }>(
  registrations: readonly T[],
  currentPricingIds: ReadonlySet<string>,
  sirahOrderIds: ReadonlySet<string>,
): T[] {
  return registrations.filter((item) => !currentPricingIds.has(item.id) && !sirahOrderIds.has(item.id));
}
