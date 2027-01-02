import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FanqieAppClient,
  FanqieWebClient,
  createFanqieService,
  decodeFanqiePUA,
  parseFanqieBookDetailHtml,
  parseFanqieBookListEnvelope,
  parseFanqieChapterCommentSummary,
  parseFanqieCommentsData,
  parseFanqieRankBoards,
  parseFanqieSearchEnvelope,
  parseReadCount,
  normalizeFanqieScore,
  mapFanqieAppBookInfo,
} from "../src/fanqie.js";
import {
  fanqieAssembleMedusa,
  fanqieHelios,
  fanqieKeyHash,
  fanqieSm3,
  fanqieXGorgon,
  fanqieXmxor,
  signFanqieGET,
  signFanqiePOST,
  type FanqieEntropy,
} from "../src/fanqieSign.js";

const hx = (s: string): Uint8Array => Buffer.from(s, "hex");
const FIXED_ENTROPY: FanqieEntropy = {
  envLaunch: 101,
  envPid: 10042,
  nowSecs: 1700000000,
  messageRandom: 0x11223344,
  random: 0x1234abcd,
  packedRandom: 0x44556677,
  gorgonRandom: 0xbeef,
  heliosRandom: 0x0badf00d,
};

// Reference vectors from MyDouyin internal/sign/fq/sign_test.go (openfanqie).
describe("fanqie signing (reference vectors)", () => {
  it("SM3 matches the official vector", () => {
    const out = fanqieSm3(Buffer.from("abc", "utf8"));
    expect(Buffer.from(out).toString("hex")).toBe(
      "66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0",
    );
  });

  it("X-Gorgon matches the reference vector", () => {
    const out = fanqieXGorgon(
      "iid=7100000000000012&device_id=7100000000000011&ac=wifi&channel=update_64&aid=8662&app_name=novelread&version_code=71332&version_name=7.1.3.32&device_platform=android&os=android&ssmix=a&device_type=25053RT47C&device_brand=Redmi&language=zh&os_api=36&os_version=16&manifest_version_code=71332&resolution=1280*2772&dpi=520&update_version_code=71332&host_abi=arm64-v8a&dragon_device_type=phone&pv_player=71332&compliance_status=0&need_personal_recommend=1&player_so_load=1&is_android_pad_screen=0&ts=1700000000&_rticket=1700000000123",
      Buffer.from('{"a":1}', "utf8"),
      true,
      1700000000,
      0x1234,
    );
    expect(out).toBe("84043412400154ed198c3230d5ff1364e71df6105a46126993c0");
  });

  it("X-Helios matches the reference vector", () => {
    expect(fanqieHelios(1700000000, 2028160147)).toBe("k0TjeHB0e6z7jKrzVEdc7AgJOvAJLAmCsz9hNH7m/p6kqBmX");
  });

  it("KeyHash matches the reference vector", () => {
    const key = hx("8ebdfa3806ecc5cee79423e6029ed82540bc2218bb7eaef71cb691f7aa8aa2f5");
    const { hash, seed } = fanqieKeyHash(key, 2378451149);
    expect(Buffer.from(hash).toString("hex")).toBe("1b35023431b99a949ab7b70fc50a30216076492a6229d102a7a33fa3a1104170");
    expect(Buffer.from(seed).toString("hex")).toBe("b0dff9ff");
  });

  it("Xmxor matches the reference vector", () => {
    const key = hx("8ebdfa3806ecc5cee79423e6029ed82540bc2218bb7eaef71cb691f7aa8aa2f5");
    const { hash } = fanqieKeyHash(key, 2378451149);
    const out = fanqieXmxor(Buffer.from("0123456789abcdefghij", "utf8"), hash);
    expect(Buffer.from(out).toString("hex")).toBe("5c69c37694106e8cbdb2e074619a1dda6c5a5a65");
  });

  it("X-Medusa matches the reference vector (full assembly)", () => {
    const out = fanqieAssembleMedusa(
      "https://api5-normal-sinfonlineb.fqnovel.com/x/v1?aid=8662&device_id=7100000000000011&ts=1700000000",
      Buffer.from('{"a":1}', "utf8"),
      true,
      1700000000,
      "7100000000000011",
      "7.1.3.32",
      {
        envLaunch: 103,
        envPid: 11691,
        nowSecs: 1700000000,
        messageRandom: 1273073252,
        random: 2378451149,
        packedRandom: 2253366658,
        gorgonRandom: 0x1234,
        heliosRandom: 1,
      },
    );
    expect(out).toBe(
      "A/FTZfcZDJ/XJo9e1tubFVc+Mn3NSAAB4RWCpV+GAdaPOPbQwn0PhjBQM141diJtmyl2T/a/e9l/Ua76GAD7lVE8iO8JVM+r9GQqz4WMG82NmcW/ekCvP4DJjlf1JJA/hmAEqCjVlwTOnncyVKltrET+VgsiLXNjIiiYYC68mY2TlAoueYJlX0nN8o7fk6HZ+6oGDv9RWXiMsG691qofqdqd2w5QM3xh62u/JorQba4j6RuSXO5hZGFld7jtZwsyeEBzSRqwfepE1kpos/70xf+pOSW7JwWi1y4iGxXYB+2D98AbwiSBUMnhsk7dpEFETYaA3UzmhImgsRbIsTz7MrqlXXXjH8N/ejexnTi4Wde8IrOVNYTFKBjMlzKNgHOXFS7fjkwbq8KIWMInETK+CuiYyPPnv/KwZ1S3ImbmH7/WTQ+mIMnv6LxKIlcm080eWvXYhS00Tqcb/ywQaQzDm1eBAxc1SgDLnzwzLAPLrmDI4rDLqaAWcL6yhsqXydzBShsdZOwreQE9pHzhm3Kaw1ZdV/FLHMqIKnuGoGOOAv19acvxPext43+ckznl5fV5pIj1txHIxcgg8/fQMx0xYM9ubLBnL3lZr+x7226u1kUngjM/IFDSCsVcs3QRzyjAGo+2SWLa8Sicyiq1QsQB5Xw0KWMNlA7lA8dRmxrs2ANytt9GeELT6TZqAWwwoCRbae6aXm+j2qgybmCrmffHBE3gZWgQ8pTjpWWRedesWrwwfioLmyWqRmZRl9TgaWiJpFQZwLFz9WnDhbk8/rFeQjtPH+/my02pcdEXl2Onwwg7/iS5nhWwmKn/k378VIdufE0rFeIAKs9npH8SwAuxaT0GEiWv0AZuXppB6clslZlunKcJHHZK2g/UtbSWEodVLcYPhnFt7cZe46GeFxdSUxNb26BpkjTtwLQGqVFFlFqGb5ijjxz6BVEBpXbZVpLW0+OKFDlfKj166UTiQdk4GfWp28mwvGYFiVqlBDGw//nfsP/4n8SN",
    );
  });

  it("SignPOST/SignGET header shapes match the reference", () => {
    const body = Buffer.from('{"series_id":"1"}', "utf8");
    const ent = { ...FIXED_ENTROPY, nowSecs: 1700000000, gorgonRandom: 0x1234, heliosRandom: 1 } as FanqieEntropy;
    const post = signFanqiePOST("/novel/player/video_detail/v1/", [["aid", "8662"]], 1700000000123, "1", "7.3.9.32", new Uint8Array(body), ent);
    const get = signFanqieGET([["aid", "8662"]], 1700000000123, "1", "7.3.9.32", ent);
    expect(post.headers["x-ss-stub"]).toBe(createHash("md5").update(body).digest("hex").toUpperCase());
    expect(post.headers["x-gorgon"]).not.toBe(get.headers["x-gorgon"]);
    expect(get.headers["x-ss-stub"]).toBeUndefined();
    expect(get.headers["x-tt-dt"]).toBe("");
    expect(get.query).toContain("_rticket=");
  });
});

