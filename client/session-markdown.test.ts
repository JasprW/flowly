import { expect, test } from "vitest";
import { columnWidth, isInlineUiFence, parseSessionInline, parseSessionMarkdown } from "./session-markdown";

test("tables accept short delimiters, alignment and missing outer pipes", () => {
  const [table] = parseSessionMarkdown(
    "a | b | c\n:-|:-:|-:\n1 | 2 | 3\nx | y\\|z | `p|q`",
  );
  expect(table).toEqual({
    kind: "table",
    headers: ["a", "b", "c"],
    align: ["left", "center", "right"],
    rows: [
      ["1", "2", "3"],
      ["x", "y|z", "`p|q`"],
    ],
  });
});

test("a pipe line with a mismatched delimiter stays a paragraph", () => {
  expect(parseSessionMarkdown("a | b\n--- | --- | ---")[0].kind).toBe("paragraph");
});

test("ui/app fences are detected by first language word, like genui", () => {
  expect(isInlineUiFence("ui")).toBe(true);
  expect(isInlineUiFence("app")).toBe(true);
  expect(isInlineUiFence("UI")).toBe(true);
  expect(isInlineUiFence(" App ")).toBe(true);
  expect(isInlineUiFence("ui demo")).toBe(true);
  expect(isInlineUiFence("")).toBe(false);
  expect(isInlineUiFence("apples")).toBe(false);
  expect(isInlineUiFence("ui-js")).toBe(false);
});

test("a ui fence parses to the code block the notice keys off, closed or streaming", () => {
  expect(parseSessionMarkdown('Here:\n```ui\nCard("Demo", [])')).toEqual([
    { kind: "paragraph", text: "Here:" },
    { kind: "code", language: "ui", text: 'Card("Demo", [])' },
  ]);
  expect(parseSessionMarkdown("~~~APP\n<html>\n~~~")[0]).toEqual({
    kind: "code",
    language: "APP",
    text: "<html>",
  });
});

test("links accept <angle> destinations with spaces, nested parens and titles", () => {
  const link = (text: string) => parseSessionInline(text)[0];
  expect(link("[验收](</Users/a/Search System/docs/D+1.md>)")).toEqual({
    kind: "link",
    text: "验收",
    url: "/Users/a/Search System/docs/D+1.md",
  });
  expect(link("[w](https://x.org/a_(b))").url).toBe("https://x.org/a_(b)");
  expect(link('[t](https://x.org "title")').url).toBe("https://x.org");
});

test("bare and <angle> URLs become links without trailing punctuation", () => {
  expect(parseSessionInline("see https://a.io/x_y_z, then (https://b.io/p).")).toEqual([
    { kind: "text", text: "see " },
    { kind: "link", text: "https://a.io/x_y_z", url: "https://a.io/x_y_z" },
    { kind: "text", text: ", then (" },
    { kind: "link", text: "https://b.io/p", url: "https://b.io/p" },
    { kind: "text", text: ")." },
  ]);
  expect(parseSessionInline("<https://c.io>")[0].url).toBe("https://c.io");
});

const joined = (text: string) =>
  parseSessionInline(text)
    .map((part) => part.text)
    .join("");

test("links inside emphasis stay links and keep the emphasis", () => {
  const url = "https://git.garena.com/shopee/deep/agent-smith/-/merge_requests/329";
  expect(parseSessionInline(`MR **[\`agent-smith!329\`](${url})** 已开启`)).toEqual([
    { kind: "text", text: "MR " },
    { kind: "link", text: "agent-smith!329", url, code: true, bold: true },
    { kind: "text", text: " 已开启" },
  ]);
  expect(parseSessionInline("**see https://a.io/x_y now**")).toEqual([
    { kind: "bold", text: "see " },
    { kind: "link", text: "https://a.io/x_y", url: "https://a.io/x_y", bold: true },
    { kind: "bold", text: " now" },
  ]);
  expect(parseSessionInline("*[a](https://a.io)*")).toEqual([
    { kind: "link", text: "a", url: "https://a.io", italic: true },
  ]);
});

