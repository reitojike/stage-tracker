import { describe, expect, it, vi } from "vitest";
import { validateEventEntries } from "@stage-tracker/official-import/event";
import {
  SourceFetchFailure,
  SourceParseFailure,
  type HeldSourcePage,
} from "../acquisition";
import { getOfficialSource } from "../source-registry";
import { zonedDateTime } from "./japanese-date";
import {
  createKabukiBitoAdapter,
  parseKabukiDetailedOccurrences,
  parseKabukiIndex,
} from "./kabuki-bito";
import type { OfficialHtmlDocument, OfficialHtmlFetcher } from "./http";
import * as performanceTimes from "./kabuki-performance-times";

const loadedSource = getOfficialSource("event.kabuki-bito.schedule");
if (loadedSource === null) throw new Error("test source missing");
const source = loadedSource;

describe("Kabuki-bito adapter facts", () => {
  it("derives the established source key from theater and official play id", async () => {
    const pages = new Map<string, string>([
      [
        source.canonicalUrl,
        `<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">十月大歌舞伎</h3></a><p class="term">2026年10月1日～2日</p></li>`,
      ],
      [
        "https://www.kabuki-bito.jp/theaters/kabukiza/play/978",
        `<p class="text type-timetable">1日（木） 午前11時～ 2日（金） 午前11時～</p><p class="text type-theater">歌舞伎座</p>`,
      ],
    ]);
    const adapter = createKabukiBitoAdapter(async (_source, url) => {
      const body = pages.get(url);
      if (body === undefined) throw new Error(`unexpected URL ${url}`);
      return document(url, body);
    });
    const [draft] = await adapter.acquire(source);
    expect(draft?.candidateKind).toBe("event");
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.sourceKey).toBe("kabuki-bito:kabukiza:play:978");
    expect(draft.proposal.genre).toBe("kabuki");
    expect(draft.proposal.occurrences).toHaveLength(2);
  });

  it.each([
    ["劇場：歌舞伎座", "歌舞伎座"],
    ["劇場：その他", "その他"],
    ["歌舞伎座", "歌舞伎座"],
  ])(
    "normalizes leading 劇場： prefix on theater venue (%s -> %s)",
    async (rawVenue, expectedVenue) => {
      const pages = new Map<string, string>([
        [
          source.canonicalUrl,
          `<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">十月大歌舞伎</h3></a><p class="term">2026年10月1日～2日</p></li>`,
        ],
        [
          "https://www.kabuki-bito.jp/theaters/kabukiza/play/978",
          `<p class="text type-timetable">1日（木） 午前11時～ 2日（金） 午前11時～</p><p class="text type-theater">${rawVenue}</p>`,
        ],
      ]);
      const adapter = createKabukiBitoAdapter(async (_source, url) => {
        const body = pages.get(url);
        if (body === undefined) throw new Error(`unexpected URL ${url}`);
        return document(url, body);
      });
      const [draft] = await adapter.acquire(source);
      if (draft?.candidateKind !== "event")
        throw new Error("event draft missing");
      expect(draft.proposal.venue).toBe(expectedVenue);
    },
  );

  it("stages published act-by-act closing times for a verified headline period", async () => {
    const detailUrl = "https://www.kabuki-bito.jp/theaters/kabukiza/play/978";
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">秀山祭九月大歌舞伎</h3></a><p class="term">2026年9月2日（水）～3日（木）</p></li>'
          : `<p class="text type-timetable">昼の部 午前11時～ 夜の部 午後4時～ 終演予定時間：昼の部 午後3時05分頃／夜の部 午後8時35分頃 ※終演予定時間は変更になる可能性があります</p>
             <p class="text type-term">2026年9月2日（水）～3日（木）</p>
             <p class="text type-theater">歌舞伎座</p>
             <section id="timetable">
               <h3>上演時間</h3>
               <dl class="list type-part"><dt><span>昼の部</span></dt><dd><ul class="list type-program">
                 <li class="item"><time class="time">11：00－11：41</time></li>
                 <li class="item type-interlude"><span class="span">幕間 20分</span></li>
                 <li class="item"><time class="time">12：00－12：51</time></li>
                 <li class="item"><time class="time">1：26－3：12</time></li>
               </ul></dd></dl>
               <dl class="list type-part"><dt><span>夜の部</span></dt><dd><ul class="list type-program">
                 <li class="item"><time class="time">4：00－4：19</time></li>
                 <li class="item"><time class="time">4：39－6：27</time></li>
                 <li class="item"><time class="time">7：02－7：32</time></li>
                 <li class="item"><time class="time">7：52－8：49</time></li>
               </ul></dd></dl>
             </section>`,
      ),
    );
    const [draft] = await adapter.acquire(source);
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.canonicalUrl).toBe(detailUrl);
    expect(draft.proposal.occurrences.map((item) => item.endsAt)).toEqual([
      "2026-09-02T15:12:00+09:00",
      "2026-09-02T20:49:00+09:00",
      "2026-09-03T15:12:00+09:00",
      "2026-09-03T20:49:00+09:00",
    ]);
    expect(draft.proposal.memo).toContain("掲載時点の予定");
    expect(draft.proposal.memo).not.toContain("概算予定");
  });

  it("matches act-by-act closing times to an explicit daily calendar", async () => {
    // Observed shape of Minamiza play/955: fixed headline clocks, dated
    // private performances, and a separate act-by-act timetable.
    const calendar = `<section id="schedule">
      <h3>日程詳細</h3>
      <h4 class="view-pc">2026年9月</h4>
      <table class="type-calendar view-pc">
        <tr class="type-day"><th rowspan="2"></th>${["日", "月", "火", "水", "木", "金", "土"].map((day) => `<th>${day}</th>`).join("")}</tr>
        <tr class="type-day">${["", "", "", "2", "3", "", ""].map((day) => `<td>${day}</td>`).join("")}</tr>
        <tr><td><span class="span">昼の部</span><span class="span">夜の部</span></td>
          <td></td><td></td><td></td>
          <td><span class="span">11：00</span><span class="span">16：00</span></td>
          <td><span class="span">11：00</span><span class="span">貸切</span></td>
          <td></td><td></td></tr>
      </table>
      <h4 class="view-sp">2026年9月</h4>
      <table class="type-calendar view-sp">
        <tr><th></th><th>昼の部</th><th>夜の部</th></tr>
        <tr><th>2<br />（水）</th><td>11：00</td><td>16：00</td></tr>
        <tr><th>3<br />（木）</th><td>11：00</td><td>貸切</td></tr>
      </table>
      <p class="schedule-footer">※貸切公演が入る場合があります</p>
    </section>`;
    const performance = `<section id="timetable"><h3>上演時間</h3>
      <dl class="list type-part"><dt><span>11：00開演</span></dt><dd><ul class="list type-program">
        <li class="item"><time class="time">11：00－11：35</time></li>
        <li class="item type-interlude"><span class="span">幕間 30分</span></li>
        <li class="item"><time class="time">12：05－1：35</time></li>
        <li class="item type-interlude"><span class="span">幕間 20分</span></li>
        <li class="item"><time class="time">1：55－2：30</time></li>
      </ul></dd></dl>
      <dl class="list type-part"><dt><span>16：00開演</span></dt><dd><ul class="list type-program">
        <li class="item"><time class="time">4：00－4：35</time></li>
        <li class="item type-interlude"><span class="span">幕間 30分</span></li>
        <li class="item"><time class="time">5：05－6：35</time></li>
        <li class="item type-interlude"><span class="span">幕間 20分</span></li>
        <li class="item"><time class="time">6：55－7：30</time></li>
      </ul></dd></dl>
      <div>※上演時間は変更になる可能性があります</div>
    </section>`;
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kyoto/play/955"><h3 class="ttl">流白浪燦星</h3></a><p class="term">2026年9月2日（水）～3日（木）</p></li>'
          : `<p class="text type-timetable">昼の部 午前11時～ 夜の部 午後4時～ 〖休演・貸切〗日程詳細をご確認ください</p>
             <p class="text type-term">2026年9月2日（水）～3日（木）</p>
             <p class="text type-theater">南座</p>${performance}${calendar}`,
      ),
    );
    const held = vi.fn();
    const [draft] = await adapter.acquire(source, held);
    expect(held).not.toHaveBeenCalled();
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.occurrences).toEqual([
      {
        startsAt: "2026-09-02T11:00:00+09:00",
        endsAt: "2026-09-02T14:30:00+09:00",
      },
      {
        startsAt: "2026-09-02T16:00:00+09:00",
        endsAt: "2026-09-02T19:30:00+09:00",
      },
      {
        startsAt: "2026-09-03T11:00:00+09:00",
        endsAt: "2026-09-03T14:30:00+09:00",
      },
    ]);
  });

  it("stages approximate closing times until an act-by-act timetable is published", async () => {
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/979"><h3 class="ttl">錦秋十月大歌舞伎</h3></a><p class="term">2026年10月2日（金）～3日（土）</p></li>'
          : `<p class="text type-timetable">第一部 午前11時～ 第二部 午後2時30分～ 第三部 午後6時～ 終演予定時間：第一部 午後1時35分頃／第二部 午後5時05分頃／第三部 午後9時10分頃 ※終演予定時間は変更になる可能性があります</p>
             <p class="text type-term">2026年10月2日（金）～3日（土）</p>
             <p class="text type-theater">歌舞伎座</p>`,
      ),
    );
    const [draft] = await adapter.acquire(source);
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.occurrences.map((item) => item.endsAt)).toEqual([
      "2026-10-02T13:35:00+09:00",
      "2026-10-02T17:05:00+09:00",
      "2026-10-02T21:10:00+09:00",
      "2026-10-03T13:35:00+09:00",
      "2026-10-03T17:05:00+09:00",
      "2026-10-03T21:10:00+09:00",
    ]);
    expect(draft.proposal.memo).toContain("概算予定");
  });

  it("reports an unsupported performance-time section as a held page", async () => {
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">2026年9月2日（水）～3日（木）</p></li>'
          : `<p class="type-timetable">昼の部 午前11時～ 夜の部 午後4時～</p>
             <p class="type-term">2026年9月2日（水）～3日（木）</p>
             <p class="type-theater">歌舞伎座</p>
             <section id="timetable"><h3>上演時間</h3><p>未対応の構造</p></section>`,
      ),
    );
    const held: string[] = [];
    const drafts = await adapter.acquire(source, (page) => {
      held.push(page.officialExternalId);
    });
    expect(drafts).toEqual([]);
    expect(held).toEqual(["978"]);
  });

  it("reports only unverified detail pages while retaining verified siblings", async () => {
    const validUrl = "https://www.kabuki-bito.jp/theaters/kabukiza/play/978";
    const heldUrl = "https://www.kabuki-bito.jp/theaters/kabukiza/play/979";
    const index = [
      '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">確認済み公演</h3></a><p class="term">2026年10月1日～2日</p></li>',
      '<li class="item"><a href="/theaters/kabukiza/play/979"><h3 class="ttl">保留公演</h3></a><p class="term">2026年10月1日～2日</p></li>',
    ].join("");
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? index
          : url === validUrl
            ? '<p class="type-timetable">1日（木） 午前11時～ 2日（金） 午前11時～</p><p class="type-theater">歌舞伎座</p>'
            : '<p class="type-timetable">※2日は第一部のみ</p><p class="type-theater">歌舞伎座</p>',
      ),
    );
    const held = vi.fn();
    const drafts = await adapter.acquire(source, held);
    expect(drafts.map((draft) => draft.officialExternalId)).toEqual(["978"]);
    expect(held).toHaveBeenCalledExactlyOnceWith({
      canonicalUrl: heldUrl,
      officialExternalId: "979",
      title: "保留公演",
      startsOn: "2026-10-01",
      endsOn: "2026-10-02",
      reasonCode: "source_parse",
    });
  });

  it("bounds detail-page concurrency and pauses between batches", async () => {
    const index = [1, 2, 3, 4, 5]
      .map(
        (id) =>
          `<li class="item"><a href="/theaters/kabukiza/play/${id}"><h3 class="ttl">公演${id}</h3></a><p class="term">2026年10月1日～2日</p></li>`,
      )
      .join("");
    let active = 0;
    let peak = 0;
    const pause = vi.fn(async () => {});
    const adapter = createKabukiBitoAdapter(async (_source, url) => {
      if (url === source.canonicalUrl) return document(url, index);
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return document(
        url,
        `<p class="text type-timetable">1日（木） 午前11時～ 2日（金） 午前11時～</p><p class="text type-theater">歌舞伎座</p>`,
      );
    }, pause);

    expect(await adapter.acquire(source)).toHaveLength(5);
    expect(peak).toBe(2);
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it("waits for a sibling detail request after one fetch fails", async () => {
    const index = [1, 2]
      .map(
        (id) =>
          `<li class="item"><a href="/theaters/kabukiza/play/${id}"><h3 class="ttl">公演${id}</h3></a><p class="term">2026年10月1日～2日</p></li>`,
      )
      .join("");
    let failFirst: (error: Error) => void = () => {
      throw new Error("first detail was not requested");
    };
    let finishSecond: () => void = () => {
      throw new Error("second detail was not requested");
    };
    let detailRequests = 0;
    const adapter = createKabukiBitoAdapter(async (_source, url) => {
      if (url === source.canonicalUrl) return document(url, index);
      detailRequests += 1;
      if (url.endsWith("/1")) {
        return new Promise<OfficialHtmlDocument>((_resolve, reject) => {
          failFirst = reject;
        });
      }
      return new Promise<OfficialHtmlDocument>((resolve) => {
        finishSecond = () =>
          resolve(
            document(
              url,
              `<p class="text type-timetable">昼の部 午前11時～</p><p class="text type-theater">歌舞伎座</p>`,
            ),
          );
      });
    });
    const held = vi.fn();
    const acquisition = adapter.acquire(source, held);
    let completed = false;
    void acquisition.then(
      () => {
        completed = true;
      },
      () => {
        completed = true;
      },
    );
    const outcome =
      expect(acquisition).rejects.toBeInstanceOf(SourceFetchFailure);
    await vi.waitFor(() => expect(detailRequests).toBe(2));
    failFirst(new SourceFetchFailure());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completed).toBe(false);
    finishSecond();
    await outcome;
    expect(completed).toBe(true);
    expect(held).not.toHaveBeenCalled();
  });

  it("preserves an early parse failure when a lower-index sibling fails later", async () => {
    const index = [1, 2]
      .map(
        (id) =>
          `<li class="item"><a href="/theaters/kabukiza/play/${id}"><h3 class="ttl">公演${id}</h3></a><p class="term">2026年10月1日～2日</p></li>`,
      )
      .join("");
    let failFirst: (error: Error) => void = () => {
      throw new Error("first detail was not requested");
    };
    let secondRequested = false;
    const adapter = createKabukiBitoAdapter(async (_source, url) => {
      if (url === source.canonicalUrl) return document(url, index);
      if (url.endsWith("/1")) {
        return new Promise<OfficialHtmlDocument>((_resolve, reject) => {
          failFirst = reject;
        });
      }
      secondRequested = true;
      return document(url, `<p class="text type-theater">歌舞伎座</p>`);
    });
    const acquisition = adapter.acquire(source);
    const outcome = expect(acquisition).rejects.toMatchObject({
      canonicalUrl: "https://www.kabuki-bito.jp/theaters/kabukiza/play/2",
      reason: "unsupported_format",
    });
    await vi.waitFor(() => expect(secondRequested).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    failFirst(new SourceFetchFailure());
    await outcome;
  });

  it("fails closed before detail fetches if the index exceeds the scan cap", async () => {
    const index = Array.from(
      { length: 31 },
      (_, id) =>
        `<li class="item"><a href="/theaters/kabukiza/play/${id + 1}"><h3 class="ttl">公演${id + 1}</h3></a><p class="term">2026年10月1日～2日</p></li>`,
    ).join("");
    const fetcher = vi.fn(async (_source, url: string) => {
      if (url !== source.canonicalUrl)
        throw new Error("unexpected detail fetch");
      return document(url, index);
    });
    const adapter = createKabukiBitoAdapter(fetcher);
    const held = vi.fn();

    await expect(adapter.acquire(source, held)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(held).not.toHaveBeenCalled();
  });

  it("uses the official play id from the index", () => {
    const [fact] = parseKabukiIndex(
      source,
      `
      <li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">十月大歌舞伎</h3></a><p class="term">2026年10月1日（木）～25日（日）</p></li>`,
    );
    if (fact === undefined) throw new Error("fixture was not parsed");
    expect(fact).toMatchObject({
      officialId: "978",
      theater: "kabukiza",
      startsOn: "2026-10-01",
      endsOn: "2026-10-25",
    });
  });

  it.each(["dated row", "month-only row", "month-range row", "news teaser"])(
    "rejects a conflicting work ID in a %s before fetching details",
    async (shape) => {
      const term =
        shape === "month-only row"
          ? "2027年4月"
          : shape === "month-range row"
            ? "2027年5月～6月"
            : "2026年10月1日～2日";
      const conflicting =
        shape === "news teaser"
          ? '<section class="l-update"><li class="item"><a href="/theaters/kyoto/play/978"><dl class="type-date"><dt><time>2026/09/25</time></dt><dd>news</dd></dl></a></li></section>'
          : `<li class="item"><a href="/theaters/kyoto/play/978"><h3 class="ttl">Other work</h3></a><p class="term">${term}</p></li>`;
      const index = `<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">First work</h3></a><p class="term">2026年10月1日～2日</p></li>${conflicting}`;
      const fetcher = vi.fn<OfficialHtmlFetcher>(async (_source, url) =>
        document(url, index),
      );
      const held = vi.fn();
      const adapter = createKabukiBitoAdapter(fetcher);

      await expect(adapter.acquire(source, held)).rejects.toThrow(
        SourceParseFailure,
      );
      expect(fetcher).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledWith(source, source.canonicalUrl);
      expect(held).not.toHaveBeenCalled();
    },
  );

  it("keeps shared Ticket index parsing outside the Event uniqueness gate", () => {
    const index = ["kabukiza", "kyoto"]
      .map(
        (theater) =>
          `<li class="item"><a href="/theaters/${theater}/play/978"><h3 class="ttl">Work</h3></a><p class="term">2026年10月1日～2日</p></li>`,
      )
      .join("");
    expect(parseKabukiIndex(source, index).map((fact) => fact.theater)).toEqual(
      ["kabukiza", "kyoto"],
    );
  });

  it.each([
    "https://www.kabuki-bito.jp/theaters/kyoto/play/978",
    "https://www.kabuki-bito.jp/theaters/kabukiza/play/979",
  ])("rejects a final redirect to another work: %s", async (finalUrl) => {
    const fetcher = vi.fn<OfficialHtmlFetcher>(async (_source, url) =>
      document(
        url === source.canonicalUrl ? url : finalUrl,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">Work</h3></a><p class="term">2026年10月1日～2日</p></li>'
          : '<p class="text type-timetable">1日 午前11時～ 2日 午前11時～</p><p class="text type-theater">歌舞伎座</p>',
      ),
    );
    const held = vi.fn();
    await expect(
      createKabukiBitoAdapter(fetcher).acquire(source, held),
    ).rejects.toThrow(SourceParseFailure);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(held).not.toHaveBeenCalled();
  });

  it("preserves the Event identity when news repeats the same work URL", async () => {
    const detailUrl = "https://www.kabuki-bito.jp/theaters/kabukiza/play/978";
    const index =
      '<section class="l-update"><li class="item"><a href="/theaters/kabukiza/play/978"><dl class="type-date"><dt><time>2026/09/25</time></dt><dd>news</dd></dl></a></li></section><li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">Work</h3></a><p class="term">2026年10月1日～2日</p></li>';
    const fetcher = vi.fn<OfficialHtmlFetcher>(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? index
          : '<p class="text type-timetable">1日 午前11時～ 2日 午前11時～</p><p class="text type-theater">歌舞伎座</p>',
      ),
    );
    const held = vi.fn();
    const drafts = await createKabukiBitoAdapter(fetcher).acquire(source, held);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      canonicalUrl: detailUrl,
      officialExternalId: "978",
      proposal: { sourceKey: "kabuki-bito:kabukiza:play:978" },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(held).not.toHaveBeenCalled();
  });

  it("deduplicates teaser links and stages only exact-dated full rows", () => {
    const facts = parseKabukiIndex(
      source,
      `
      <section class="l-update"><ul>
        <li class="item"><a href="/theaters/kabukiza/play/978"><dl class="type-date"><dt><time>2026/09/24</time></dt><dd>news</dd></dl></a></li>
        <li class="item"><a href="/theaters/other/play/996"><dl class="type-date"><dt><time>2026/09/25</time></dt><dd>news for a past production</dd></dl></a></li>
      </ul></section>
      <li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演A</h3></a><p class="term">2026年9月25日（金）</p></li>
      <li class="item"><a href="/theaters/kabukiza/play/979"><h3 class="ttl">公演B</h3></a><p class="term">2027年4月</p></li>`,
    );
    expect(facts).toMatchObject([
      {
        officialId: "978",
        startsOn: "2026-09-25",
        endsOn: "2026-09-25",
      },
    ]);
  });

  it("skips month-range teaser rows while parsing exact-dated rows", () => {
    const facts = parseKabukiIndex(
      source,
      `
      <li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">十月大歌舞伎</h3></a><p class="term">2026年10月1日（木）～25日（日）</p></li>
      <li class="item"><a href="/theaters/other/play/1014"><h3 class="ttl">平成中村座 姫路城公演</h3></a><p class="term">2027年5月～6月</p></li>
      <li class="item"><a href="/theaters/other/play/1015"><h3 class="ttl">年末年始予告公演</h3></a><p class="term">2027年12月～2028年1月</p></li>
      <li class="item"><a href="/theaters/other/play/1016"><h3 class="ttl">波ダッシュ予告公演</h3></a><p class="term">2027年7月〜8月</p></li>
      <li class="item"><a href="/theaters/kyoto/play/980"><h3 class="ttl">南座公演</h3></a><p class="term">2026年11月3日（火・祝）</p></li>`,
    );
    expect(facts).toEqual([
      {
        officialId: "978",
        theater: "kabukiza",
        canonicalUrl: "https://www.kabuki-bito.jp/theaters/kabukiza/play/978",
        title: "十月大歌舞伎",
        startsOn: "2026-10-01",
        endsOn: "2026-10-25",
      },
      {
        officialId: "980",
        theater: "kyoto",
        canonicalUrl: "https://www.kabuki-bito.jp/theaters/kyoto/play/980",
        title: "南座公演",
        startsOn: "2026-11-03",
        endsOn: "2026-11-03",
      },
    ]);
  });

  it("acquires dated rows and skips fetching month-range teaser details", async () => {
    const datedUrl = "https://www.kabuki-bito.jp/theaters/kabukiza/play/978";
    const index = [
      '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">十月大歌舞伎</h3></a><p class="term">2026年10月1日～2日</p></li>',
      '<li class="item"><a href="/theaters/other/play/1014"><h3 class="ttl">平成中村座 姫路城公演</h3></a><p class="term">2027年5月～6月</p></li>',
    ].join("");
    const fetcher = vi.fn<OfficialHtmlFetcher>(async (_source, url) => {
      if (url === source.canonicalUrl) return document(url, index);
      if (url === datedUrl) {
        return document(
          url,
          '<p class="text type-timetable">1日（木） 午前11時～ 2日（金） 午前11時～</p><p class="text type-theater">歌舞伎座</p>',
        );
      }
      throw new Error(`unexpected URL ${url}`);
    });
    const held = vi.fn();
    const drafts = await createKabukiBitoAdapter(fetcher).acquire(source, held);
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.officialExternalId).toBe("978");
    expect(draft.proposal.sourceKey).toBe("kabuki-bito:kabukiza:play:978");
    expect(draft.proposal.genre).toBe("kabuki");
    expect(draft.proposal.occurrences).toHaveLength(2);
    expect(fetcher.mock.calls.map((call) => call[1])).toEqual([
      source.canonicalUrl,
      datedUrl,
    ]);
    expect(held).not.toHaveBeenCalled();
  });

  it.each([
    ["2026年11月3日（火・祝）", "2026-11-03"],
    ["2027年3月22日（月・休）", "2027-03-22"],
  ])("accepts a verified holiday date %s", (term, expected) => {
    const [fact] = parseKabukiIndex(
      source,
      `<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">${term}</p></li>`,
    );
    expect(fact?.startsOn).toBe(expected);
    expect(fact?.endsOn).toBe(expected);
  });

  it("fails closed when there are no full rows or a full date is malformed", () => {
    expect(() =>
      parseKabukiIndex(
        source,
        `<div class="item"><a href="/theaters/kabukiza/play/978">teaser</a></div>`,
      ),
    ).toThrow(SourceParseFailure);
    expect(() =>
      parseKabukiIndex(
        source,
        `<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演A</h3></a><p class="term">2026年9月頃</p></li>`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it("fails closed if a schedule row loses its title and term", () => {
    expect(() =>
      parseKabukiIndex(
        source,
        `<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演A</h3></a><p class="term">2026年10月1日（木）</p></li>
         <li class="item"><a href="/theaters/kabukiza/play/979">公演B</a></li>`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it.each([
    "2026年10月1日（金）～2日（金）",
    "2026年10月1日（木）～2日（金） ※3日は中止",
    "2026年10月1日（木）～2日（土）",
    "2027年0月",
    "2027年13月",
    "2027年5月～5月",
    "2027年6月～5月",
    "2027年6月～2027年5月",
    "2027年5月～2026年6月",
    "2027年5月～13月",
    "2027年0月～6月",
    "2027年5月～6月頃",
    "2027年5月～6月 ※予定",
    "2027年5月1日～6月",
    "2027年5月～6月1日",
  ])("rejects inconsistent or trailing index date text: %s", (term) => {
    expect(() =>
      parseKabukiIndex(
        source,
        `<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">${term}</p></li>`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it.each([
    ["month-only", "2027年4月"],
    ["month-range", "2027年5月～6月"],
  ])("counts %s full rows against the index scan cap", (_label, term) => {
    const index = Array.from(
      { length: 31 },
      (_, id) =>
        `<li class="item"><a href="/theaters/kabukiza/play/${id + 1}"><h3 class="ttl">公演${id + 1}</h3></a><p class="term">${term}</p></li>`,
    ).join("");
    expect(() => parseKabukiIndex(source, index)).toThrow(SourceParseFailure);
  });

  it("counts stale news teasers against the index scan cap", () => {
    const teasers = Array.from(
      { length: 30 },
      (_, id) =>
        `<li class="item"><a href="/theaters/other/play/${id + 1}"><dl class="type-date"><dt><time>2026/09/25</time></dt><dd>news</dd></dl></a></li>`,
    ).join("");
    const fullRow =
      '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">2026年10月1日（木）</p></li>';
    expect(() =>
      parseKabukiIndex(
        source,
        `<section class="l-update"><ul>${teasers}</ul></section>${fullRow}`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it("maps explicit per-date headline times without expanding them across the range", () => {
    const occurrences = parseKabukiDetailedOccurrences(
      "2026-09-25",
      "2026-09-27",
      "25日（金） 午後6時～ 26日（土） 午後2時～ 27日（日） 午後2時～",
    );
    expect(occurrences.map((item) => item.startsAt)).toEqual([
      "2026-09-25T18:00:00+09:00",
      "2026-09-26T14:00:00+09:00",
      "2026-09-27T14:00:00+09:00",
    ]);
  });

  it("rejects a multi-day headline without day-level evidence", () => {
    expect(() =>
      parseKabukiDetailedOccurrences(
        "2026-10-01",
        "2026-10-25",
        "第一部 午前11時 第二部 午後4時",
      ),
    ).toThrow(SourceParseFailure);
  });

  it("rejects explicit times that omit a day in the listed range", () => {
    expect(() =>
      parseKabukiDetailedOccurrences(
        "2026-09-25",
        "2026-09-27",
        "25日（金） 午後6時～ 27日（日） 午後2時～",
      ),
    ).toThrow(SourceParseFailure);
  });

  it.each([
    "1日（金） 午前11時～",
    "1日（木） 午後13時～",
    "1日（木） 午前0時～",
  ])("rejects inconsistent per-date annotations or clocks: %s", (text) => {
    expect(() =>
      parseKabukiDetailedOccurrences("2026-10-01", "2026-10-01", text),
    ).toThrow(SourceParseFailure);
  });

  it("holds an unrecognized headline element structure", async () => {
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">2026年10月1日～2日</p></li>'
          : '<p class="type-timetable"><em>昼の部 午前11時～</em></p><p class="type-theater">歌舞伎座</p>',
      ),
    );
    await expect(adapter.acquire(source)).rejects.toThrow(SourceParseFailure);
  });

  it("holds a headline outside its observed container", async () => {
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">2026年10月1日～2日</p></li>'
          : '<aside><p class="type-timetable">昼の部 午前11時～</p></aside><p class="type-theater">歌舞伎座</p>',
      ),
    );
    await expect(adapter.acquire(source)).rejects.toThrow(SourceParseFailure);
  });

  it.each([
    {
      name: "redirected play identity",
      url: "https://www.kabuki-bito.jp/theaters/kabukiza/play/999",
      period: "2026年10月1日～2日",
    },
    {
      name: "changed detail period",
      url: "https://www.kabuki-bito.jp/theaters/kabukiza/play/978",
      period: "2026年10月10日～11日",
    },
  ])("rejects a $name", async ({ url: detailUrl, period }) => {
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url === source.canonicalUrl ? url : detailUrl,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">2026年10月1日～2日</p></li>'
          : `<p class="type-timetable">昼の部 午前11時～</p><p class="text type-term">${period}</p><p class="type-theater">歌舞伎座</p>`,
      ),
    );
    const held = vi.fn();
    await expect(adapter.acquire(source, held)).rejects.toThrow(
      SourceParseFailure,
    );
    expect(held).not.toHaveBeenCalled();
  });

  it("does not stage an Event-only draft when a single day has no public showtime", () => {
    expect(() =>
      parseKabukiDetailedOccurrences(
        "2026-10-01",
        "2026-10-01",
        "昼の部 午前11時～ 【貸切】1日",
      ),
    ).toThrow(SourceParseFailure);
  });

  it("stages an exact-dated Event without Occurrences when opening times are unpublished", async () => {
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(
        url,
        url === source.canonicalUrl
          ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">2026年10月1日～2日</p></li>'
          : '<p class="type-timetable">【休演】2日（金）</p><p class="type-theater">歌舞伎座</p>',
      ),
    );
    const [draft] = await adapter.acquire(source);
    expect(draft?.candidateKind).toBe("event");
    if (draft?.candidateKind !== "event")
      throw new Error("missing Event draft");
    expect(draft.proposal.startsOn).toBe("2026-10-01");
    expect(draft.proposal.endsOn).toBe("2026-10-02");
    expect(draft.proposal.genre).toBe("kabuki");
    expect(draft.proposal.occurrences).toEqual([]);
  });

  it.each([
    "14：00",
    "※開演時刻が変更になりました",
    "※公演中止",
    "※2日は第一部のみ",
    "【休演】2日（金） ※3日は夜の部のみ",
    "【休演】4日（日）",
  ])(
    "does not downgrade a schedule-bearing detail to Event-only: %s",
    async (timetable) => {
      const adapter = createKabukiBitoAdapter(async (_source, url) =>
        document(
          url,
          url === source.canonicalUrl
            ? '<li class="item"><a href="/theaters/kabukiza/play/978"><h3 class="ttl">公演</h3></a><p class="term">2026年10月1日～2日</p></li>'
            : `<p class="type-timetable">${timetable}</p><p class="type-theater">歌舞伎座</p>`,
        ),
      );
      await expect(adapter.acquire(source)).rejects.toThrow(SourceParseFailure);
    },
  );
});

describe("Kabuki detail timetable isolation", () => {
  const period = '<p class="type-term">2026年10月1日～2日</p>';
  const timetable =
    '<p class="type-timetable">1日（木） 午前11時～ 2日（金） 午前11時～</p>';
  const urlFor = (id: number) =>
    `https://www.kabuki-bito.jp/theaters/kabukiza/play/${id}`;
  const indexFor = (...ids: number[]) =>
    ids
      .map(
        (id) =>
          `<li class="item"><a href="/theaters/kabukiza/play/${id}"><h3 class="ttl">公演${id}</h3></a><p class="term">2026年10月1日～2日</p></li>`,
      )
      .join("");

  it.each([
    ["missing", ""],
    ["duplicate", timetable + timetable],
    ["nested markup", '<p class="type-timetable"><em>午前11時～</em></p>'],
    ["wrong container", `<aside>${timetable}</aside>`],
  ])(
    "holds a %s timetable while retaining a verified sibling",
    async (_name, malformed) => {
      const fetcher = vi.fn<OfficialHtmlFetcher>(async (_source, url) =>
        document(
          url,
          url === source.canonicalUrl
            ? indexFor(1, 2)
            : period + (url === urlFor(1) ? malformed : timetable),
        ),
      );
      const held = vi.fn();
      const drafts = await createKabukiBitoAdapter(fetcher).acquire(
        source,
        held,
      );
      expect(drafts.map((draft) => draft.officialExternalId)).toEqual(["2"]);
      const verified = drafts[0];
      if (verified?.candidateKind !== "event")
        throw new Error("event draft missing");
      expect(
        verified.proposal.occurrences.map((item) => item.startsAt),
      ).toEqual(["2026-10-01T11:00:00+09:00", "2026-10-02T11:00:00+09:00"]);
      expect(held.mock.calls).toEqual([
        [
          {
            canonicalUrl: urlFor(1),
            officialExternalId: "1",
            title: "公演1",
            startsOn: "2026-10-01",
            endsOn: "2026-10-02",
            reasonCode: "source_parse",
          },
        ],
      ]);
      expect(fetcher.mock.calls.map((call) => call[1])).toEqual([
        source.canonicalUrl,
        urlFor(1),
        urlFor(2),
      ]);
    },
  );

  it.each([
    ["missing period", ""],
    ["duplicate period", period + period],
    ["unreadable period", '<p class="type-term">2026年秋</p>'],
    ["invalid date", '<p class="type-term">2026年10月32日</p>'],
    [
      "wrong weekday",
      '<p class="type-term">2026年10月1日（金）～2日（金）</p>',
    ],
    ["reversed period", '<p class="type-term">2026年10月2日～1日</p>'],
    ["month-only period", '<p class="type-term">2026年10月</p>'],
    ["month-range period", '<p class="type-term">2026年10月～11月</p>'],
    [
      "index/detail contradiction",
      '<p class="type-term">2026年10月10日～11日</p>',
    ],
  ])(
    "keeps %s fatal even with an unreadable timetable",
    async (_name, invalidPeriod) => {
      const adapter = createKabukiBitoAdapter(async (_source, url) =>
        url === source.canonicalUrl
          ? document(url, indexFor(1, 2))
          : {
              ...document(url, period),
              // Bypass the fixture's automatic missing-period insertion.
              body: `<div class="box type-content">${url === urlFor(1) ? invalidPeriod : period}</div>`,
            },
      );
      const held = vi.fn();
      await expect(adapter.acquire(source, held)).rejects.toMatchObject({
        canonicalUrl: urlFor(1),
        reason: "unsupported_format",
      });
      expect(held).not.toHaveBeenCalled();
    },
  );

  it("keeps the no-callback path strict and permits an explicit all-held batch", async () => {
    const fetcher: OfficialHtmlFetcher = async (_source, url) =>
      document(url, url === source.canonicalUrl ? indexFor(1, 2) : period);
    await expect(
      createKabukiBitoAdapter(fetcher).acquire(source),
    ).rejects.toMatchObject({
      canonicalUrl: urlFor(1),
      reason: "unsupported_format",
    });
    const held = vi.fn<(page: HeldSourcePage) => void>();
    await expect(
      createKabukiBitoAdapter(fetcher).acquire(source, held),
    ).resolves.toEqual([]);
    expect(held.mock.calls.map(([page]) => page.officialExternalId)).toEqual([
      "1",
      "2",
    ]);
  });

  it.each([false, true])(
    "drains both siblings and preserves a fatal request error (fatal first: %s)",
    async (fatalFirst) => {
      let finishHeld!: (value: OfficialHtmlDocument) => void;
      let failSibling!: (error: Error) => void;
      const fatal = new SourceParseFailure(urlFor(2), "request_limit");
      const fetcher: OfficialHtmlFetcher = async (_source, url) => {
        if (url === source.canonicalUrl) return document(url, indexFor(1, 2));
        return new Promise<OfficialHtmlDocument>((resolve, reject) => {
          if (url === urlFor(1)) finishHeld = resolve;
          else failSibling = reject;
        });
      };
      const held = vi.fn();
      const acquisition = createKabukiBitoAdapter(fetcher).acquire(
        source,
        held,
      );
      let completed = false;
      void acquisition.then(
        () => {
          completed = true;
        },
        () => {
          completed = true;
        },
      );
      const outcome = expect(acquisition).rejects.toBe(fatal);
      await vi.waitFor(() => expect(failSibling).toBeTypeOf("function"));
      if (fatalFirst) failSibling(fatal);
      else finishHeld(document(urlFor(1), period));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(completed).toBe(false);
      expect(held).not.toHaveBeenCalled();
      if (fatalFirst) finishHeld(document(urlFor(1), period));
      else failSibling(fatal);
      await outcome;
      expect(completed).toBe(true);
      expect(held).not.toHaveBeenCalled();
    },
  );

  it.each([
    new SourceParseFailure(null, "request_limit"),
    new SourceFetchFailure(),
    new Error("unexpected parser failure"),
  ])(
    "does not hold non-format errors inside the parse boundary: %s",
    async (fatal) => {
      const parser = vi
        .spyOn(performanceTimes, "withKabukiPerformanceEnds")
        .mockImplementation(() => {
          throw fatal;
        });
      try {
        const adapter = createKabukiBitoAdapter(async (_source, url) =>
          document(
            url,
            url === source.canonicalUrl ? indexFor(1) : period + timetable,
          ),
        );
        const held = vi.fn();
        const outcome = expect(adapter.acquire(source, held)).rejects;
        if (fatal instanceof SourceParseFailure)
          await outcome.toMatchObject({
            canonicalUrl: null,
            reason: "request_limit",
          });
        else await outcome.toBe(fatal);
        expect(held).not.toHaveBeenCalled();
      } finally {
        parser.mockRestore();
      }
    },
  );

  it("propagates a held-report callback failure", async () => {
    const fatal = new Error("report callback failed");
    const adapter = createKabukiBitoAdapter(async (_source, url) =>
      document(url, url === source.canonicalUrl ? indexFor(1) : period),
    );
    await expect(
      adapter.acquire(source, () => {
        throw fatal;
      }),
    ).rejects.toBe(fatal);
  });
});

describe("Kabuki /theaters/other/ observed formats", () => {
  // Real-page-equivalent HTML structures observed on 2026-12-25.
  function observedOtherDetail(params: {
    readonly status: string;
    readonly term: string;
    readonly timetable: string;
    readonly theater: string;
    readonly extra?: string;
  }): string {
    return `<div class="box type-content">
      <p class="type-term text blue">${params.status}</p>
      <p class="text type-term">${params.term}</p>
      <p class="text type-timetable">${params.timetable}</p>
      <p class="text type-theater">${params.theater}</p>
      <p class="text type-part"></p>
    </div>
    <p class="note text">公演日、上演時間、出演者、演目などが急遽予定変更となる場合がございます。あらかじめご了承ください</p>
    <a class="btn type-calendar" href="/ticket-schedule">チケット発売カレンダー</a>
    ${params.extra ?? ""}`;
  }

  async function acquireObserved(
    playId: string,
    title: string,
    indexTerm: string,
    detailHtml: string,
  ) {
    const detailUrl = `https://www.kabuki-bito.jp/theaters/other/play/${playId}`;
    const indexHtml = `<li class="item"><a href="/theaters/other/play/${playId}"><h3 class="ttl">${title}</h3></a><p class="term">${indexTerm}</p></li>`;
    const held = vi.fn<(page: HeldSourcePage) => void>();
    const adapter = createKabukiBitoAdapter(async (_source, url) => ({
      url,
      body: url === source.canonicalUrl ? indexHtml : detailHtml,
      observedAt: "2026-12-25T02:00:00.000Z",
      contentHash: "a".repeat(64),
      etag: null,
      lastModified: null,
    }));
    const drafts = await adapter.acquire(source, held);
    return { drafts, held, detailUrl };
  }

  it("acquires play/1011 (Misonoza) with daily approximate closing times", async () => {
    const { drafts, held } = await acquireObserved(
      "1011",
      "片岡仁左衛門 坂東玉三郎 ～お話とシネマのひととき～",
      "2027年1月3日（日）～5日（火）",
      observedOtherDetail({
        status: "チケット好評販売中",
        term: "\n\t\t\t\t\t2027年1月3日（日）～5日（火）\t\t\t\t",
        timetable:
          "\n\t\t\t\t\t\u3000午後2時～<br /><br />\r\n終演予定時間：<br />\r\n3日 午後4時40分頃／4日 午後4時35分頃／5日 午後4時40分頃<br />\r\n※終演予定時間は変更になる可能性があります\t\t\t\t",
        theater: "劇場：御園座",
      }),
    );
    expect(held).not.toHaveBeenCalled();
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.sourceKey).toBe("kabuki-bito:other:play:1011");
    expect(draft.proposal.venue).toBe("御園座");
    expect(draft.proposal.occurrences).toEqual([
      {
        startsAt: "2027-01-03T14:00:00+09:00",
        endsAt: "2027-01-03T16:40:00+09:00",
      },
      {
        startsAt: "2027-01-04T14:00:00+09:00",
        endsAt: "2027-01-04T16:35:00+09:00",
      },
      {
        startsAt: "2027-01-05T14:00:00+09:00",
        endsAt: "2027-01-05T16:40:00+09:00",
      },
    ]);
    expect(draft.proposal.memo).toBe(
      "終演時刻は公式の概算予定。最新情報は元ページで確認",
    );
    expect(
      validateEventEntries([{ raw: draft.proposal, where: "play/1011" }]).ok,
    ).toBe(true);
  });

  it("acquires play/1006 (Sadler's Wells, London) with Europe/London winter UTC offset", async () => {
    const { drafts, held } = await acquireObserved(
      "1006",
      "ロンドン歌舞伎舞踊公演",
      "2027年1月30日（土）～31日（日）",
      observedOtherDetail({
        status: "チケット好評販売中",
        term: "\n\t\t\t\t\t2027年1月30日（土）～31日（日）\t\t\t\t",
        timetable:
          "\n\t\t\t\t\t30日（土）\u3000午後7時30分～<br />\r\n31日（日）\u3000午後2時～<br />\r\n※現地時間\t\t\t\t",
        theater: "劇場：サドラーズ・ウェルズ劇場",
      }),
    );
    expect(held).not.toHaveBeenCalled();
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.sourceKey).toBe("kabuki-bito:other:play:1006");
    expect(draft.proposal.venue).toBe("サドラーズ・ウェルズ劇場");
    expect(draft.proposal.occurrences).toEqual([
      { startsAt: "2027-01-30T19:30:00+00:00", endsAt: null },
      { startsAt: "2027-01-31T14:00:00+00:00", endsAt: null },
    ]);
    expect(draft.proposal.memo).toBeNull();
    expect(
      validateEventEntries([{ raw: draft.proposal, where: "play/1006" }]).ok,
    ).toBe(true);
  });

  it("holds Sadler's Wells when the final-day evening start crosses endsOn in Asia/Tokyo", async () => {
    const { drafts, held } = await acquireObserved(
      "1006",
      "ロンドン歌舞伎舞踊公演",
      "2027年1月30日（土）～31日（日）",
      observedOtherDetail({
        status: "チケット好評販売中",
        term: "2027年1月30日（土）～31日（日）",
        timetable:
          "30日（土） 午後7時30分～<br />31日（日） 午後7時30分～<br />※現地時間",
        theater: "劇場：サドラーズ・ウェルズ劇場",
      }),
    );
    expect(drafts).toEqual([]);
    expect(held).toHaveBeenCalledOnce();
    expect(held).toHaveBeenCalledWith(
      expect.objectContaining({
        officialExternalId: "1006",
        startsOn: "2027-01-30",
        endsOn: "2027-01-31",
        reasonCode: "source_parse",
      }),
    );
  });

  it("checks Asia/Tokyo date range boundaries on both ends for local-time occurrences", () => {
    // London winter (UTC+0): 14:59 is 23:59 Tokyo (inside endsOn); 15:00 is next day 00:00 Tokyo (outside endsOn).
    expect(
      parseKabukiDetailedOccurrences(
        "2027-01-30",
        "2027-01-31",
        "30日（土） 午後7時30分～ 31日（日） 午後2時59分～ ※現地時間",
        "",
        undefined,
        undefined,
        undefined,
        { localTimeZone: "Europe/London" },
      ),
    ).toEqual([
      { startsAt: "2027-01-30T19:30:00+00:00", endsAt: null },
      { startsAt: "2027-01-31T14:59:00+00:00", endsAt: null },
    ]);
    expect(() =>
      parseKabukiDetailedOccurrences(
        "2027-01-30",
        "2027-01-31",
        "30日（土） 午後7時30分～ 31日（日） 午後3時～ ※現地時間",
        "",
        undefined,
        undefined,
        undefined,
        { localTimeZone: "Europe/London" },
      ),
    ).toThrow(SourceParseFailure);
    // London summer (BST UTC+1): 16:00 is next day 00:00 Tokyo (outside endsOn).
    expect(() =>
      parseKabukiDetailedOccurrences(
        "2027-07-10",
        "2027-07-11",
        "10日（土） 午後7時30分～ 11日（日） 午後4時～ ※現地時間",
        "",
        undefined,
        undefined,
        undefined,
        { localTimeZone: "Europe/London" },
      ),
    ).toThrow(SourceParseFailure);
    // Ahead of Tokyo (Pacific/Auckland, UTC+13 in Jan): 03:59 local is previous day 23:59 Tokyo (before startsOn); 04:00 is 00:00 Tokyo (inside startsOn).
    expect(() =>
      parseKabukiDetailedOccurrences(
        "2027-01-30",
        "2027-01-31",
        "30日（土） 午前3時59分～ 31日（日） 午後2時～ ※現地時間",
        "",
        undefined,
        undefined,
        undefined,
        { localTimeZone: "Pacific/Auckland" },
      ),
    ).toThrow(SourceParseFailure);
    expect(
      parseKabukiDetailedOccurrences(
        "2027-01-30",
        "2027-01-31",
        "30日（土） 午前4時～ 31日（日） 午後2時～ ※現地時間",
        "",
        undefined,
        undefined,
        undefined,
        { localTimeZone: "Pacific/Auckland" },
      ),
    ).toEqual([
      { startsAt: "2027-01-30T04:00:00+13:00", endsAt: null },
      { startsAt: "2027-01-31T14:00:00+13:00", endsAt: null },
    ]);
  });

  it("computes +01:00 BST offset for Sadler's Wells summer local-time performances", async () => {
    const { drafts, held } = await acquireObserved(
      "1999",
      "ロンドン夏公演",
      "2027年7月10日（土）～11日（日）",
      observedOtherDetail({
        status: "チケット好評販売中",
        term: "2027年7月10日（土）～11日（日）",
        timetable:
          "10日（土） 午後7時30分～<br />11日（日） 午後2時～<br />※現地時間",
        theater: "劇場：サドラーズ・ウェルズ劇場",
      }),
    );
    expect(held).not.toHaveBeenCalled();
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.occurrences).toEqual([
      { startsAt: "2027-07-10T19:30:00+01:00", endsAt: null },
      { startsAt: "2027-07-11T14:00:00+01:00", endsAt: null },
    ]);
  });

  it("handles Europe/London DST boundaries deterministically and fails closed on gap/overlap", () => {
    expect(zonedDateTime("2027-01-30", 0, 0, "Europe/London")).toBe(
      "2027-01-30T00:00:00+00:00",
    );
    expect(zonedDateTime("2027-07-15", 19, 30, "Europe/London")).toBe(
      "2027-07-15T19:30:00+01:00",
    );
    // UK clocks spring forward 01:00 -> 02:00 on 2027-03-28 (non-existent).
    expect(() => zonedDateTime("2027-03-28", 1, 30, "Europe/London")).toThrow(
      SourceParseFailure,
    );
    // UK clocks fall back 02:00 -> 01:00 on 2027-10-31 (ambiguous).
    expect(() => zonedDateTime("2027-10-31", 1, 30, "Europe/London")).toThrow(
      SourceParseFailure,
    );
    expect(() => zonedDateTime("2027-01-30", 19, 30, "Invalid/Zone")).toThrow(
      SourceParseFailure,
    );
  });

  it.each([
    [
      "unmapped overseas venue with local time notice",
      "劇場：メトロポリタン歌劇場",
      "30日（土） 午後7時30分～<br />31日（日） 午後2時～<br />※現地時間",
    ],
    [
      "domestic venue with local time notice",
      "劇場：歌舞伎座",
      "30日（土） 午後7時30分～<br />31日（日） 午後2時～<br />※現地時間",
    ],
    [
      "mapped overseas venue without local time notice",
      "劇場：サドラーズ・ウェルズ劇場",
      "30日（土） 午後7時30分～<br />31日（日） 午後2時～",
    ],
    [
      "mapped overseas venue with extra local time note",
      "劇場：サドラーズ・ウェルズ劇場",
      "30日（土） 午後7時30分～<br />31日（日） 午後2時～<br />※現地時間（変更あり）",
    ],
    [
      "mapped overseas venue with non-dated headline period",
      "劇場：サドラーズ・ウェルズ劇場",
      "午後7時30分～<br />※現地時間",
    ],
  ])("holds %s (fail-closed)", async (_label, theater, timetable) => {
    const { drafts, held } = await acquireObserved(
      "1006",
      "海外公演",
      "2027年1月30日（土）～31日（日）",
      observedOtherDetail({
        status: "チケット好評販売中",
        term: "2027年1月30日（土）～31日（日）",
        timetable,
        theater,
      }),
    );
    expect(drafts).toEqual([]);
    expect(held).toHaveBeenCalledOnce();
    expect(held).toHaveBeenCalledWith(
      expect.objectContaining({
        officialExternalId: "1006",
        reasonCode: "source_parse",
      }),
    );
  });

  it("acquires play/1007 (Hakataza) with only the published part and an undecided-part memo", async () => {
    const { drafts, held } = await acquireObserved(
      "1007",
      "六月博多座大歌舞伎",
      "2027年6月5日（土）～26日（土）",
      observedOtherDetail({
        status: "",
        term: "\n\t\t\t\t\t2027年6月5日（土）～26日（土）\t\t\t\t",
        timetable:
          "\n\t\t\t\t\t昼の部\u3000午前11時～<br />\r\n夜の部\u3000決定次第お知らせいたします\t\t\t\t",
        theater: "劇場：博多座",
      }),
    );
    expect(held).not.toHaveBeenCalled();
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.sourceKey).toBe("kabuki-bito:other:play:1007");
    expect(draft.proposal.venue).toBe("博多座");
    expect(draft.proposal.occurrences).toHaveLength(22);
    expect(draft.proposal.occurrences[0]).toEqual({
      startsAt: "2027-06-05T11:00:00+09:00",
      endsAt: null,
    });
    expect(draft.proposal.occurrences[21]).toEqual({
      startsAt: "2027-06-26T11:00:00+09:00",
      endsAt: null,
    });
    expect(
      draft.proposal.occurrences.every((item) =>
        item.startsAt.endsWith("T11:00:00+09:00"),
      ),
    ).toBe(true);
    expect(draft.proposal.memo).toBe("夜の部は開演時間未定のため未掲載");
    expect(
      validateEventEntries([{ raw: draft.proposal, where: "play/1007" }]).ok,
    ).toBe(true);
  });

  it("holds a partially undecided page if an act-by-act timetable section is present", async () => {
    const { drafts, held } = await acquireObserved(
      "1007",
      "六月博多座大歌舞伎",
      "2027年6月5日（土）～6日（日）",
      observedOtherDetail({
        status: "",
        term: "2027年6月5日（土）～6日（日）",
        timetable: "昼の部 午前11時～<br />夜の部 決定次第お知らせいたします",
        theater: "劇場：博多座",
        extra: `<section id="timetable"><h3>上演時間</h3><dl class="list type-part"><dt><span>昼の部</span></dt><dd><ul class="list type-program"><li class="item"><time class="time">11：00－2：30</time></li></ul></dd></dl></section>`,
      }),
    );
    expect(drafts).toEqual([]);
    expect(held).toHaveBeenCalledOnce();
  });

  it("acquires play/1002 (Nissay Theatre) excluding the rest day", async () => {
    const { drafts, held } = await acquireObserved(
      "1002",
      "日生劇場 四月陽春歌舞伎",
      "2027年4月7日（水）～25日（日）",
      observedOtherDetail({
        status: "2月21日（日）チケット発売予定",
        term: "\n\t\t\t\t\t2027年4月7日（水）～25日（日）\t\t\t\t",
        timetable:
          "\n\t\t\t\t\t昼の部\u3000午前11時30分～<br />\r\n夜の部\u3000午後4時～<br />\r\n【休演】15日（木）<br />\r\n<br />\r\n※夜の部の開演時間は予定です\t\t\t\t",
        theater: "劇場：日生劇場",
      }),
    );
    expect(held).not.toHaveBeenCalled();
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.sourceKey).toBe("kabuki-bito:other:play:1002");
    expect(draft.proposal.venue).toBe("日生劇場");
    expect(draft.proposal.occurrences).toHaveLength(36);
    const starts = draft.proposal.occurrences.map((item) => item.startsAt);
    expect(starts).not.toContain("2027-04-15T11:30:00+09:00");
    expect(starts).not.toContain("2027-04-15T16:00:00+09:00");
    expect(starts[0]).toBe("2027-04-07T11:30:00+09:00");
    expect(starts[1]).toBe("2027-04-07T16:00:00+09:00");
    expect(starts[35]).toBe("2027-04-25T16:00:00+09:00");
    expect(draft.proposal.memo).toBe(
      "公式日程の休演・貸切日をOccurrence候補から除外",
    );
    expect(
      validateEventEntries([{ raw: draft.proposal, where: "play/1002" }]).ok,
    ).toBe(true);
  });
});

function document(url: string, body: string): OfficialHtmlDocument {
  const isDetail = /\/play\/\d+/u.test(url);
  const detailBody =
    isDetail && !body.includes("type-term")
      ? `${body}<p class="text type-term">2026年10月1日～2日</p>`
      : body;
  return {
    url,
    body: isDetail
      ? `<div class="box type-content">${detailBody}</div>`
      : detailBody,
    observedAt: "2026-09-22T00:00:00.000Z",
    contentHash: "a".repeat(64),
    etag: null,
    lastModified: null,
  };
}
