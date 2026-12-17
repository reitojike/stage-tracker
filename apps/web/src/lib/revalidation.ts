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
  | "scheduleDetail"
  | "scheduleDetails"
  | "scheduleContacts"
  | "officialImportReview";

export type ReadSurfaceDescriptor =
  | {
      readonly surface: Exclude<
        ReadSurface,
        "eventDetail" | "eventEdit" | "scheduleDetail" | "scheduleDetails"
      >;
    }
  | { readonly surface: "eventDetail" | "eventEdit"; readonly eventId: string }
  | { readonly surface: "scheduleDetail"; readonly entryId: string }
  | { readonly surface: "scheduleDetails" };

type StaticSurface = Exclude<
  ReadSurface,
  "eventDetail" | "eventEdit" | "scheduleDetail" | "scheduleDetails"
>;

const STATIC_SURFACE_PATHS: Readonly<Record<StaticSurface, string>> = {
  home: "/",
  catalog: "/catalog",
  myPage: "/mypage",
  tickets: "/tickets",
  officialImportReview: "/catalog/imports",
  scheduleContacts: "/mypage/schedule-contacts",
};

function pathForSurface(descriptor: ReadSurfaceDescriptor): string {
  switch (descriptor.surface) {
    case "eventDetail":
      return `/catalog/events/${descriptor.eventId}`;
    case "eventEdit":
      return `/catalog/events/${descriptor.eventId}/edit`;
    case "scheduleDetail":
      return `/schedule/${descriptor.entryId}`;
    case "scheduleDetails":
      throw new Error("Pattern surfaces require explicit revalidation types");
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
    if (surface.surface === "scheduleDetails") {
      // unlink affects an opaque set of both-direction shares. Invalidate the
      // bounded detail route pattern without enumerating the other user's data.
      revalidatePath("/(app)/schedule/[entryId]", "page");
      continue;
    }
    revalidatePath(pathForSurface(surface));
  }
}

const staticSurface = <T extends StaticSurface>(surface: T) => ({ surface });
const eventSurface = (
  surface: "eventDetail" | "eventEdit",
  eventId: string,
) => ({ surface, eventId });
const scheduleSurface = (entryId: string) => ({
  surface: "scheduleDetail" as const,
  entryId,
});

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

  scheduleEntryCreate: () => [staticSurface("home")] as const,

  scheduleEntryWrite: (entryId: string) =>
    [staticSurface("home"), scheduleSurface(entryId)] as const,

  scheduleEntryDelete: (entryId: string) =>
    [staticSurface("home"), scheduleSurface(entryId)] as const,

  scheduleShareWrite: (entryId: string) =>
    [staticSurface("home"), scheduleSurface(entryId)] as const,

  scheduleContactWrite: () =>
    [
      staticSurface("myPage"),
      staticSurface("scheduleContacts"),
      { surface: "scheduleDetails" },
    ] as const,
  scheduleContactUnlink: () =>
    [
      staticSurface("myPage"),
      staticSurface("scheduleContacts"),
      staticSurface("home"),
      { surface: "scheduleDetails" },
    ] as const,

  passkeyDelete: () => [staticSurface("myPage")] as const,

  officialImportReview: () => [staticSurface("officialImportReview")] as const,
};