test("emphasis never opens or closes inside a link, URL or code span", () => {
  const url = "https://a.io";
  expect(parseSessionInline(`**[Fix *now*](${url})**`)).toEqual([
    { kind: "link", text: "Fix ", url, bold: true },
    { kind: "link", text: "now", url, bold: true, italic: true },
  ]);
  expect(parseSessionInline(`*[Fix **now**](${url})*`)).toEqual([
    { kind: "link", text: "Fix ", url, italic: true },
    { kind: "link", text: "now", url, bold: true, italic: true },
  ]);
  expect(parseSessionInline("__[a](https://a.io/x_y)__")).toEqual([
    { kind: "link", text: "a", url: "https://a.io/x_y", bold: true },
  ]);
  expect(parseSessionInline("**see `a*b` now**").map((part) => part.text)).toEqual(["see ", "a*b", " now"]);
  // A closing ** right after a URL, with no space, still closes.
  expect(parseSessionInline(`**${url}**的说明`)).toEqual([
    { kind: "link", text: url, url, bold: true },
    { kind: "text", text: "的说明" },
  ]);
});

test("a bare URL keeps its stars inside and outside emphasis", () => {
  const urls = (text: string) => parseSessionInline(text).flatMap((part) => (part.url ? [part.url] : []));
  expect(parseSessionInline("**see https://a.io/search?q=foo*bar now**")).toEqual([
    { kind: "bold", text: "see " },
    { kind: "link", text: "https://a.io/search?q=foo*bar", url: "https://a.io/search?q=foo*bar", bold: true },
    { kind: "bold", text: " now" },
  ]);
  for (const url of ["https://a.io/q=foo*bar", "https://a.io/q=a**b", "https://a.io/src/**/x_y", "https://a.io/*.js"])
    for (const [before, after] of [["", ""], ["见 ", "，的说明"], ["**see ", " now**"], ["*see ", " now*"], ["__see ", " now__"], ["**", "**的说明"], ["*", "*的说明"], ["2 * 3 ", " 后"]])
      expect([before + url + after, urls(before + url + after)]).toEqual([before + url + after, [url]]);
  // Stars that close emphasis opened before the URL are not part of it.
  for (const text of ["**https://a.io**", "**https://a.io**.", "**see https://a.io**，好", "*https://a.io* x", "***https://a.io***"])
    expect([text, urls(text)]).toEqual([text, ["https://a.io"]]);
});

test("stars before CJK text stay in a URL when a later star closes the emphasis", () => {
  const urls = (text: string) => parseSessionInline(text).flatMap((part) => (part.url ? [part.url] : []));
  const kept = "https://a.io/wiki/foo*中文";
  expect(parseSessionInline(`*see ${kept} now*`)).toEqual([
    { kind: "italic", text: "see " },
    { kind: "link", text: kept, url: kept, italic: true },
    { kind: "italic", text: " now" },
  ]);
  for (const text of [`*see ${kept} now*，好`, `**see ${kept} now**`, `见 ${kept}`, `**见 ${kept}**，好`, `*${kept} 见 \`a*b\`*`])
    expect([text, urls(text)]).toEqual([text, [kept]]);
  // Emphasis closed right after the URL, with CJK text following.
  for (const text of [
    "*see https://a.io*中文",
    "**see https://a.io**中文正文",
    "**https://a.io**的说明和**重点**内容",
    "*https://a.io*的说明，*重点*",
    "**https://a.io**，然后**重点**。",
    "**https://a.io**的写法是 `x**y`",
    "**https://a.io**中文\n下一行**",
  ])
    expect([text, urls(text)]).toEqual([text, ["https://a.io"]]);
  expect(urls("**https://a.io**和**https://b.io**都行")).toEqual(["https://a.io", "https://b.io"]);
});

