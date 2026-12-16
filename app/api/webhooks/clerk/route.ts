import { Webhook } from "svix";
import { headers } from "next/headers";
import { WebhookEvent } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { PLACEHOLDER_PREFIX } from "@/lib/usernames";

export async function POST(req: Request) {
  const WEBHOOK_SECRET = process.env.CLERK_WEBHOOK_SECRET;

  if (!WEBHOOK_SECRET) {
    console.error("Missing CLERK_WEBHOOK_SECRET environment variable");
    return new Response("Webhook not configured", { status: 500 });
  }

  const headerPayload = await headers();
  const svix_id = headerPayload.get("svix-id");
  const svix_timestamp = headerPayload.get("svix-timestamp");
  const svix_signature = headerPayload.get("svix-signature");

  if (!svix_id || !svix_timestamp || !svix_signature) {
    return new Response("Missing svix headers", { status: 400 });
  }

  // Svix signs the exact bytes it sent, so verify the raw body, not a re-serialised copy.
  const body = await req.text();

  const wh = new Webhook(WEBHOOK_SECRET);
  let evt: WebhookEvent;

  try {
    evt = wh.verify(body, {
      "svix-id": svix_id,
      "svix-timestamp": svix_timestamp,
      "svix-signature": svix_signature,
    }) as WebhookEvent;
  } catch (err) {
    console.error("Webhook verification failed:", err);
    return new Response("Invalid signature", { status: 400 });
  }

  if (evt.type === "user.created") {
    const { id: clerkId, image_url } = evt.data;

    // Onboarding may already have made the fan row (it upserts), and Svix
    // retries deliveries, so an existing row is fine: skip it, don't fail.
    await prisma.user.createMany({
      data: [{
        clerkId,
        username: `${PLACEHOLDER_PREFIX}${clerkId.slice(-8).toLowerCase()}`, // until onboarding
        avatarUrl: image_url ?? null,
      }],
      skipDuplicates: true,
    });
    return new Response("OK", { status: 200 });
  }

  // Events we don't handle yet: acknowledge so Clerk doesn't keep retrying.
  return new Response("Ignored", { status: 200 });
}