describe("fanqie PUA decode", () => {
  it("decodes the default font table (E3E8->D etc) and flags absent slots", () => {
    const r = decodeFanqiePUA(String.fromCodePoint(0xe3e8, 0xe3e9, 0xe55b));
    expect(r.unmapped).toBe(false);
    expect(r.text).toBe("D在任");
    const bad = decodeFanqiePUA(String.fromCodePoint(0xe3f6));
    expect(bad.unmapped).toBe(true);
  });
  it("treats non-default fonts as unmapped but preserves text", () => {
    const r = decodeFanqiePUA(String.fromCodePoint(0xe3e8), "aaaaaaaaaaaaaaaa");
    expect(r.unmapped).toBe(true);
    expect(r.text).toBe(String.fromCodePoint(0xe3e8));
  });
  it("passes plain text through untouched", () => {
    expect(decodeFanqiePUA("普通标题 abc").text).toBe("普通标题 abc");
  });
});

const RANK_HTML = `<!doctype html><html><head>
<style>@font-face{font-family:SysFont;src:url(https://lf6-awef.fanqienovel.com/obj/awesome-font2/dc027189e0ba4cd.woff2) format("woff2")}</style>
</head><body><script>window.__INITIAL_STATE__={
"rank":{
"book_list":[{
"book_id":"7287737221804491800",
"book_name":"\u{e3e8}第一本书",
"author":"作者甲",
"abstract":"这是简介。",
"category":"玄幻",
"creation_status":0,
"thumb_url":"https://example.com/cover.jpg",
"rank_score":"9.5",
"word_number":123456,
"read_count":"12.3万",
"add_bookshelf_count":9999,
"chapter_count":500,
"genre":0,
"page_url":"/page/7287737221804491800"
}],
"readRankList":[],
"newRankList":[],
"rankCategoryTypeList":[{"id":"1001","name":"玄幻","type":2}]
}}
</script></body></html>`;

