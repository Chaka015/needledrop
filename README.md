This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Environment variables

Copy `.env.example` to `.env.local` and fill in the values. Never commit real values: this repo is public.

## Development database (keep it separate from production)

NeedleDrop's live database is on Neon's free plan, which gives each project 100 compute hours a month. When a project runs out, Neon suspends it until the next month and the live site can't reach its data. That happened in June and July 2026.

The database only sleeps after 5 minutes with no queries, so anything that keeps querying it (a dev server, Prisma Studio, a tab left open) uses up those hours. To keep development from eating into the live site's allowance:

1. In the Neon console, create a second project, e.g. `needledrop-dev`. It gets its own 100 hours.
2. Copy its **pooled** connection string into `DATABASE_URL` and its **direct** connection string into `DIRECT_URL` in your local `.env.local`.
3. Create the tables in it: `npx prisma migrate deploy`
4. Keep the production connection strings only in Vercel's Environment Variables, not in your local env files.

Before running `npx prisma migrate dev`, Prisma Studio or any script in `scripts/`, check that `DATABASE_URL` points at the dev project.

The app also pauses its background checks (Spotify now playing, message threads) while a tab is hidden or nobody has touched it for 10 minutes. See `lib/useVisiblePolling.ts`.

## Running the tests

The tests cover the logging paths (barcode scan, Now Spinning, Discogs import, album merging, running times). They delete data, so they only run against a local throwaway Postgres, never Neon (they refuse to start otherwise). Outside APIs are stubbed.

```bash
docker run -d --name nd-test -e POSTGRES_PASSWORD=test -p 5433:5432 postgres:16
export DATABASE_URL=postgresql://postgres:test@localhost:5433/postgres DIRECT_URL=$DATABASE_URL
npx prisma migrate deploy
npm test
```

GitHub runs the same tests on every pull request.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
