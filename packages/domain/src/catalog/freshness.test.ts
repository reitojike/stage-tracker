import { describe, expect, it } from 'vitest';
import { instantSchema } from '../time/instant';
import {
  CATALOG_FRESHNESS_WINDOW_DAYS,
  deriveCatalogFreshness,
  type CatalogFreshnessFacts,
} from './freshness';

const at = (value: string) => instantSchema.parse(value);
const now = at('2026-12-20T00:00:00Z');

function facts(overrides: Partial<CatalogFreshnessFacts> = {}): CatalogFreshnessFacts {
  return {
    createdAt: at('2026-10-01T00:00:00Z'),
    contentChangedAt: null,
    sourceCheck: null,
    ...overrides,
  };
}

describe('deriveCatalogFreshness', () => {
  it('uses a two-week window', () => {
    expect(CATALOG_FRESHNESS_WINDOW_DAYS).toBe(14);
  });

  it('marks a target added within the window as new', () => {
    expect(deriveCatalogFreshness(facts({ createdAt: at('2026-12-19T00:00:00Z') }), now).mark).toBe(
      'new',
    );
  });

  it('keeps the new mark at the window boundary and drops it after', () => {
    expect(deriveCatalogFreshness(facts({ createdAt: at('2026-12-06T00:00:00Z') }), now).mark).toBe(
      'new',
    );
    expect(
      deriveCatalogFreshness(facts({ createdAt: at('2026-12-05T23:59:59Z') }), now).mark,
    ).toBeNull();
  });

  it('prefers new over updated when both are recent', () => {
    expect(
      deriveCatalogFreshness(
        facts({
          createdAt: at('2026-12-15T00:00:00Z'),
          contentChangedAt: at('2026-12-19T00:00:00Z'),
        }),
        now,
      ).mark,
    ).toBe('new');
  });

  it('marks an older target whose main content changed within the window as updated', () => {
    expect(
      deriveCatalogFreshness(facts({ contentChangedAt: at('2026-12-19T00:00:00Z') }), now).mark,
    ).toBe('updated');
  });

  it('does not mark a change older than the window', () => {
    expect(
      deriveCatalogFreshness(facts({ contentChangedAt: at('2026-12-01T00:00:00Z') }), now).mark,
    ).toBeNull();
  });

  it('does not treat a change time at or before creation as an update', () => {
    expect(
      deriveCatalogFreshness(
        facts({
          createdAt: at('2026-10-01T00:00:00Z'),
          contentChangedAt: at('2026-10-01T00:00:00Z'),
        }),
        at('2026-10-20T00:00:00Z'),
      ).mark,
    ).toBeNull();
  });

  it('shows no mark for an unchanged older target', () => {
    expect(deriveCatalogFreshness(facts(), now).mark).toBeNull();
  });

  it('does not let a recent official check create a mark', () => {
    const result = deriveCatalogFreshness(
      facts({
        sourceCheck: {
          sourceUrl: 'https://official.example/event/1',
          checkedAt: at('2026-12-19T22:00:00Z'),
        },
      }),
      now,
    );
    expect(result.mark).toBeNull();
    expect(result.sourceCheck).toEqual({
      sourceUrl: 'https://official.example/event/1',
      checkedAt: at('2026-12-19T22:00:00Z'),
    });
  });

  it('exposes no source that cannot be rendered as an HTTP link', () => {
    expect(
      deriveCatalogFreshness(
        facts({
          sourceCheck: {
            sourceUrl: 'javascript:alert(1)',
            checkedAt: at('2026-12-19T22:00:00Z'),
          },
        }),
        now,
      ).sourceCheck,
    ).toBeNull();
  });

  it('keeps the source check independent of the mark', () => {
    const result = deriveCatalogFreshness(
      facts({
        contentChangedAt: at('2026-12-18T00:00:00Z'),
        sourceCheck: {
          sourceUrl: 'https://official.example/ticket/1',
          checkedAt: at('2026-12-01T00:00:00Z'),
        },
      }),
      now,
    );
    expect(result.mark).toBe('updated');
    expect(result.sourceCheck?.checkedAt).toBe(at('2026-12-01T00:00:00Z'));
  });
});