const DETAIL_HTML = `<!doctype html><html><body><script>
window.__INITIAL_STATE__={"page":{
"bookId":"7228940788351110182",
"bookName":"不死帝师",
"author":"无恒",
"abstract":"简介文本",
"thumbUri":"https://example.com/c.jpg",
"category":"历史",
"categoryV2":[{"name":"历史"},{"name":"架空历史"}],
"creationStatus":0,
"status":0,
"wordNumber":17153943,
"readCount":"500万",
"score":"9.8分",
"chapterTotal":2,
"lastChapterItemId":"7228940788351110999",
"lastChapterTitle":"第2688章 大结局",
"lastPublishTime":"1700000000",
"volumeNameList":["默认卷"],
"chapterListWithVolume":[[{"itemId":"7228940788351110001","title":"第1章 开端","wordNumber":2000,"needPay":false,"firstPassTime":1650000000},{"itemId":"7228940788351110002","title":"第2章 ","wordNumber":2100}]]
}};
</script></body></html>`;

describe("fanqie web parsing", () => {
  it("parses rank boards from SSR initial state", () => {
    const { boards, categories } = parseFanqieRankBoards(RANK_HTML);
    expect(boards).toHaveLength(1);
    const b = boards[0]!;
    expect(b.id).toBe("book_list");
    expect(b.items[0]!.bookId).toBe("7287737221804491800");
    expect(b.items[0]!.title).toContain("第一本书");
    expect(b.items[0]!.title).toBe("D第一本书");
    expect(b.items[0]!.readCount).toBe(123000);
    expect(b.items[0]!.wordCount).toBe(123456);
    expect(categories).toEqual([{ id: "1001", name: "玄幻", type: 2 }]);
  });

  it("parses book detail + chapters", () => {
    const d = parseFanqieBookDetailHtml(DETAIL_HTML, "7228940788351110182");
    expect(d.bookId).toBe("7228940788351110182");
    expect(d.title).toBe("不死帝师");
    expect(d.categoryV2).toBe("历史/架空历史");
    expect(d.score).toBe("9.8");
    expect(d.chapters).toHaveLength(2);
    expect(d.chapters[0]!.itemId).toBe("7228940788351110001");
    expect(d.chapters[0]!.volumeName).toBe("默认卷");
    expect(d.chapters[1]!.order).toBe(2);
  });

  it("parses book-list envelopes and paginates", () => {
    const env = JSON.stringify({
      code: 0,
      data: {
        book_list: [{ book_id: "123", book_name: "T", author: "A", word_number: 100, read_count: "9万" }],
        has_more: true,
        offset: 20,
        total_count: 40,
      },
    });
    const b = parseFanqieBookListEnvelope(env, "recommend", "推荐榜");
    expect(b.items).toHaveLength(1);
    expect(b.hasMore).toBe(true);
    expect(b.nextOffset).toBe(20);
  });

  it("search only keeps novel genres (0/6)", () => {
    const env = JSON.stringify({
      code: 0,
      data: {
        ret_data: [
          { book_id: "1", book_name: "小说", genre: 0 },
          { book_id: "2", book_name: "短剧", genre: 3 },
          { book_id: "3", book_name: "出版", genre: 6 },
        ],
        has_more: false,
        offset: 3,
      },
    });
    const r = parseFanqieSearchEnvelope(env);
    expect(r.items.map((x) => x.bookId)).toEqual(["1", "3"]);
  });

  it("read count parsing handles 万/亿/plain", () => {
    expect(parseReadCount("12.3万")).toBe(123000);
    expect(parseReadCount("1.5亿")).toBe(150000000);
    expect(parseReadCount("8888")).toBe(8888);
    expect(parseReadCount("")).toBeNull();
  });
});

