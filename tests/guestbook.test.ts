import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFan, prisma, resetDb } from "./helpers";
import { cleanGuestbookBody, GUESTBOOK_MAX_CHARS } from "@/lib/guestbook";

let signedIn: string | null = null;
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: signedIn }) }));

const { POST: sign } = await import("@/app/api/guestbook/route");
const { DELETE: takeDown } = await import("@/app/api/guestbook/[id]/route");

const post = (body: unknown) => new Request("http://test/api/guestbook", { method: "POST", body: JSON.stringify(body) });
const del = (id: string) => takeDown(new Request("http://test", { method: "DELETE" }), { params: Promise.resolve({ id }) });

describe("guestbook", () => {
  beforeEach(async () => { await resetDb(); signedIn = null; });

  it("lets a fan sign another fan's guestbook and alerts the owner", async () => {
    const owner = await makeFan();
    const guest = await makeFan();
    signedIn = guest.clerkId;
    const res = await sign(post({ username: owner.username, body: "  that Rega is a beauty  " }));
    expect(res.status).toBe(200);
    const saved = await prisma.guestbookEntry.findMany();
    expect(saved).toMatchObject([{ profileId: owner.id, authorId: guest.id, body: "that Rega is a beauty" }]);
    expect(await prisma.notification.count({ where: { userId: owner.id, type: "guestbook" } })).toBe(1);
  });

  it("refuses signed-out fans, your own guestbook and empty or long notes", async () => {
    const owner = await makeFan();
    expect((await sign(post({ username: owner.username, body: "hi" }))).status).toBe(401);
    signedIn = owner.clerkId;
    expect((await sign(post({ username: owner.username, body: "hi" }))).status).toBe(400);
    const guest = await makeFan();
    signedIn = guest.clerkId;
    expect((await sign(post({ username: owner.username, body: "   " }))).status).toBe(400);
    expect((await sign(post({ username: owner.username, body: "x".repeat(GUESTBOOK_MAX_CHARS + 1) }))).status).toBe(400);
    expect((await sign(post({ username: "nobody-here", body: "hi" }))).status).toBe(404);
    expect(await prisma.guestbookEntry.count()).toBe(0);
  });

  it("slows down a fan who signs the same book over and over", async () => {
    const owner = await makeFan();
    const guest = await makeFan();
    signedIn = guest.clerkId;
    for (let i = 0; i < 3; i++) expect((await sign(post({ username: owner.username, body: `note ${i}` }))).status).toBe(200);
    expect((await sign(post({ username: owner.username, body: "one more" }))).status).toBe(429);
  });

  it("only the owner or the author can take a note down", async () => {
    const owner = await makeFan();
    const guest = await makeFan();
    const stranger = await makeFan();
    const note = await prisma.guestbookEntry.create({ data: { profileId: owner.id, authorId: guest.id, body: "hi" } });
    signedIn = stranger.clerkId;
    expect((await del(note.id)).status).toBe(404);
    signedIn = owner.clerkId;
    expect((await del(note.id)).status).toBe(200);
    const again = await prisma.guestbookEntry.create({ data: { profileId: owner.id, authorId: guest.id, body: "hi again" } });
    signedIn = guest.clerkId;
    expect((await del(again.id)).status).toBe(200);
    expect(await prisma.guestbookEntry.count()).toBe(0);
  });

  it("tidies note text", () => {
    expect(cleanGuestbookBody("a\r\n\r\n\r\n\r\nb")).toBe("a\n\nb");
    expect(cleanGuestbookBody(42)).toBeNull();
  });
});
