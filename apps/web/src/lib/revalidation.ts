import { revalidatePath } from "next/cache";

/**
 * Read surfaces that can be affected by a supported write.
 */
export type ReadSurface =
  | "home"
  | "catalog"
  | "myPage"
  | "tickets"
  | "eventDetail"
  | "eventEdit"
  | "officialImportReview";

export type ReadSurfaceDescriptor =
  | { readonly surface: Exclude<ReadSurface, "eventDetail" | "eventEdit"> }
  | { readonly surface: "eventDetail" | "eventEdit"; readonly eventId: string };

type StaticSurface = Exclude<ReadSurface, "eventDetail" | "eventEdit">;

const STATIC_SURFACE_PATHS: Readonly<Record<StaticSurface, string>> = {
  home: "/",
  catalog: "/catalog",
  myPage: "/mypage",
  tickets: "/tickets",
  officialImportReview: "/catalog/imports",
};

function pathForSurface(descriptor: ReadSurfaceDescriptor): string {
  switch (descriptor.surface) {
    case "eventDetail":
      return `/catalog/events/${descriptor.eventId}`;
    case "eventEdit":
      return `/catalog/events/${descriptor.eventId}/edit`;
    default:
      return STATIC_SURFACE_PATHS[descriptor.surface];
  }
}

/**
 * The only runtime owner of `next/cache` path invalidation in the app.
 * Callers provide a bounded, operation-specific descriptor list; this helper
 * does not infer or broaden the dependency graph.
 */
export function revalidateReadSurfaces(
  surfaces: readonly ReadSurfaceDescriptor[],
): void {
  for (const surface of surfaces) {
    revalidatePath(pathForSurface(surface));
  }
}

const staticSurface = <T extends StaticSurface>(surface: T) => ({ surface });
const eventSurface = (
  surface: "eventDetail" | "eventEdit",
  eventId: string,
) => ({ surface, eventId });

const EVENT_SHARED_SURFACES = [
  staticSurface("catalog"),
  staticSurface("tickets"),
  staticSurface("home"),
] as const satisfies readonly ReadSurfaceDescriptor[];

const EVENT_DETAIL_SURFACES = (eventId: string) =>
  [
    eventSurface("eventEdit", eventId),
    eventSurface("eventDetail", eventId),
  ] as const satisfies readonly ReadSurfaceDescriptor[];

const EVENT_CONTENT_SURFACES = (eventId: string) =>
  [
    ...EVENT_DETAIL_SURFACES(eventId),
    ...EVENT_SHARED_SURFACES,
  ] as const satisfies readonly ReadSurfaceDescriptor[];

/**
 * Canonical affected-surface contracts for current supported mutations.
 */
export const affectedReadSurfaces = {
  eventCreate: () => [staticSurface("catalog")] as const,

  eventDetailsWrite: (eventId: string) => EVENT_CONTENT_SURFACES(eventId),

  eventRangeWrite: (eventId: string) =>
    [
      ...EVENT_DETAIL_SURFACES(eventId),
      staticSurface("catalog"),
    ] as const satisfies readonly ReadSurfaceDescriptor[],

  eventOccurrenceWrite: (eventId: string) => EVENT_CONTENT_SURFACES(eventId),

  eventCancellationWrite: (eventId: string) => EVENT_CONTENT_SURFACES(eventId),

  eventDelete: (eventId: string) =>
    [
      ...EVENT_DETAIL_SURFACES(eventId),
      staticSurface("catalog"),
      staticSurface("tickets"),
      staticSurface("home"),
    ] as const satisfies readonly ReadSurfaceDescriptor[],

  passkeyDelete: () => [staticSurface("myPage")] as const,

  officialImportReview: () => [staticSurface("officialImportReview")] as const,
};