describe("fanqie comment parsing", () => {
  const pageData = {
    data_list: [
      {
        comment: {
          comment_id: "111",
          common: {
            status: 1,
            create_timestamp: 1700000000,
            content: { text: "这段太绝了，熬夜看完" },
            user_info: {
              base_info: { user_name: "读者甲", user_id: "u1" },
              user_tag: { is_author: false, is_vip: true },
            },
          },
          stat: { digg_count: 4231, reply_count: 88 },
          expand: { para_src_content: "他握紧了拳头，001号门缓缓开启。" },
        },
      },
      {
        comment: {
          comment_id: "111",
          common: {
            status: 1,
            content: { text: "重复条目应被去重" },
            user_info: { base_info: { user_name: "重复" } },
          },
          stat: { digg_count: 1 },
        },
      },
      {
        comment: {
          comment_id: "222",
          common: {
            status: 2,
            content: { text: "已被屏蔽" },
            user_info: { base_info: { user_name: "x" } },
          },
        },
      },
    ],
    common_list_info: { total: 5208, has_more: true, cursor: "eyJvZmZzZXQiOjIwfQ" },
    extra: { para_content: "页级段落", book_info: { score: "9.3" } },
  };

  it("parses paragraph comments with dedupe, status filter, likes and quote fallback", () => {
    const page = parseFanqieCommentsData(pageData, {
      bookId: "7287737221804491800",
      itemId: "7630609241669246489",
      kind: "paragraph",
      paraIndex: 0,
    });
    expect(page.total).toBe(5208);
    expect(page.hasMore).toBe(true);
    expect(page.cursor).toBeTruthy();
    expect(page.items).toHaveLength(1);
    const c = page.items[0]!;
    expect(c.text).toContain("熬夜看完");
    expect(c.likes).toBe(4231);
    expect(c.replyCount).toBe(88);
    expect(c.paraQuote).toContain("001号门");
    expect(c.isVip).toBe(true);
    expect(c.createdAt).toBe("2023-11-14T22:13:20.000Z");
  });

  it("chapter comment summary keeps title count and drops zeros", () => {
    const s = parseFanqieChapterCommentSummary(
      { data: { "0": { count: 12 }, "1": { count: 0 }, "3": { count: 5, is_author_comment: true }, "10000": { count: 340 } } } as unknown,
      "B",
      "I",
    );
    expect(s.counts).toEqual({ "0": 12, "3": 5, "10000": 340 });
    expect(s.authorParas).toEqual([3]);
    expect(s.titleCount).toBe(340);
    expect(s.totalCount).toBe(357);
  });
});

