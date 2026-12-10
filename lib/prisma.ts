import { PrismaClient } from '../app/generated/prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { runtimePoolOptions } from './database-pool'
import { amplifyDatabaseEnabled } from './demo/config'
import { AmplifyPrismaPg } from './amplify-database'

const globalForPrisma = global as unknown as {
    prisma: PrismaClient
}

const adapter = amplifyDatabaseEnabled() ? new AmplifyPrismaPg() : new PrismaPg({
  // Serverless against a transaction pooler (e.g. Supabase's :6543), which
  // absorbs far more clients than a direct connection would. A small pool
  // per instance lets parallel queries (the POS page loads in one
  // Promise.all batch) actually overlap; max: 1 serialized every query on a
  // single socket and made each reload pay ~15 round-trips in a queue.
  ...runtimePoolOptions(),
})

const prisma = globalForPrisma.prisma || new PrismaClient({
  adapter,
})

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export default prisma
