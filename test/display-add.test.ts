// Run with `npm test` (Node's built-in runner, TypeScript types stripped).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MAX_SCAN_BYTES,
  mediaType,
  parseNewBean,
  readBody,
  shopImageSigned,
  signShopImage,
} from "../app/lib/display-add.ts";

/** A request whose body arrives in chunks, without a Content-Length. */
function streamed(chunks: number[]): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of chunks) controller.enqueue(new Uint8Array(size).fill(1));
      controller.close();
    },
  });
  return new Request("https://beans.example/api/display/scan", { method: "POST", body, duplex: "half" } as RequestInit);
}

describe("readBody", () => {
  it("reads the whole body", async () => {
    const bytes = await readBody(new Request("https://beans.example/", { method: "POST", body: "abc" }), 10);
    assert.deepEqual([...(bytes ?? [])], [97, 98, 99]);
  });

  it("refuses a declared length over the limit before reading", async () => {
    const request = new Request("https://beans.example/", {
      method: "POST",
      body: "abc",
      headers: { "content-length": String(MAX_SCAN_BYTES + 1) },
    });
    assert.equal(await readBody(request, MAX_SCAN_BYTES), null);
  });

  it("stops a streamed body once it grows past the limit", async () => {
    assert.equal(await readBody(streamed([6, 6]), 10), null);
    assert.equal((await readBody(streamed([5, 5]), 10))?.byteLength, 10);
  });

  it("reads no body as empty", async () => {
    assert.equal((await readBody(new Request("https://beans.example/", { method: "POST" }), 10))?.byteLength, 0);
  });
});

describe("mediaType", () => {
  it("drops parameters and case", () => {
    assert.equal(mediaType("Multipart/Form-Data; boundary=x"), "multipart/form-data");
    assert.equal(mediaType("image/jpeg"), "image/jpeg");
    assert.equal(mediaType(null), "");
  });
});

describe("shop photo signature", () => {
  const url = "https://shop.example/guji.jpg";

  it("accepts the signature a scan gave", async () => {
    const signature = await signShopImage(url, "token");
    assert.match(signature, /^[0-9a-f]{64}$/);
    assert.equal(await shopImageSigned(url, signature, "token"), true);
  });

  it("refuses another address, another token or no signature", async () => {
    const signature = await signShopImage(url, "token");
    assert.equal(await shopImageSigned("https://evil.example/x.jpg", signature, "token"), false);
    assert.equal(await shopImageSigned(url, signature, "other token"), false);
    assert.equal(await shopImageSigned(url, "", "token"), false);
    assert.equal(await shopImageSigned(url, signature.slice(1), "token"), false);
  });
});

describe("parseNewBean", () => {
  function form(fields: Record<string, string | File>): FormData {
    const f = new FormData();
    for (const [key, value] of Object.entries(fields)) f.set(key, value);
    return f;
  }

  it("takes brand, name, the shop photo and the scanned photo", () => {
    const photo = new File([new Uint8Array(4)], "scan.jpg", { type: "image/jpeg" });
    const parsed = parseNewBean(
      form({ brand: " Röstwerk ", name: "Ethiopia Guji ", shopImageUrl: "https://shop.example/a.jpg", shopImageSignature: "ab", photo }),
    );
    assert.ok(parsed.ok);
    assert.equal(parsed.bean.brand, "Röstwerk");
    assert.equal(parsed.bean.name, "Ethiopia Guji");
    assert.equal(parsed.bean.shopImageUrl, "https://shop.example/a.jpg");
    assert.equal(parsed.bean.shopImageSignature, "ab");
    assert.equal(parsed.bean.photo?.size, 4);
  });

  it("needs brand and name", () => {
    assert.deepEqual(parseNewBean(form({ brand: "Röstwerk", name: "  " })), {
      ok: false,
      error: "Brand and name are required.",
    });
    assert.equal(parseNewBean(form({ name: "Guji" })).ok, false);
  });

  it("refuses fields longer than the table takes", () => {
    assert.equal(parseNewBean(form({ brand: "a".repeat(101), name: "Guji" })).ok, false);
    assert.equal(parseNewBean(form({ brand: "a".repeat(100), name: "Guji" })).ok, true);
  });

  it("treats an empty or text photo as none", () => {
    const empty = new File([], "scan.jpg", { type: "image/jpeg" });
    const a = parseNewBean(form({ brand: "A", name: "B", photo: empty }));
    const b = parseNewBean(form({ brand: "A", name: "B", photo: "not a file" }));
    assert.ok(a.ok && b.ok);
    assert.equal(a.bean.photo, null);
    assert.equal(b.bean.photo, null);
    assert.equal(a.bean.shopImageUrl, "");
  });
});
