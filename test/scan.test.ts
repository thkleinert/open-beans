// Run with `npm test` (Node's built-in runner, TypeScript types stripped).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { echoableBlocks, findProductImage, parseReport, publicHttpsUrl, servedBlocks } from "../app/lib/scan.ts";

describe("parseReport", () => {
  it("keeps the brand, name and shop page", () => {
    assert.deepEqual(
      parseReport({ brand: "Röstwerk", name: "Brazil Cerrado", product_url: "https://roestwerk.example/brazil" }),
      { brand: "Röstwerk", name: "Brazil Cerrado", productUrl: "https://roestwerk.example/brazil" },
    );
  });

  it("tidies spaces and control characters", () => {
    assert.equal(parseReport({ brand: "  Roastery\n A ", name: "x", product_url: "" })?.brand, "Roastery A");
  });

  it("cuts fields to the column length", () => {
    assert.equal(parseReport({ brand: "a".repeat(300), name: "", product_url: "" })?.brand.length, 100);
  });

  it("drops a page that isn't public https", () => {
    for (const url of ["http://shop.example/x", "https://127.0.0.1/x", "https://localhost/x", "javascript:alert(1)", "https://shop.example:8443/x", "https://user:pw@shop.example/"]) {
      assert.equal(parseReport({ brand: "", name: "", product_url: url })?.productUrl, "", url);
    }
  });

  it("rejects what isn't a report", () => {
    assert.equal(parseReport(null), null);
    assert.equal(parseReport("text"), null);
  });

  it("treats missing fields as empty", () => {
    assert.deepEqual(parseReport({}), { brand: "", name: "", productUrl: "" });
  });
});

describe("findProductImage", () => {
  const page = "https://shop.example/products/guji";

  it("takes og:image", () => {
    const html = `<head><meta property="og:image" content="https://cdn.shop.example/guji.jpg?v=1&amp;w=800"></head>`;
    assert.equal(findProductImage(html, page), "https://cdn.shop.example/guji.jpg?v=1&w=800");
  });

  it("prefers the secure address and handles attribute order and quotes", () => {
    const html = `<meta content='https://cdn.shop.example/a.jpg' property='og:image'>
      <meta property="og:image:secure_url" content="https://cdn.shop.example/b.jpg" />`;
    assert.equal(findProductImage(html, page), "https://cdn.shop.example/b.jpg");
  });

  it("resolves a protocol-relative or relative address against the page", () => {
    assert.equal(findProductImage(`<meta property="og:image" content="//cdn.shop.example/c.jpg">`, page), "https://cdn.shop.example/c.jpg");
    assert.equal(findProductImage(`<meta name="twitter:image" content="/img/d.png">`, page), "https://shop.example/img/d.png");
  });

  it("falls back to link rel=image_src", () => {
    assert.equal(findProductImage(`<link rel="image_src" href="https://shop.example/e.webp">`, page), "https://shop.example/e.webp");
  });

  it("asks for an http image over https and finds none in a page without one", () => {
    assert.equal(findProductImage(`<meta property="og:image" content="http://shop.example/f.jpg">`, page), "https://shop.example/f.jpg");
    assert.equal(findProductImage("<html><body>Coffee</body></html>", page), "");
  });
});

describe("fallback turns", () => {
  const turn = [
    { type: "thinking" },
    { type: "server_tool_use", id: "s1" },
    { type: "web_search_tool_result", tool_use_id: "s1" },
    { type: "server_tool_use", id: "s2" },
    { type: "text" },
    { type: "tool_use", id: "t1" },
    { type: "fallback" },
    { type: "thinking" },
    { type: "tool_use", id: "t2" },
  ];

  it("reads the answer only from the model that finished", () => {
    assert.deepEqual(servedBlocks(turn), [{ type: "thinking" }, { type: "tool_use", id: "t2" }]);
  });

  it("echoes text, paired search blocks and the boundary, drops the rest before it", () => {
    assert.deepEqual(echoableBlocks(turn).map((b) => b.type + (b.id ?? b.tool_use_id ?? "")), [
      "server_tool_uses1",
      "web_search_tool_results1",
      "text",
      "fallback",
      "thinking",
      "tool_uset2",
    ]);
  });

  it("leaves a turn without a fallback alone", () => {
    const plain = [{ type: "thinking" }, { type: "tool_use", id: "t" }];
    assert.deepEqual(servedBlocks(plain), plain);
    assert.deepEqual(echoableBlocks(plain), plain);
  });
});

describe("publicHttpsUrl", () => {
  it("normalises a good address", () => {
    assert.equal(publicHttpsUrl(" https://Shop.Example/a b "), "https://shop.example/a%20b");
  });

  it("treats a trailing dot like the name without it", () => {
    assert.equal(publicHttpsUrl("https://localhost./x"), "");
    assert.equal(publicHttpsUrl("https://db.internal./x"), "");
  });
});