describe("fanqie categoryV2 stringified-JSON + app book_info (Go fixture shapes)", () => {
  it("detail categoryV2 as JSON string with Name keys -> category + tags", () => {
    const page = {
      bookId: "7143038691944959011",
      bookName: "十日终焉",
      author: "杀虫队队员",
      category: "",
      categoryV2: JSON.stringify([
        { ObjectId: 539, Dim: 10, Name: "悬疑脑洞", Gender: 2 },
        { ObjectId: 540, Name: "无限流" },
      ]),
      creationStatus: "0",
      wordNumber: "3201288",
      lastChapterTitle: "终章",
      chapterListWithVolume: [[{ itemId: "111", title: "第1章", needPay: false }]],
    };
    const html = "<html><body><script>window.__INITIAL_STATE__=" + JSON.stringify({ page }) + ";</script></body></html>";
    const d = parseFanqieBookDetailHtml(html, "7143038691944959011");
    expect(d.category).toBe("悬疑脑洞");
    expect(d.categoryV2).toBe("悬疑脑洞/无限流");
    expect(d.tags).toEqual(["无限流"]);
    expect(d.wordCount).toBe(3201288);
  });

  it("app book_info maps to a full summary (score/words/read/shelf/tags)", () => {
    const sum = mapFanqieAppBookInfo({
      book_id: "7143038691944959011",
      book_name: "十日终焉",
      author: "杀虫队队员",
      category: "悬疑脑洞",
      pure_category_tags: "无限流,推理",
      tags: "规则怪谈",
      score: "9.9",
      word_number: 3201288,
      read_count: "1234567",
      add_bookshelf_count: "999",
      abstract: "简介文本",
      creation_status: "0",
      content_chapter_number: 1213,
    }, "7143038691944959011");
    expect(sum).not.toBeNull();
    expect(sum!.score).toBe("9.9");
    expect(sum!.wordCount).toBe(3201288);
    expect(sum!.readCount).toBe(1234567);
    expect(sum!.shelfCount).toBe("999");
    expect(sum!.chapterCount).toBe(1213);
    expect(sum!.tags).toContain("无限流");
    expect(sum!.tags).toContain("规则怪谈");
    expect(sum!.category).toBe("悬疑脑洞");
  });

  it("list row categoryV2 Name objects -> primary category + tags", () => {
    const env = JSON.stringify({
      code: 0,
      data: {
        book_list: [{
          book_id: "7617740782291651646",
          book_name: "骇夜",
          author: "阿一不是阿二",
          creation_status: 1,
          rank_score: "9.5",
          categoryV2: [{ Name: "悬疑脑洞" }, { Name: "无限流" }],
        }],
        has_more: false,
      },
    });
    const b = parseFanqieBookListEnvelope(env, "top_books", "热门榜");
    expect(b.items[0]!.category).toBe("悬疑脑洞");
    expect(b.items[0]!.tags).toEqual(["无限流"]);
    expect(b.items[0]!.score).toBe("9.5");
  });
});

describe("fanqie score normalization + heat (deep-dug field semantics)", () => {
  it("NormalizeBookScore port: ratings only, heat strings rejected", () => {
    expect(normalizeFanqieScore("9.9")).toBe("9.9");
    expect(normalizeFanqieScore("9.8分")).toBe("9.8");
    expect(normalizeFanqieScore("★9.4")).toBe("9.4");
    expect(normalizeFanqieScore("0")).toBe("");
    expect(normalizeFanqieScore("3.031亿热度")).toBe("");
    expect(normalizeFanqieScore("")).toBe("");
    expect(normalizeFanqieScore("10")).toBe("10.0");
    expect(normalizeFanqieScore("10.5")).toBe("");
    expect(normalizeFanqieScore("-1")).toBe("");
  });

  it("top_book_list-style thin rows: heat preserved, score empty, raw kept", () => {
    const env = JSON.stringify({
      code: 0,
      data: {
        book_list: [{
          book_id: "7143038691944959011",
          book_name: "十日终焉",
          author: "杀虫队队员",
          category: "悬疑脑洞",
          creation_status: 1,
          rank_score: "3.031亿热度",
        }],
        has_more: false,
      },
    });
    const b = parseFanqieBookListEnvelope(env, "top_books", "热门榜");
    const it0 = b.items[0]!;
    expect(it0.title).toBe("十日终焉");
    expect(it0.score).toBe("");
    expect(it0.heat).toBe("3.031亿热度");
    expect(it0.heatValue).toBe(303100000);
    expect(it0.wordCount).toBe(0);
    expect(it0.raw?.["rank_score"]).toBe("3.031亿热度");
  });

  it("SSR rank rows: numeric rank_score becomes the score, not heat", () => {
    const { boards } = parseFanqieRankBoards(RANK_HTML);
    expect(boards[0]!.items[0]!.score).toBe("9.5");
    expect(boards[0]!.items[0]!.heat).toBe("");
    expect(boards[0]!.items[0]!.raw?.["book_id"]).toBe("7287737221804491800");
  });

  it("book comment page carries scoreCount from score_cnt", () => {
    const page = parseFanqieCommentsData(
      {
        data_list: [],
        common_list_info: { total: 0, has_more: false },
        extra: { book_info: { score: "9.3" }, score_cnt: 12345 },
      },
      { bookId: "B", itemId: "B", kind: "book", paraIndex: -1 },
    );
    expect(page.score).toBe("9.3");
    expect(page.scoreCount).toBe(12345);
  });
});

