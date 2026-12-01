// Prisma CLI configuration (Prisma >= 6.4). Schema is split across prisma/schema/*.prisma.
// The datasource URL remains declared in schema.prisma via env("DATABASE_URL") for Prisma 6.x.
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx src/app/utils/seed.ts',
  },
});
