// POST /scan with a bag photo (multipart field "photo"): the suggested brand, name and
// shop photo as JSON. Behind the login like every page; 404 without ANTHROPIC_API_KEY.
import type { Route } from "./+types/scan";
import { ScanError, scanBag, scanEnabled } from "../lib/scan.server";

export async function action({ request }: Route.ActionArgs) {
  if (!scanEnabled()) return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  let photo: FormDataEntryValue | null;
  try {
    photo = (await request.formData()).get("photo");
  } catch {
    photo = null; // not a form at all
  }
  if (!(photo instanceof File)) return Response.json({ error: "No photo." }, { status: 400 });
  try {
    return Response.json(await scanBag(photo));
  } catch (error) {
    if (error instanceof ScanError) return Response.json({ error: error.message }, { status: 422 });
    throw error;
  }
}
