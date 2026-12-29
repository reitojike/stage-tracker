import { describe, expect, it } from "vitest";
import type { TicketOpportunityAcquisitionDraft } from "../acquisition";
import { getOfficialSource } from "../source-registry";
import type { OfficialHtmlDocument } from "./http";
import {
  createShochikuTicketAdapter,
  parseShochikuSaleMilestone,
  parseShochikuSchedule,
} from "./shochiku-ticket";

const ticketSource = getOfficialSource("ticket.shochiku.schedule");
if (ticketSource === null) throw new Error("ticket source missing");

function officialDocument(url: string, body: string): OfficialHtmlDocument {
  return {
    url,
    body,
    observedAt: "2026-12-14T00:00:00.000Z",
    contentHash: "b".repeat(64),
    etag: null,
    lastModified: null,
  };
}

const html = `
  <h4 class="page-block__title title3" id="box1">歌舞伎座<br><span>東京都中央区</span></h4>
  <div class="performance__body">
    <h4 class="performance-title title_margin">秀山祭九月大歌舞伎</h4>
    <p class="agenda_size"><strong>2026年9月2日（水）～9月26日（土）</strong></p>
    <table>
      <tr><th>「松竹歌舞伎会」ゴールド会員</th><td>８月11日（火）～</td></tr>
      <tr><th>一般販売</th><td>8月14日～</td></tr>
    </table>
  </div>`;

