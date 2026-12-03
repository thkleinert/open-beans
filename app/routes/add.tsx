import { useEffect, useRef, useState } from "react";
import { Link, redirect, useActionData, useLoaderData, useSubmit } from "react-router";

import type { Route } from "./+types/add";
import { ThemeToggle } from "../components/ThemeToggle";
import { endOfShelf, getDb } from "../db";
import { beans } from "../db/schema";
import { prepareImage } from "../lib/image-client";
import { uploadImage } from "../lib/images.server";
import type { ScanResult } from "../lib/scan";
import { saveShopImage, scanEnabled } from "../lib/scan.server";

export function meta(): Route.MetaDescriptors {
  return [{ title: "Add bean – Open Beans" }];
}

export function loader() {
  return { scanEnabled: scanEnabled() };
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const brand = String(form.get("brand") ?? "").trim();
  const name = String(form.get("name") ?? "").trim();
  if (!brand || !name) return { error: "Brand and name are required." };

  // an uploaded photo, or the shop's photo a scan found, or the scanned photo when the
  // shop's can't be fetched
  const imageUrl =
    (await uploadImage(form.get("image"))) ??
    (await saveShopImage(form.get("shopImageUrl"))) ??
    (await uploadImage(form.get("scanPhoto")));
  const db = getDb();
  await db.insert(beans).values({ brand, name, imageUrl, position: endOfShelf });
  return redirect("/");
}

type ScanState =
  | { step: "idle" }
  | { step: "scanning" }
  | { step: "done" }
  | { step: "error"; message: string };

const SCAN_TIMEOUT_MS = 180_000; // a little longer than the Worker's own limit
// what /scan reads and the bean's photo can be; anything else isn't kept
const SCAN_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
// what a bean's photo can be, as images.server.ts takes it
const PHOTO_TYPES = new Set([...SCAN_PHOTO_TYPES, "image/avif"]);
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

/** The photo saved with the bean: the shop's, the scanned one, or a file picked below. */
type PhotoChoiceKind = "shop" | "mine" | "file";

const inputClass =
  "w-full px-4 py-3 min-h-[48px] border border-coffee/15 dark:border-stone-500 rounded-2xl bg-cream dark:bg-stone-700 text-coffee dark:text-stone-200 placeholder-coffee/40 dark:placeholder-stone-500 focus:outline-none focus:ring-2 focus:ring-amber/40 focus:border-amber/50";

/** A photo to pick for the bean, framed when chosen. */
function PhotoChoice(props: { src: string; label: string; chosen: boolean; onChoose: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onChoose}
      aria-pressed={props.chosen}
      className={`flex-1 rounded-2xl p-1.5 border-2 transition-all touch-manipulation ${
        props.chosen ? "border-amber" : "border-transparent opacity-70 hover:opacity-100"
      }`}
    >
      <img src={props.src} alt={props.label} referrerPolicy="no-referrer" className="w-full aspect-square object-cover rounded-xl" />
      <span className="block text-sm font-medium text-coffee/80 dark:text-stone-300 mt-1.5">{props.label}</span>
    </button>
  );
}