describe("fanqie grouped categories + multi-detail + directory extras", () => {
  it("rankCategoryTypeList grouped object (male/female) parses with default types", () => {
    const html = '<html><body><script>window.__INITIAL_STATE__={"rank":{'
      + '"book_list":[],"readRankList":[],"newRankList":[],'
      + '"rankCategoryTypeList":{"female":[{"id":"1139","name":"古风"}],"male":[{"id":"1141","name":"西方奇幻"}]}}'
      + "};</script></body></html>";
    const { categories } = parseFanqieRankBoards(html);
    expect(categories).toEqual([
      { id: "1141", name: "西方奇幻", type: 1 },
      { id: "1139", name: "古风", type: 2 },
    ]);
  });

  it("multiDetail batches signed rows and preserves order/scores", async () => {
    const seen: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      seen.push(url);
      if (url.includes("device_register")) {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({ device_id_str: "8800112233", install_id_str: "9900445566" }),
          headers: { get: () => null, getSetCookie: () => [] as string[] },
        };
      }
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          code: 0,
          data: [
            { book_id: "222", book_name: "乙书", author: "作者乙", score: "9.8", word_number: 200000 },
            { book_id: "111", book_name: "甲书", author: "作者甲", score: "0", rank_score: "3.031亿热度" },
          ],
        }),
        headers: { get: () => null, getSetCookie: () => [] as string[] },
      };
    });
    tmpRoot = mkdtempSync(join(tmpdir(), "pote-fqmd-"));
    const client = new FanqieAppClient({ rootDir: tmpRoot, fetcher: fetcher as never, now: () => 1700000000000 });
    const books = await client.multiDetail(["111", "222", "bad-id", "111"]);
    expect(books.map((b) => b.bookId)).toEqual(["111", "222"]);
    expect(books[1]!.score).toBe("9.8");
    expect(books[0]!.score).toBe("");
    expect(books[0]!.heat).toBe("3.031亿热度");
    expect(seen.some((u) => u.includes("multi-detail") && u.includes("book_id=111%2C222"))).toBe(true);
  });

  it("directory captures content_md5/version/is_review and book_info summary", async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("device_register")) {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({ device_id_str: "8800112233", install_id_str: "9900445566" }),
          headers: { get: () => null, getSetCookie: () => [] as string[] },
        };
      }
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          code: 0,
          data: {
            item_data_list: [{
              item_id: "555", title: "第1章 开端", volume_name: "第一卷",
              chapter_word_number: 2100, chapter_type: 0,
              content_md5: "abc123", version: "7", is_review: true, first_pass_time: 1700000000,
            }],
            book_info: {
              book_id: "999", book_name: "测试书", author: "作者", category: "悬疑脑洞",
              pure_category_tags: "无限流", score: "9.7", word_number: 500000,
              read_count: "8888", creation_status: "0",
            },
          },
        }),
        headers: { get: () => null, getSetCookie: () => [] as string[] },
      };
    });
    tmpRoot = mkdtempSync(join(tmpdir(), "pote-fqdir-"));
    const client = new FanqieAppClient({ rootDir: tmpRoot, fetcher: fetcher as never, now: () => 1700000000000 });
    const dir = await client.directory("999");
    expect(dir.chapters[0]!.contentMd5).toBe("abc123");
    expect(dir.chapters[0]!.version).toBe("7");
    expect(dir.chapters[0]!.isReview).toBe(true);
    expect(dir.summary?.score).toBe("9.7");
    expect(dir.summary?.tags).toContain("无限流");
  });
});

