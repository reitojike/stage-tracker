import { beforeEach, describe, expect, it, vi } from "vitest";

const EVENT_ID = "event-1";
const revalidatePathMock = vi.fn<(path: string, type?: string) => void>();

vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => {
    if (type === undefined) {
      revalidatePathMock(path);
      return;
    }
    revalidatePathMock(path, type);
  },
}));

const { affectedReadSurfaces, revalidateReadSurfaces } =
  await import("./revalidation.js");

function revalidatedPaths(
  surfaces: Parameters<typeof revalidateReadSurfaces>[0],
) {
  revalidateReadSurfaces(surfaces);
  return revalidatePathMock.mock.calls.map(([path]) => path);
}

describe("affected read-surface contracts", () => {
  beforeEach(() => {
    revalidatePathMock.mockClear();
  });

  it("covers every event detail dependency for event detail writes", () => {
    expect(
      revalidatedPaths(affectedReadSurfaces.eventDetailsWrite(EVENT_ID)),
    ).toEqual([
      `/catalog/events/${EVENT_ID}/edit`,
      `/catalog/events/${EVENT_ID}`,
      "/catalog",
      "/tickets",
      "/",
    ]);
  });

  it("keeps event range writes off unrelated personal surfaces", () => {
    expect(
      revalidatedPaths(affectedReadSurfaces.eventRangeWrite(EVENT_ID)),
    ).toEqual([
      `/catalog/events/${EVENT_ID}/edit`,
      `/catalog/events/${EVENT_ID}`,
      "/catalog",
    ]);
  });
});