export default function AddBean() {
  const { scanEnabled } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const [submitting, setSubmitting] = useState(false);
  // an answer from the action means it didn't redirect: the bean wasn't added
  useEffect(() => {
    if (actionData) setSubmitting(false);
  }, [actionData]);
  const [brand, setBrand] = useState("");
  const [name, setName] = useState("");
  // the fields as last rendered, for the scan handler, which outlives a render
  const fields = useRef({ brand, name });
  fields.current = { brand, name };
  const [scan, setScan] = useState<ScanState>({ step: "idle" });
  // the scan of the photo shown, null until it worked
  const [result, setResult] = useState<ScanResult | null>(null);
  // what the last scan filled in, so the next one can tell it from the user's typing
  const filled = useRef({ brand: "", name: "" });
  const [scanPhoto, setScanPhoto] = useState<File | null>(null);
  const [scanPhotoUrl, setScanPhotoUrl] = useState("");
  const [photoChoice, setPhotoChoice] = useState<PhotoChoiceKind>("shop");
  // what the shop and scan tiles fall back to when a picked file is cleared again
  const [tileChoice, setTileChoice] = useState<"shop" | "mine">("shop");
  const scanInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState("");

  // the preview of the scanned photo lives as long as the photo
  useEffect(() => {
    if (!scanPhoto) {
      setScanPhotoUrl("");
      return;
    }
    const url = URL.createObjectURL(scanPhoto);
    setScanPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [scanPhoto]);

  const handleScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same photo can be scanned again
    if (!file) return;
    setScan({ step: "scanning" });
    // a new bag: what the last scan found goes, what the user typed stays
    setResult(null);
    if (filled.current.brand && fields.current.brand === filled.current.brand) setBrand("");
    if (filled.current.name && fields.current.name === filled.current.name) setName("");
    filled.current = { brand: "", name: "" };
    const photo = await prepareImage(file);
    if (!SCAN_PHOTO_TYPES.has(photo.type) || photo.size > MAX_PHOTO_BYTES) {
      // e.g. HEIC from a desktop browser, or a huge GIF: not kept, since it couldn't be
      // scanned and mostly not saved either
      setScanPhoto(null);
      setScan({ step: "error", message: "This photo can't be scanned, take it as a JPEG or PNG." });
      return;
    }
    setScanPhoto(photo);
    // the new photo is the one to keep unless a scan finds the shop's
    const choose = (choice: "shop" | "mine") => {
      setTileChoice(choice);
      setPhotoChoice((current) => (current === "file" ? current : choice));
    };
    choose("mine");
    const body = new FormData();
    body.set("photo", photo);
    try {
      const response = await fetch("/scan", {
        method: "POST",
        body,
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(SCAN_TIMEOUT_MS),
      });
      if (response.status === 401) {
        setScan({ step: "error", message: "Your login has expired. Reload the page and log in again." });
        return;
      }
      const data = (await response.json().catch(() => null)) as (ScanResult & { error?: string }) | null;
      if (!response.ok || !data || data.error) {
        setScan({ step: "error", message: data?.error ?? "The scan didn't work, try again." });
        return;
      }
      // only into fields still empty, so typing during the scan stays; remembered only
      // where it was filled in, so a rescan never clears the user's own text
      const fill = {
        brand: fields.current.brand ? "" : data.brand,
        name: fields.current.name ? "" : data.name,
      };
      if (fill.brand) setBrand(fill.brand);
      if (fill.name) setName(fill.name);
      filled.current = fill;
      choose(data.shopImageUrl ? "shop" : "mine");
      setResult(data);
      setScan({ step: "done" });
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      setScan({ step: "error", message: timedOut ? "The scan took too long, try again." : "No connection, try again." });
    }
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError("");
    setPhotoChoice(e.target.files?.length ? "file" : tileChoice);
  };

  const chooseTile = (choice: "shop" | "mine") => {
    // a tile wins over a file picked below, so that file goes
    if (imageInput.current) imageInput.current.value = "";
    setFileError("");
    setTileChoice(choice);
    setPhotoChoice(choice);
  };

  // Intercept the submit so the photo can be downscaled client-side first.
  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    const formEl = e.currentTarget;
    const formData = new FormData(formEl);
    const image = formData.get("image");
    if (image instanceof File && image.size > 0) {
      const prepared = await prepareImage(image);
      if (!PHOTO_TYPES.has(prepared.type) || prepared.size > MAX_PHOTO_BYTES) {
        // it would be dropped on the server without a word
        setFileError("This image can't be saved, use a JPEG, PNG, WebP, GIF or AVIF of up to 8 MB.");
        setSubmitting(false);
        return;
      }
      formData.set("image", prepared);
    } else if (scanPhoto) {
      if (result?.shopImageUrl && photoChoice === "shop") {
        formData.set("shopImageUrl", result.shopImageUrl);
        formData.set("scanPhoto", scanPhoto); // used if the shop's photo can't be fetched
      } else {
        formData.set("image", scanPhoto);
      }
    }
    submit(formData, { method: "post", encType: "multipart/form-data" });
  };

  return (
    <>
      <header className="flex justify-end items-center mb-8">
        <ThemeToggle />
      </header>
      <div className="max-w-lg mx-auto">
        <div className="bg-white/95 dark:bg-stone-800/95 rounded-3xl shadow-card dark:shadow-none dark:border dark:border-stone-600 p-6 md:p-8 border border-coffee/5 transition-shadow duration-300 hover:shadow-card-hover dark:hover:border-stone-500">
          <p className="text-amber/90 dark:text-amber-400/90 text-sm font-medium uppercase tracking-widest mb-1">
            New
          </p>
          <h1 className="font-display text-3xl md:text-4xl font-semibold text-coffee dark:text-stone-200 tracking-tight mb-8">
            Add bean
          </h1>
          <form method="post" encType="multipart/form-data" onSubmit={handleSubmit}>
            {scanEnabled && (
              <div className="mb-8">
                <input
                  ref={scanInput}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleScan}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => scanInput.current?.click()}
                  disabled={scan.step === "scanning"}
                  className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-amber-dim dark:bg-amber-500/20 text-amber dark:text-amber-200 font-display font-bold hover:opacity-95 active:scale-[0.98] transition-all touch-manipulation disabled:opacity-60"
                >
                  {scan.step === "scanning"
                    ? "Reading the bag…"
                    : scan.step === "idle"
                      ? "Scan the bag"
                      : "Scan again"}
                </button>
                <p className="text-sm text-coffee/60 dark:text-stone-400 mt-2" aria-live="polite">
                  {scan.step === "idle" && "Take a photo of the label: brand, name and the shop's photo get filled in."}
                  {scan.step === "scanning" && "Reading the label and looking for the roaster's page, this usually takes under a minute."}
                  {scan.step === "error" && <span className="text-red-600 dark:text-red-400">{scan.message}</span>}
                  {scan.step === "error" && scanPhoto && photoChoice !== "file" && " Your photo is kept for the bean."}
                  {scan.step === "done" && result &&
                    (result.brand || result.name
                      ? "Check what was read and fix anything that's off."
                      : "The label couldn't be read, fill in brand and name below.")}
                  {scan.step === "done" && result?.productUrl && (
                    <>
                      {" "}
                      Found on{" "}
                      <a href={result.productUrl} target="_blank" rel="noreferrer noopener" className="underline">
                        {new URL(result.productUrl).hostname}
                      </a>
                      .
                    </>
                  )}
                </p>
              </div>
            )}
            <div className="mb-5">
              <label
                htmlFor="brand"
                className="block text-sm font-medium text-coffee/80 dark:text-stone-400 mb-2"
              >
                Brand
              </label>
              <input
                id="brand"
                type="text"
                name="brand"
                required
                maxLength={100}
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="mb-5">
              <label
                htmlFor="name"
                className="block text-sm font-medium text-coffee/80 dark:text-stone-400 mb-2"
              >
                Name
              </label>
              <input
                id="name"
                type="text"
                name="name"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
            </div>
            {scanPhotoUrl && scan.step !== "scanning" && (
              <div className="mb-5">
                <p className="block text-sm font-medium text-coffee/80 dark:text-stone-400 mb-2">Photo</p>
                <div className="flex gap-3">
                  {result?.shopImageUrl && (
                    <PhotoChoice
                      src={result.shopImageUrl}
                      label="From the shop"
                      chosen={photoChoice === "shop"}
                      onChoose={() => chooseTile("shop")}
                    />
                  )}
                  <PhotoChoice
                    src={scanPhotoUrl}
                    label="Your photo"
                    chosen={photoChoice === "mine" || (photoChoice === "shop" && !result?.shopImageUrl)}
                    onChoose={() => chooseTile("mine")}
                  />
                </div>
              </div>
            )}
            <div className="mb-8">
              <label
                htmlFor="image"
                className="block text-sm font-medium text-coffee/80 dark:text-stone-400 mb-2"
              >
                {scanPhotoUrl ? "Or a different image" : "Image"}
              </label>
              <input
                id="image"
                type="file"
                name="image"
                accept="image/*"
                ref={imageInput}
                onChange={handleFile}
                className="w-full px-4 py-3 min-h-[48px] border border-coffee/15 dark:border-stone-500 rounded-2xl bg-cream dark:bg-stone-700 text-coffee dark:text-stone-200 file:mr-3 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:bg-amber-dim file:dark:bg-amber-500/20 file:text-amber file:dark:text-amber-200 file:font-semibold file:cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber/40 touch-manipulation"
              />
              {fileError && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400 mt-2">
                  {fileError}
                </p>
              )}
            </div>
            {actionData?.error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400 mb-4">
                {actionData.error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-3">
              <Link
                to="/"
                className="inline-flex items-center justify-center min-h-[44px] px-5 py-3 text-coffee/60 dark:text-stone-400 hover:text-coffee dark:hover:text-stone-200 font-medium rounded-2xl hover:bg-coffee/5 dark:hover:bg-stone-700 transition-all touch-manipulation"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] px-6 py-3 rounded-2xl bg-gradient-accent text-white font-display font-bold hover:opacity-95 active:scale-[0.98] transition-all shadow-glow-sm touch-manipulation disabled:opacity-60"
              >
                {submitting ? "Adding…" : "Add bean"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