test("stars later on the line do not move where an emphasized URL ends", () => {
  const urls = (text: string) => parseSessionInline(text).flatMap((part) => (part.url ? [part.url] : []));
  const first = "https://a.io/guide";
  expect(urls(`**${first}**的说明，另见 https://b.io/src/**/index`)).toEqual([first, "https://b.io/src/**/index"]);
  const later: [string, ...string[]][] = [
    ["https://b.io/中文?q=a**b&x=**index", "https://b.io/中文?q=a**b&x=**index"],
    ["https://b.io/q=**中文&x=**index", "https://b.io/q=**中文&x=**index"],
    ["https://b.io/中文**的内容", "https://b.io/中文**的内容"],
    ["https://b.io/中文**", "https://b.io/中文"],
    ["https://b.io/src/**/index", "https://b.io/src/**/index"],
    ["https://b.io/src/**", "https://b.io/src/"],
    ["https://b.io/q=a*b**c", "https://b.io/q=a*b**c"],
    ["https://b.io/foo**", "https://b.io/foo"],
    ["https://b.io/x?q=**", "https://b.io/x?q="],
    ["<https://b.io/x**>", "https://b.io/x**"],
    ["[x](https://b.io/**)", "https://b.io/**"],
    ["src/**/index.ts"],
    ["src/**"],
    ["a*b 和 a**b"],
    ["`x**y`"],
    ["**重点**内容"],
    ["**“重点”**内容"],
    ["**.env** 文件"],
    ["*斜体*内容"],
  ];
  for (const stars of ["*", "**"])
    for (const joint of ["的说明，另见 ", "和"])
      for (const [second, ...more] of later) {
        const text = `${stars}${first}${stars}${joint}${second}`;
        expect([text, urls(text)]).toEqual([text, [first, ...more]]);
      }
  // Globs before the URL neither open nor close its emphasis.
  for (const before of ["路径 src/**/x，**见 ", "目录 src/**，**见 ", "https://b.io/src/**/index，**见 ", "https://b.io/中文**，**见 ", "https://b.io/q=**，**见 ", "`a` 和 **见 "])
    expect(urls(`${before}${first}**的说明`).at(-1)).toBe(first);
});

test("control characters in the text are not read as masked stars", () => {
  expect(parseSessionInline("`a\u0001b\u0002c` https://a.io/a\u0001b").map((part) => part.text)).toEqual([
    "a\u0001b\u0002c",
    " ",
    "https://a.io/a\u0001b",
  ]);
});

test("a bare URL keeps the ) that closes its own (", () => {
  const urls = (text: string) => parseSessionInline(text).flatMap((part) => (part.url ? [part.url] : []));
  const wiki = "https://en.wikipedia.org/wiki/Foo_(bar)";
  for (const [before, after] of [["", ""], ["(see ", ")"], ["", ")"], ["见 ", "。"], ["**", "**"], ["**", "**的说明"], ["*see ", "* now"], ["**see ", " now**"], ["<", ">"], ["[x](", ")"]]) {
    const text = before + wiki + after;
    expect([text, urls(text)]).toEqual([text, [wiki]]);
  }
  const nested = "https://en.wikipedia.org/wiki/Foo_(bar_(baz))";
  for (const url of [nested, "https://a.io/x_(a_(b_(c)))", "https://a.io/((x))", "https://a.io/(a_(b))/c"])
    for (const [before, after] of [["", ""], ["(see ", ")"], ["((", "))."], ["（见 ", "）"], ["**(", ")**的说明"], ["*see ", "* now"]])
      expect([before + url + after, urls(before + url + after)]).toEqual([before + url + after, [url]]);
  expect(joined(`(see ${nested}).`)).toBe(`(see ${nested}).`);
  for (const url of ["https://zh.wikipedia.org/wiki/苹果_(公司)", "https://a.io/(a)/b", "https://a.io/f()", "https://a.io/a_(b)_c"])
    expect(urls(`(${url}).`)).toEqual([url]);
  expect(urls("(see https://a.io) and https://a.io/x).")).toEqual(["https://a.io", "https://a.io/x"]);
  expect(joined(`(see ${wiki}), ok`)).toBe(`(see ${wiki}), ok`);
});

test("link labels render their own marks and keep one level of brackets", () => {
  expect(parseSessionInline("[fix `x` **now**](https://a.io)")).toEqual([
    { kind: "link", text: "fix ", url: "https://a.io" },
    { kind: "link", text: "x", url: "https://a.io", code: true },
    { kind: "link", text: " ", url: "https://a.io" },
    { kind: "link", text: "now", url: "https://a.io", bold: true },
  ]);
  expect(parseSessionInline("[[Feature] title](https://a.io)")).toEqual([
    { kind: "link", text: "[Feature] title", url: "https://a.io" },
  ]);
  // The outer destination wins over a URL written in the label.
  expect(parseSessionInline("[see https://b.io](https://a.io)").map((part) => part.url)).toEqual([
    "https://a.io",
    "https://a.io",
  ]);
  expect(parseSessionInline("`[a](https://a.io)`")).toEqual([{ kind: "code", text: "[a](https://a.io)" }]);
});

