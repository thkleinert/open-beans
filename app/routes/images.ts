import { env } from "cloudflare:workers";

import type { Route } from "./+types/images";
import { imageResponse } from "../lib/image-types";

export async function loader({ params }: Route.LoaderArgs) {
  const object = await env.IMAGES.get(params.key);
  if (!object) {
    return new Response("Not found", { status: 404 });
  }
  return imageResponse(object, params.key);
}