let tmpRoot = "";
afterEach(() => {
  if (tmpRoot) {
    rmSync(tmpRoot, { recursive: true, force: true });
    tmpRoot = "";
  }
  vi.useRealTimers();
});

describe("fanqie clients against fake fetchers", () => {
  it("web client hits /rank and parses boards", async () => {
    const fetcher = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      text: async () => RANK_HTML,
      headers: { get: () => null },
    }));
    const client = new FanqieWebClient({ fetcher: fetcher as never });
    const { boards } = await client.rankBoards();
    expect(boards[0]!.items[0]!.bookId).toBe("7287737221804491800");
    expect(String(fetcher.mock.calls[0]![0])).toContain("/rank");
  });

  it("app client registers device then signs comment request and parses page", async () => {
    tmpRoot = mkdtempSync(join(tmpdir(), "pote-fq-"));
    const pageData = {
      code: 0,
      data: {
        data_list: [
          {
            comment: {
              comment_id: "9001",
              common: {
                status: 1,
                create_timestamp: 1700000000,
                content: { text: "章评老玩家：这节奏我熟" },
                user_info: { base_info: { user_name: "老番茄", user_id: "u9" }, user_tag: {} },
              },
              stat: { digg_count: 1200, reply_count: 40 },
              expand: {},
            },
          },
        ],
        common_list_info: { total: 3, has_more: false },
        extra: { book_info: { score: "9.3" } },
      },
    };
    const seenUrls: string[] = [];
    const seenBodies: string[] = [];
    const fetcher = vi.fn(async (url: string, init?: { method?: string; body?: Uint8Array | Buffer | string }) => {
      seenUrls.push(url);
      if (init?.body) seenBodies.push(Buffer.from(init.body as Uint8Array).toString("utf8"));
      if (url.includes("device_register")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ device_id_str: "8800112233", install_id_str: "9900445566" }),
          headers: {
            get: () => null,
            getSetCookie: () => ["ttreq=abc123; Path=/", "store-region=cn; Path=/"],
          },
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(pageData),
        headers: { get: () => null, getSetCookie: () => [] as string[] },
      };
    });
    const client = new FanqieAppClient({ rootDir: tmpRoot, fetcher: fetcher as never, now: () => 1700000000000 });
    const page = await client.bookComments("7287737221804491800");
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.text).toContain("老玩家");
    expect(page.score).toBe("9.3");
    expect(seenUrls.some((u) => u.includes("device_register"))).toBe(true);
    expect(seenUrls.some((u) => u.includes("api5-normal-sinfonlinea.fqnovel.com"))).toBe(true);
    expect(seenBodies.some((b) => b.includes('"comment_type":2'))).toBe(true);
    // persisted device profile should exist and be reused
    const profile = JSON.parse(readFileSync(join(tmpRoot, "fanqie-device.json"), "utf-8")) as Record<string, unknown>;
    expect(profile["device_id"]).toBe("8800112233");
  });

  it("service layer writes JSONL snapshots", async () => {
    tmpRoot = mkdtempSync(join(tmpdir(), "pote-fqsvc-"));
    const service = createFanqieService(tmpRoot);
    // Swap transport: web client uses global fetch by default; stub it.
    const orig = globalThis.fetch;
    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        text: async () => RANK_HTML,
        headers: { get: () => null, getSetCookie: () => [] as string[] },
      }) as never);
    try {
      const boards = await service.boards();
      expect(boards.length).toBeGreaterThan(0);
      const lines = readFileSync(join(tmpRoot, "fanqie", "ranks.jsonl"), "utf-8").trim().split("\n");
      expect(lines.length).toBeGreaterThan(0);
      const first = JSON.parse(lines[0]!) as { boardId: string; book: { bookId: string } };
      expect(first.book.bookId).toBe("7287737221804491800");
    } finally {
      globalThis.fetch = orig;
    }
  });
});