describe("Shochiku ticket schedule", () => {
  it("preserves source labels and creates one fact per sale row", () => {
    expect(parseShochikuSchedule(html)).toEqual([
      {
        title: "秀山祭九月大歌舞伎",
        venue: "歌舞伎座",
        startsOn: "2026-09-02",
        endsOn: "2026-09-26",
        displayName: "「松竹歌舞伎会」ゴールド会員",
        rowText: "８月11日（火）～",
        milestone: {
          type: "sale_start",
          precision: "date",
          date: "2026-08-11",
        },
      },
      expect.objectContaining({
        displayName: "一般販売",
        milestone: {
          type: "sale_start",
          precision: "date",
          date: "2026-08-14",
        },
      }),
    ]);
  });

  it("normalizes equivalent Shochiku sale date and JST clock notation", () => {
    const original = parseShochikuSaleMilestone(
      "２０２６年９月２９日 午前１０時",
      "2026-10-01",
    );
    expect(original).toEqual({
      type: "sale_start",
      precision: "datetime",
      at: "2026-09-29T10:00:00+09:00",
    });
    expect(
      parseShochikuSaleMilestone("9月29日 10:00", "2026-10-01"),
    ).toEqual(original);
    expect(
      parseShochikuSaleMilestone("9月29日 10:30", "2026-10-01"),
    ).not.toEqual(original);
  });

  it("preserves exact time precision without inventing a default time", () => {
    expect(
      parseShochikuSaleMilestone("9月29日 10時～17時まで", "2026-10-01"),
    ).toEqual({
      type: "sale_start",
      precision: "window",
      startsAt: "2026-09-29T10:00:00+09:00",
      endsAt: "2026-09-29T17:00:00+09:00",
    });
    expect(
      parseShochikuSaleMilestone("ほうおう10月号到着後～", "2026-10-01"),
    ).toBeNull();
    expect(
      parseShochikuSaleMilestone("9月29日 10:00～17：30まで", "2026-10-01"),
    ).toEqual({
      type: "sale_start",
      precision: "window",
      startsAt: "2026-09-29T10:00:00+09:00",
      endsAt: "2026-09-29T17:30:00+09:00",
    });
    expect(
      parseShochikuSaleMilestone(
        "9月16日（水）10時～9月17日（木）17時まで 電話・Web",
        "2026-10-02",
      ),
    ).toEqual({
      type: "sale_start",
      precision: "window",
      startsAt: "2026-09-16T10:00:00+09:00",
      endsAt: "2026-09-17T17:00:00+09:00",
    });
    expect(
      parseShochikuSaleMilestone(
        "ほうおう10月号到着後～9月13日（日）17時まで Web抽選申込",
        "2026-10-02",
      ),
    ).toBeNull();
  });

  it("does not mix sales rows across adjacent performances", () => {
    const nested = `<h4 class="page-block__title title3">歌舞伎座</h4>
      <div class="performance__body">
        <h4 class="performance-title">九月公演</h4>
        <p class="agenda_size">2026年9月2日（水）～9月26日（土）</p>
        <table><tr><th>一般販売</th><td>8月14日～</td></tr></table>
        <h4 class="performance-title">十月公演</h4>
        <p class="agenda_size">2026年10月26日（月）</p>
        <table><tr><th>一般発売</th><td>9月30日～</td></tr></table>
      </div>`;
    expect(parseShochikuSchedule(nested)).toMatchObject([
      {
        title: "九月公演",
        startsOn: "2026-09-02",
        endsOn: "2026-09-26",
        rowText: "8月14日～",
      },
      {
        title: "十月公演",
        startsOn: "2026-10-26",
        endsOn: "2026-10-26",
        rowText: "9月30日～",
      },
    ]);
  });

  it("accepts observed adjacent-day notation and excludes month-only teasers", () => {
    const page = `<h4 class="page-block__title title3">歌舞伎座ホール</h4>
      <div class="performance__body">
        <h4 class="performance-title">二日間公演</h4>
        <p class="agenda_size">2026年9月5日（土）・6日（日）</p>
        <table><tr><th>一般販売</th><td>8月8日～</td></tr></table>
        <h4 class="performance-title">月だけの予告</h4>
        <p class="agenda_size">2026年9月～12月（詳細は後日）</p>
        <table><tr><th>一般販売</th><td>8月8日～</td></tr></table>
      </div>`;
    expect(parseShochikuSchedule(page)).toMatchObject([
      { title: "二日間公演", startsOn: "2026-09-05", endsOn: "2026-09-06" },
    ]);
  });

  it("does not stage a deadline as the opening of an undated magazine application", () => {
    const page = `<h4 class="page-block__title title3">新橋演舞場</h4>
      <div class="performance__body">
        <h4 class="performance-title">十月公演</h4>
        <p class="agenda_size">2026年10月2(金)～10月28日(水)</p>
        <table>
          <tr><th>松竹歌舞伎会会員</th><td>ほうおう10月号到着後～9月13日（日）17時まで Web抽選申込</td></tr>
          <tr><th>一般販売</th><td>9月20日（日）～</td></tr>
        </table>
      </div>`;
    expect(parseShochikuSchedule(page)).toMatchObject([
      {
        title: "十月公演",
        startsOn: "2026-10-02",
        endsOn: "2026-10-28",
        displayName: "一般販売",
      },
    ]);
  });

  it("excludes an explicitly undecided end without losing adjacent sales", () => {
    const teaser = `<h4 class="performance-title">未確定期間の予告</h4>
      <p class="agenda_size">2027年2月1日（月）～6月（未定）</p>
      <table><tr><th>一般発売</th><td>10月17日（土）～</td></tr></table>`;
    const next = `<h4 class="performance-title">次の公演</h4>
      <p class="agenda_size">2027年3月1日（月）～3月25日（木）</p>
      <table><tr><th>一般発売</th><td>2月10日（水）～</td></tr></table>`;
    const expected = parseShochikuSchedule(`${html}${next}`);
    expect(parseShochikuSchedule(`${html}${teaser}${next}`)).toEqual(expected);
    expect(
      parseShochikuSchedule(`${html}${teaser}${next}`.normalize("NFKC")),
    ).toEqual(parseShochikuSchedule(`${html}${next}`.normalize("NFKC")));
    expect(
      parseShochikuSchedule(
        `${html}${teaser}`.replace("6月（未定）", "6月30日（水）"),
      ),
    ).toContainEqual(
      expect.objectContaining({
        title: "未確定期間の予告",
        startsOn: "2027-02-01",
        endsOn: "2027-06-30",
      }),
    );
  });

  it("imports the observed single-day stage-greeting screening without reusing screening time as sale time", () => {
    const screening = `
      <h4 class="page-block__title title3 s-mt1" id="box74">東劇<br><span>東京都中央区築地4-1-1 東劇ビル3階</span></h4>
      <div class="performance__body color_pink">
        <div class="performance__body">
          <h4 class="performance-title title_margin">
            <span style="font-size: 12px;"></span>
            『三谷かぶき 歌舞伎絶対続魂 幕を閉めるな』<br>舞台挨拶付き上映会
          </h4>
          <p class="mt1 md agenda_size"><strong>2027年1月8日（金）18:00の回　上映前舞台挨拶（予定）</strong></p>
          <table class="page-block__table page-block__table_sp">
            <tr>
              <th class="width-auto">松竹歌舞伎会会員<br>一般</th>
              <td>12月7日（月）<span style="color: red;">12:00～</span></td>
            </tr>
          </table>
        </div>
      </div>`;
    const facts = parseShochikuSchedule(`${html}${screening}`);
    expect(facts).toEqual([
      ...parseShochikuSchedule(html),
      {
        title: "『三谷かぶき 歌舞伎絶対続魂 幕を閉めるな』舞台挨拶付き上映会",
        venue: "東劇",
        startsOn: "2027-01-08",
        endsOn: "2027-01-08",
        displayName: "松竹歌舞伎会会員一般",
        rowText: "12月7日（月）12:00～",
        milestone: {
          type: "sale_start",
          precision: "datetime",
          at: "2026-12-07T12:00:00+09:00",
        },
      },
    ]);

    const dateOnlyScreening = screening.replace(
      '<span style="color: red;">12:00～</span>',
      "～",
    );
    expect(parseShochikuSchedule(dateOnlyScreening)).toEqual([
      {
        title: "『三谷かぶき 歌舞伎絶対続魂 幕を閉めるな』舞台挨拶付き上映会",
        venue: "東劇",
        startsOn: "2027-01-08",
        endsOn: "2027-01-08",
        displayName: "松竹歌舞伎会会員一般",
        rowText: "12月7日（月）～",
        milestone: {
          type: "sale_start",
          precision: "date",
          date: "2026-12-07",
        },
      },
    ]);
  });

  it("emits a ticket_opportunity draft for the observed stage-greeting screening alongside normal performances", async () => {
    const east = `${html}
      <h4 class="page-block__title title3 s-mt1" id="box74">東劇<br><span>東京都中央区築地4-1-1 東劇ビル3階</span></h4>
      <div class="performance__body color_pink">
        <div class="performance__body">
          <h4 class="performance-title title_margin">
            『三谷かぶき 歌舞伎絶対続魂 幕を閉めるな』<br>舞台挨拶付き上映会
          </h4>
          <p class="mt1 md agenda_size"><strong>2027年1月8日（金）18:00の回　上映前舞台挨拶（予定）</strong></p>
          <table class="page-block__table page-block__table_sp">
            <tr>
              <th class="width-auto">松竹歌舞伎会会員<br>一般</th>
              <td>12月7日（月）<span style="color: red;">12:00～</span></td>
            </tr>
          </table>
        </div>
      </div>`;
    const west = `<h4 class="page-block__title title3">南座</h4>
      <div class="performance__body">
        <h4 class="performance-title">南座公演</h4>
        <p class="agenda_size">2027年1月9日（土）～1月24日（日）</p>
        <table><tr><th>一般販売</th><td>12月10日（木）～</td></tr></table>
      </div>`;
    const kabukiIndex = `<li class="item"><a href="/theaters/other/play/1014"><h3 class="ttl">平成中村座 姫路城公演</h3></a><p class="term">2027年5月～6月</p></li>`;
    const pages = new Map([
      [
        "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_east.html",
        east,
      ],
      [
        "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_west.html",
        west,
      ],
      ["https://www.kabuki-bito.jp/schedule/", kabukiIndex],
    ]);
    const adapter = createShochikuTicketAdapter(async (_source, url) => {
      const body = pages.get(url);
      if (body === undefined) throw new Error(`unexpected URL ${url}`);
      return officialDocument(url, body);
    });
    const drafts = (await adapter.acquire(ticketSource)).filter(
      (draft): draft is TicketOpportunityAcquisitionDraft =>
        draft.candidateKind === "ticket_opportunity",
    );
    const screeningDraft = drafts.find(
      (draft) => draft.eventReference?.venue === "東劇",
    );
    expect(screeningDraft).toMatchObject({
      candidateKind: "ticket_opportunity",
      canonicalUrl:
        "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_east.html",
      eventReference: {
        title: "『三谷かぶき 歌舞伎絶対続魂 幕を閉めるな』舞台挨拶付き上映会",
        venue: "東劇",
        startsOn: "2027-01-08",
        endsOn: "2027-01-08",
      },
      proposal: {
        displayName: "松竹歌舞伎会会員一般",
        targetScope: "event_wide",
        milestones: [
          {
            type: "sale_start",
            precision: "datetime",
            at: "2026-12-07T12:00:00+09:00",
          },
        ],
      },
    });
    const regularDraft = drafts.find(
      (draft) => draft.eventReference?.title === "秀山祭九月大歌舞伎",
    );
    expect(regularDraft).toMatchObject({
      candidateKind: "ticket_opportunity",
      eventReference: {
        title: "秀山祭九月大歌舞伎",
        venue: "歌舞伎座",
        startsOn: "2026-09-02",
        endsOn: "2026-09-26",
      },
    });
  });

  it.each([
    "2027年2月30日（月）～6月（未定）",
    "2027年2月1日（月）～13月（未定）",
    "2027年2月1日（月）～0月（未定）",
    "2027年2月1日（月）～1月（未定）",
    "2027年2月1日（月）～6月",
    "2027年2月1日（月）～6月（調整中）",
    "2027年2月1日（月）～6月（未定） ※日程変更あり",
    "2027年1月8日（金）18:00の回",
    "2027年1月8日（金）18:00の回　上映後舞台挨拶（予定）",
    "2027年1月8日（金）18:00の回　上映前舞台挨拶",
    "2027年1月8日（金）18:00の回　上映前舞台挨拶（予定） ※時間変更あり",
    "2027年1月8日（金）～1月9日（土）18:00の回　上映前舞台挨拶（予定）",
    "2027年1月8日（金）25:00の回　上映前舞台挨拶（予定）",
    "2027年1月8日（金）18:60の回　上映前舞台挨拶（予定）",
    "2027年2月30日（金）18:00の回　上映前舞台挨拶（予定）",
  ])(
    "still fails closed for an unsupported or invalid period: %s",
    (period) => {
      expect(() =>
        parseShochikuSchedule(`${html}
        <h4 class="performance-title">別公演</h4>
        <p class="agenda_size">${period}</p>
        <table><tr><th>一般発売</th><td>10月17日～</td></tr></table>`),
      ).toThrow();
    },
  );

  it("uses the previous year for a sale date preceding a January production", () => {
    expect(parseShochikuSaleMilestone("11月30日～", "2027-01-02")).toEqual({
      type: "sale_start",
      precision: "date",
      date: "2026-11-30",
    });
  });

  it("keeps a sale during the performance range in the same year", () => {
    expect(
      parseShochikuSaleMilestone("9月10日～", "2026-09-02", "2026-09-26"),
    ).toEqual({
      type: "sale_start",
      precision: "date",
      date: "2026-09-10",
    });
  });

  it("uses the ending year for an omitted-year sale during a New Year run", () => {
    expect(
      parseShochikuSaleMilestone("1月10日～", "2026-12-20", "2027-01-20"),
    ).toEqual({
      type: "sale_start",
      precision: "date",
      date: "2027-01-10",
    });
  });

  it("fails closed when a recognized performance period is unparseable", () => {
    expect(() =>
      parseShochikuSchedule(`
        <h4 class="page-block__title title3">歌舞伎座</h4>
        <div class="performance__body">
          <h4 class="performance-title">公演</h4>
          <p class="agenda_size">日程調整中</p>
          <table><tr><th>一般販売</th><td>8月14日～</td></tr></table>
        </div>`),
    ).toThrow();
  });

  it("fails closed when any recognized performance has no usable container", () => {
    expect(() =>
      parseShochikuSchedule(`
        ${html}
        <h4 class="performance-title">containerを失った公演</h4>`),
    ).toThrow();
  });

  it("fails closed when a required schedule page has no recognized performances", () => {
    expect(() =>
      parseShochikuSchedule("<main>メンテナンス中です</main>"),
    ).toThrow();
  });
});