test("bare URLs stop before CJK and fullwidth punctuation, not before CJK path letters", () => {
  const urls = (text: string) => parseSessionInline(text).flatMap((part) => (part.url ? [part.url] : []));
  expect(urls("见 https://a.io/329，然后（https://b.io/p）。“https://c.io”……")).toEqual([
    "https://a.io/329",
    "https://b.io/p",
    "https://c.io",
  ]);
  expect(joined("见 https://a.io/329，然后")).toBe("见 https://a.io/329，然后");
  expect(urls("https://a.io/wiki/中文页面")).toEqual(["https://a.io/wiki/中文页面"]);
  expect(urls("https://ja.wikipedia.org/wiki/時々。")).toEqual(["https://ja.wikipedia.org/wiki/時々"]);
  // Fullwidth symbols that are not sentence punctuation stay in the destination.
  for (const url of ["https://a.io/wiki/Ｃ＋＋", "https://a.io/q/Ｃ＃／％＆＝～・〜"])
    expect(urls(`见 ${url}。`)).toEqual([url]);
  for (const stop of "，。、；：！？（）「」『』【】《》“”…—")
    expect(urls(`https://a.io/x${stop}后文`)).toEqual(["https://a.io/x"]);
  // A path that holds one of them is kept whole by the explicit forms.
  expect(urls("<https://a.io/三体：黑暗森林> [b](https://a.io/三体：黑暗森林)")).toEqual([
    "https://a.io/三体：黑暗森林",
    "https://a.io/三体：黑暗森林",
  ]);
});

test("underscores inside words stay literal text", () => {
  for (const text of [
    "user_id_name",
    "a_b_c_d",
    "foo__bar__baz",
    "a__b__c",
    "描述_中的_下划线",
    "flowly的描述中下划线_都没有展示出来，复制的话也会缺少下划线_",
    "path/to/my_file_v2.ts",
  ]) {
    expect(parseSessionInline(text)).toEqual([{ kind: "text", text }]);
  }
});

test("standalone underscore emphasis still renders", () => {
  expect(parseSessionInline("an _italic_ word")).toEqual([
    { kind: "text", text: "an " },
    { kind: "italic", text: "italic" },
    { kind: "text", text: " word" },
  ]);
  expect(parseSessionInline("(__bold__)")[1]).toEqual({ kind: "bold", text: "bold" });
  expect(parseSessionInline("my_var and _em_")).toEqual([
    { kind: "text", text: "my_var and " },
    { kind: "italic", text: "em" },
  ]);
  expect(joined("snake_case **bold** x_y")).toBe("snake_case bold x_y");
});

test.each([
  ["说明：_强调_。", "说明：", "强调", "。", "italic"],
  ["说明：__强调__。", "说明：", "强调", "。", "bold"],
  ["说明: _强调_。", "说明: ", "强调", "。", "italic"],
  ["说明：_强调_ word", "说明：", "强调", " word", "italic"],
  ["「_强调_」", "「", "强调", "」", "italic"],
  ["【__强调__】", "【", "强调", "】", "bold"],
])(
  "underscore emphasis recognizes Unicode punctuation: %s",
  (input, before, text, after, kind) => {
    expect(parseSessionInline(input)).toEqual([
      { kind: "text", text: before },
      { kind, text },
      { kind: "text", text: after },
    ]);
  },
);

test("table column widths count English characters once and use the widest cell", () => {
  expect(columnWidth(["a", "abcdef", "abc"])).toBe(72);
  expect(columnWidth(["1234567890123"])).toBe(128);
});

test.each(["中文列宽", "かなカナ", "한글너비", "ＡＢＣＤ", "𠀀𠀁𠀂𠀃"])(
  "table column widths count wide characters twice: %s",
  (cell) => expect(columnWidth([cell])).toBe(88),
);

test("table column widths combine narrow and wide characters", () => {
  expect(columnWidth(["abc中文"])).toBe(80);
});

test("table column widths keep empty and short columns at 64", () => {
  expect(columnWidth([])).toBe(64);
  expect(columnWidth(["", "abc"])).toBe(64);
});

test("table column widths cap long identifiers and wide text at 260", () => {
  expect(columnWidth(["tx_port_fraud_fore_select_exinfo_cache"])).toBe(260);
  expect(columnWidth(["中".repeat(30)])).toBe(260);
});
