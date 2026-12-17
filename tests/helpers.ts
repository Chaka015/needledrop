import { prisma } from "@/lib/prisma";
import { vi } from "vitest";

export { prisma };

/** Empty every table the tests touch, children first. */
export async function resetDb() {
  await prisma.spin.deleteMany();
  await prisma.listeningLog.deleteMany();
  await prisma.mixItem.deleteMany();
  await prisma.mix.deleteMany();
  await prisma.wantlist.deleteMany();
  await prisma.collection.deleteMany();
  await prisma.commentSpin.deleteMany();
  await prisma.albumComment.deleteMany();
  await prisma.pressing.deleteMany();
  await prisma.albumRedirect.deleteMany();
  await prisma.barcodeLookup.deleteMany();
  await prisma.album.deleteMany();
  await prisma.guestbookEntry.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.message.deleteMany();
  await prisma.follow.deleteMany();
  await prisma.audioSetup.deleteMany();
  await prisma.showAttendance.deleteMany();
  await prisma.user.deleteMany();
}

export const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

/** Replace global fetch; returns the list of URLs requested. */
export function mockFetch(handler: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: unknown, init?: RequestInit) => {
    calls.push(String(u));
    return handler(String(u), init);
  }));
  return calls;
}

let n = 0;
export async function makeFan(clerkId = `clerk_${++n}`) {
  return prisma.user.create({ data: { clerkId, username: `fan${n}_${Date.now()}` } });
}

export function makeAlbum(data: { discogsId: string; title: string; artist?: string } & Record<string, unknown>) {
  return prisma.album.create({ data: { artist: "Funkadelic", ...data } as never });
}
