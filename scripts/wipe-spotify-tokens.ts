// One-off (decision D13): Spotify is switched off, so stop holding fans'
// Spotify access and refresh tokens. Clears the tokens and their expiry and
// marks the connection off. Fans reconnect if Spotify ever returns.
//
// DRY RUN BY DEFAULT: prints how many fans would be affected. Pass --confirm to wipe.
//
// Run: node --env-file=.env.local scripts/wipe-spotify-tokens.ts [--confirm]

import prismaPkg from "@prisma/client";

const { PrismaClient } = prismaPkg;
const prisma = new PrismaClient();

const CONFIRM = process.argv.includes("--confirm");

const holdingTokens = {
  OR: [
    { spotifyAccessToken: { not: null } },
    { spotifyRefreshToken: { not: null } },
    { spotifyTokenExpiry: { not: null } },
    { spotifyConnected: true },
  ],
};

async function main() {
  const count = await prisma.user.count({ where: holdingTokens });
  console.log(`${count} fan(s) have stored Spotify tokens or a Spotify connection.`);

  if (!CONFIRM) {
    console.log("Dry run: nothing changed. Re-run with --confirm to wipe them.");
    return;
  }

  const result = await prisma.user.updateMany({
    where: holdingTokens,
    data: {
      spotifyAccessToken: null,
      spotifyRefreshToken: null,
      spotifyTokenExpiry: null,
      spotifyConnected: false,
    },
  });
  console.log(`Wiped Spotify tokens for ${result.count} fan(s).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
