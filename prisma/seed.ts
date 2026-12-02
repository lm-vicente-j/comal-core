/**
 * SEED of demo data for Comal Core
 * ----------------------------------------------------------------
 * 
 * Populate all schemas with realistic data to test 
 * application performance under load.
 *
 * The products, supplies, and recipes are based on a real Mexican taco shop menu.
 *
 * Configurable volumes via environment variables (see SEED_* below).
 * Defaults: ~100k sales and ~300k sale_items.
 */

import {
  PrismaClient,
  type Prisma,
  type PaymentMethod,
  SaleStatus,
  JornadaStatus,
  SavingsMovementType,
  GoalStatus,
} from "@/app/generated/prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import "dotenv/config"
import bcrypt from "bcryptjs"
import { randomUUID } from "node:crypto"
import { encodeSavingsReceipt } from "../lib/savings-ledger"
import { databaseUrl } from "../lib/database-env"
import { createPinLookupHash } from "../lib/auth-crypto"

const connectionString = databaseUrl()
const adapter = new PrismaPg({
  connectionString,
})

const prisma = new PrismaClient({ adapter })

// =========================================================================
// CONFIGURATION OF DATA VOLUMES
// =========================================================================
const cfg = {
  USERS:        Number(process.env.SEED_USERS        ?? 25),
  CUSTOMERS:    Number(process.env.SEED_CUSTOMERS    ?? 5_000),
  SUPPLIES:     Number(process.env.SEED_SUPPLIES     ?? 80),   // base + auxiliary
  JORNADAS:     Number(process.env.SEED_JORNADAS     ?? 365),  // 1 year of daily jornadas
  SALES:        Number(process.env.SEED_SALES        ?? 100_000),
  BILLS:        Number(process.env.SEED_BILLS        ?? 3_000),
  SAVINGS_MOVS: Number(process.env.SEED_SAVINGS_MOVS ?? 1_000),
  SAVINGS_GOALS:Number(process.env.SEED_SAVINGS_GOALS?? 10),
  CONTRIB_PER_GOAL: Number(process.env.SEED_CONTRIB_PER_GOAL ?? 20),
  SALARY_PERIODS:   Number(process.env.SEED_SALARY_PERIODS   ?? 24), // 1 year of biweekly salaries
  CHUNK_SALES:      Number(process.env.SEED_CHUNK_SALES      ?? 2_000),
  CHUNK_ITEMS:      Number(process.env.SEED_CHUNK_ITEMS      ?? 5_000),
  // Data range for sales and jornadas
  START_DATE:  new Date(process.env.SEED_START_DATE ?? "2025-05-27"),
  END_DATE:    new Date(process.env.SEED_END_DATE   ?? "2026-05-27"),
}

// =========================================================================
// HELPERS
// =========================================================================
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min
const randCents = (min: number, max: number) => rand(min * 100, max * 100)
const randFloat = (min: number, max: number, d = 2) => parseFloat((Math.random() * (max - min) + min).toFixed(d))
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]
const chance = (p: number) => Math.random() < p

function timeAgoDate(start: Date, end: Date) {
  return new Date(start.getTime() + Math.random() * (end.getTime() - start.getTime()))
}

// =========================================================================
// DATA SOURCES
// =========================================================================
const FIRST_NAMES = [
  "María", "José", "Juan", "Guadalupe", "Francisco", "Antonio", "Margarita",
  "Jesús", "Verónica", "Alejandro", "Patricia", "Roberto", "Leticia", "Miguel",
  "Rosa", "Carlos", "Ana", "Luis", "Sofía", "Pedro", "Laura", "Daniel", "Diego",
  "Lucía", "Andrés", "Isabel", "Ricardo", "Fernanda", "Hugo", "Adriana",
  "Manuel", "Mariana", "Sergio", "Itzel", "Raúl", "Beatriz", "Eduardo",
  "Karla", "Octavio", "Mónica", "Arturo", "Norma", "Rubén", "Cecilia",
]
const LAST_NAMES = [
  "García", "Hernández", "López", "Martínez", "González", "Pérez", "Rodríguez",
  "Sánchez", "Ramírez", "Flores", "Cruz", "Morales", "Reyes", "Gutiérrez",
  "Ortiz", "Chávez", "Ramos", "Vázquez", "Castro", "Mendoza", "Rivera",
  "Romero", "Torres", "Aguilar", "Vargas", "Jiménez", "Domínguez", "Soto",
  "Contreras", "Salazar", "Bautista", "Núñez", "Cervantes", "Estrada",
  "Luna", "Solís", "Velázquez", "Herrera", "Medina", "Cabrera", "Arroyo",
]
const ALIASES = [
  "Güero", "Flaco", "Negro", "Gordo", "Chino", "Chivo", "Chaparro", "Lalo",
  "Beto", "Toño", "Memo", "Pepe", "Chuy", "Cheto", "Tito", "Lupita", "Pancho",
  "Caco", "Tuca", "Mago", "Chela", "Nacho", "Moy", "Vale", "Fer", "Pao", "Sam",
]

const fullName = () => `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)} ${pick(LAST_NAMES)}`

// --- Real Menu
const MENU: { name: string; price: number; supplies: { key: string; qty: number }[] }[] = [
  // Tacos
  { name: "Taco Arrachera",            price: 55, supplies: [{key:"tortilla",qty:1},{key:"arrachera",qty:0.08},{key:"cebolla",qty:0.01},{key:"cilantro",qty:0.005}] },
  { name: "Taco Pollo",                price: 35, supplies: [{key:"tortilla",qty:1},{key:"pollo",qty:0.08},{key:"cebolla",qty:0.01},{key:"cilantro",qty:0.005}] },
  { name: "Taco Chuleta Ahumada",      price: 35, supplies: [{key:"tortilla",qty:1},{key:"chuleta",qty:0.08},{key:"cebolla",qty:0.01},{key:"cilantro",qty:0.005}] },
  { name: "Taco Longaniza",            price: 35, supplies: [{key:"tortilla",qty:1},{key:"longaniza",qty:0.08},{key:"cebolla",qty:0.01},{key:"cilantro",qty:0.005}] },
  { name: "Taco Carne Enchilada",      price: 38, supplies: [{key:"tortilla",qty:1},{key:"puerco",qty:0.08},{key:"chile_guajillo",qty:0.01},{key:"cebolla",qty:0.01}] },
  { name: "Taco Campechano",           price: 38, supplies: [{key:"tortilla",qty:1},{key:"arrachera",qty:0.04},{key:"longaniza",qty:0.04},{key:"cebolla",qty:0.01}] },
  { name: "Taco Cecina",               price: 50, supplies: [{key:"tortilla",qty:1},{key:"cecina",qty:0.08},{key:"cebolla",qty:0.01},{key:"cilantro",qty:0.005}] },
  // Huaraches
  { name: "Huarache Sencillo",         price: 35, supplies: [{key:"masa",qty:0.15},{key:"frijoles",qty:0.05},{key:"queso",qty:0.03},{key:"lechuga",qty:0.02}] },
  { name: "Huarache Arrachera",        price: 145,supplies: [{key:"masa",qty:0.15},{key:"arrachera",qty:0.15},{key:"frijoles",qty:0.05},{key:"queso",qty:0.04},{key:"lechuga",qty:0.02}] },
  { name: "Huarache Pollo",            price: 75, supplies: [{key:"masa",qty:0.15},{key:"pollo",qty:0.12},{key:"frijoles",qty:0.05},{key:"queso",qty:0.03}] },
  { name: "Huarache Puerco",           price: 75, supplies: [{key:"masa",qty:0.15},{key:"puerco",qty:0.12},{key:"frijoles",qty:0.05},{key:"queso",qty:0.03}] },
  { name: "Huarache Campechano",       price: 85, supplies: [{key:"masa",qty:0.15},{key:"arrachera",qty:0.06},{key:"longaniza",qty:0.06},{key:"frijoles",qty:0.05},{key:"queso",qty:0.03}] },
  { name: "Huarache Carne Enchilada",  price: 85, supplies: [{key:"masa",qty:0.15},{key:"puerco",qty:0.12},{key:"chile_guajillo",qty:0.01},{key:"frijoles",qty:0.05}] },
  // Chilaquiles
  { name: "Chilaquiles con Huevo",     price: 55, supplies: [{key:"totopos",qty:0.1},{key:"salsa_roja",qty:0.1},{key:"huevo",qty:2},{key:"crema",qty:0.05}] },
  { name: "Chilaquiles con Arrachera", price: 145,supplies: [{key:"totopos",qty:0.1},{key:"salsa_roja",qty:0.1},{key:"arrachera",qty:0.12},{key:"crema",qty:0.05}] },
  { name: "Chilaquiles con Puerco o Pollo", price: 75, supplies: [{key:"totopos",qty:0.1},{key:"salsa_roja",qty:0.1},{key:"pollo",qty:0.1},{key:"crema",qty:0.05}] },
  // Gorditas
  { name: "Gordita Chicharrón Sencilla",      price: 30, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.06}] },
  { name: "Gordita Chicharrón Quesillo",      price: 38, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.06},{key:"quesillo",qty:0.03}] },
  { name: "Gordita Chicharrón Tinga",         price: 40, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.06},{key:"tinga",qty:0.05}] },
  { name: "Gordita Chicharrón Quesillo Tinga",price: 45, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.06},{key:"quesillo",qty:0.03},{key:"tinga",qty:0.05}] },
  { name: "Gordita Chicharrón Puerco",        price: 45, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.04},{key:"puerco",qty:0.08}] },
  { name: "Gordita Chicharrón Pollo",         price: 45, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.04},{key:"pollo",qty:0.08}] },
  { name: "Gordita Chicharrón Longaniza",     price: 45, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.04},{key:"longaniza",qty:0.08}] },
  { name: "Gordita Chicharrón Chuleta",       price: 45, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.04},{key:"chuleta",qty:0.08}] },
  { name: "Gordita Chicharrón Quesillo Puerco",price:50, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.04},{key:"quesillo",qty:0.03},{key:"puerco",qty:0.08}] },
  { name: "Gordita Chicharrón Arrachera",     price: 55, supplies: [{key:"masa",qty:0.12},{key:"chicharron",qty:0.04},{key:"arrachera",qty:0.08}] },
  // Sopes
  { name: "Sope Sencillo",             price: 13, supplies: [{key:"masa",qty:0.08},{key:"frijoles",qty:0.03}] },
  { name: "Sope Arrachera",            price: 40, supplies: [{key:"masa",qty:0.08},{key:"arrachera",qty:0.06},{key:"frijoles",qty:0.03}] },
  { name: "Sope Pollo y Puerco",       price: 30, supplies: [{key:"masa",qty:0.08},{key:"pollo",qty:0.04},{key:"puerco",qty:0.04},{key:"frijoles",qty:0.03}] },
  { name: "Sope Huevo",                price: 23, supplies: [{key:"masa",qty:0.08},{key:"huevo",qty:1},{key:"frijoles",qty:0.03}] },
  { name: "Sope Quesillo",             price: 20, supplies: [{key:"masa",qty:0.08},{key:"quesillo",qty:0.04},{key:"frijoles",qty:0.03}] },
  { name: "Sope Chicharrón",           price: 20, supplies: [{key:"masa",qty:0.08},{key:"chicharron",qty:0.05}] },
  { name: "Sope Tinga",                price: 20, supplies: [{key:"masa",qty:0.08},{key:"tinga",qty:0.05},{key:"frijoles",qty:0.03}] },
  // Enchiladas
  { name: "Enchiladas de Pollo",       price: 75, supplies: [{key:"tortilla",qty:3},{key:"pollo",qty:0.1},{key:"salsa_roja",qty:0.1},{key:"crema",qty:0.04}] },
  { name: "Enmoladas de Pollo",        price: 80, supplies: [{key:"tortilla",qty:3},{key:"pollo",qty:0.1},{key:"mole",qty:0.1},{key:"crema",qty:0.04}] },
  // Tortas
  { name: "Torta Arrachera",           price: 65, supplies: [{key:"bolillo",qty:1},{key:"arrachera",qty:0.12},{key:"frijoles",qty:0.03},{key:"jitomate",qty:0.02}] },
  { name: "Torta Pollo Empanizado",    price: 45, supplies: [{key:"bolillo",qty:1},{key:"pollo",qty:0.12},{key:"frijoles",qty:0.03},{key:"lechuga",qty:0.02}] },
  { name: "Torta Puerco Empanizado",   price: 45, supplies: [{key:"bolillo",qty:1},{key:"puerco",qty:0.12},{key:"frijoles",qty:0.03},{key:"lechuga",qty:0.02}] },
  { name: "Torta Campechana",          price: 45, supplies: [{key:"bolillo",qty:1},{key:"arrachera",qty:0.06},{key:"longaniza",qty:0.06},{key:"frijoles",qty:0.03}] },
  // Other
  { name: "Huevos al Gusto con Frijoles", price: 50, supplies: [{key:"huevo",qty:2},{key:"frijoles",qty:0.08},{key:"tortilla",qty:3}] },
  // Beverages
  { name: "Agua de Fruta Natural 1L",  price: 25, supplies: [{key:"fruta",qty:0.2},{key:"azucar",qty:0.05}] },
  { name: "Refresco",                  price: 25, supplies: [{key:"refresco",qty:1}] },
  { name: "Té",                        price: 15, supplies: [{key:"te_bolsa",qty:1},{key:"azucar",qty:0.02}] },
  { name: "Café",                      price: 20, supplies: [{key:"cafe",qty:0.015},{key:"azucar",qty:0.02}] },
  { name: "Café con Leche",            price: 28, supplies: [{key:"cafe",qty:0.015},{key:"leche",qty:0.15},{key:"azucar",qty:0.02}] },
]

// --- Supplies base ---------------------------------------------------------
const SUPPLIES_BASE: { key: string; name: string; unit: string; cost: number }[] = [
  { key: "tortilla",       name: "Tortilla",                  unit: "pza",   cost: 1.2  },
  { key: "masa",           name: "Masa de maíz",              unit: "kg",    cost: 28   },
  { key: "bolillo",        name: "Bolillo",                   unit: "pza",   cost: 4    },
  { key: "arrachera",      name: "Arrachera",                 unit: "kg",    cost: 320  },
  { key: "pollo",          name: "Pollo deshebrado",          unit: "kg",    cost: 140  },
  { key: "puerco",         name: "Carne de puerco",           unit: "kg",    cost: 180  },
  { key: "chuleta",        name: "Chuleta ahumada",           unit: "kg",    cost: 200  },
  { key: "longaniza",      name: "Longaniza",                 unit: "kg",    cost: 160  },
  { key: "cecina",         name: "Cecina",                    unit: "kg",    cost: 280  },
  { key: "chicharron",     name: "Chicharrón prensado",       unit: "kg",    cost: 220  },
  { key: "tinga",          name: "Tinga de pollo preparada",  unit: "kg",    cost: 180  },
  { key: "mole",           name: "Mole poblano",              unit: "kg",    cost: 200  },
  { key: "salsa_roja",     name: "Salsa roja",                unit: "litro", cost: 60   },
  { key: "queso",          name: "Queso rallado",             unit: "kg",    cost: 180  },
  { key: "quesillo",       name: "Quesillo Oaxaca",           unit: "kg",    cost: 220  },
  { key: "crema",          name: "Crema",                     unit: "litro", cost: 80   },
  { key: "huevo",          name: "Huevo",                     unit: "pza",   cost: 4    },
  { key: "frijoles",       name: "Frijoles refritos",         unit: "kg",    cost: 35   },
  { key: "cebolla",        name: "Cebolla blanca",            unit: "kg",    cost: 25   },
  { key: "cilantro",       name: "Cilantro",                  unit: "kg",    cost: 30   },
  { key: "lechuga",        name: "Lechuga",                   unit: "kg",    cost: 25   },
  { key: "jitomate",       name: "Jitomate",                  unit: "kg",    cost: 30   },
  { key: "chile_guajillo", name: "Chile guajillo",            unit: "kg",    cost: 120  },
  { key: "totopos",        name: "Totopos",                   unit: "kg",    cost: 80   },
  { key: "fruta",          name: "Fruta para aguas",          unit: "kg",    cost: 40   },
  { key: "azucar",         name: "Azúcar",                    unit: "kg",    cost: 28   },
  { key: "refresco",       name: "Refresco 600ml",            unit: "pza",   cost: 14   },
  { key: "te_bolsa",       name: "Té en bolsita",             unit: "pza",   cost: 2    },
  { key: "cafe",           name: "Café molido",               unit: "kg",    cost: 320  },
  { key: "leche",          name: "Leche entera",              unit: "litro", cost: 28   },
]

// --- EXPENSE CATEGORIES ---
const BILL_CATEGORIES = [
  { cat: "RENTA",         min: 8000,  max: 18000, descs: ["Renta del local"] },
  { cat: "SERVICIOS",     min: 200,   max: 3500,  descs: ["Pago de luz CFE", "Pago de gas", "Recarga de agua", "Internet Telmex"] },
  { cat: "INSUMOS",       min: 300,   max: 6500,  descs: ["Compra de masa", "Compra de carne", "Despensa de la semana", "Verdura del mercado", "Pollo del proveedor", "Refrescos al mayoreo"] },
  { cat: "MANTENIMIENTO", min: 150,   max: 4000,  descs: ["Reparación de plancha", "Mantenimiento refrigerador", "Cambio de tanque de gas", "Compra de utensilios"] },
  { cat: "OTROS",         min: 50,    max: 2000,  descs: ["Bolsas y desechables", "Limpieza", "Propinas", "Imprevistos", "Estacionamiento proveedor"] },
]

const SOURCE_TYPES = [
  "VENTA_LIBRE", "MESA_1", "MESA_2", "MESA_3", "MESA_4", "MESA_5",
  "MESA_6", "MESA_7", "MESA_8", "BARRA", "PARA_LLEVAR", "RAPPI", "UBER_EATS",
]

const SAVINGS_GOAL_NAMES = [
  "Comprar nuevo refrigerador",
  "Remodelación del local",
  "Comprar plancha industrial",
  "Vacaciones del equipo",
  "Fondo de emergencia",
  "Ampliación de cocina",
  "Compra de mobiliario",
  "Letrero luminoso",
  "Aguinaldos",
  "Reserva de inversión",
]

// =========================================================================
// MAIN
// =========================================================================
async function main() {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    console.error("Refusing to run demo seed in production environment!");
    process.exit(1);
  }
  if (process.env.VERCEL_ENV === "preview" && !connectionString) {
    console.error("PREVIEW_DATABASE_URL is required to seed a Vercel preview.");
    process.exit(1);
  }

  if (!process.env.PIN_LOOKUP_SECRET || process.env.PIN_LOOKUP_SECRET.length < 32) {
    throw new Error("Set PIN_LOOKUP_SECRET to an independent secret of at least 32 characters before seeding.");
  }

  const t0 = Date.now()
  console.log("Starting large-volume seed...")
  console.log("Configuration:", cfg)

  // ---------- CLEANING ----------
  console.log("\nClening existing data...")
  await prisma.$executeRaw`TRUNCATE TABLE "cash_count" RESTART IDENTITY CASCADE`
  await prisma.sale_item_consumptions.deleteMany({})
  await prisma.sale_items.deleteMany({})
  await prisma.debtors.deleteMany({})
  await prisma.sales.deleteMany({})
  await prisma.recipes.deleteMany({})
  await prisma.products.deleteMany({})
  await prisma.supplies.deleteMany({})
  await prisma.bill.deleteMany({})
  await prisma.salary.deleteMany({})
  await prisma.savings_goal_movement.deleteMany({})
  await prisma.savings_goal.deleteMany({})
  await prisma.savings_movement.deleteMany({})
  await prisma.jornada.deleteMany({})
  await prisma.customer.deleteMany({})
  await prisma.terminalSession.deleteMany({})
  await prisma.terminalRequest.deleteMany({})
  await prisma.terminal.deleteMany({})
  await prisma.rolePermission.deleteMany({})
  await prisma.authRateLimit.deleteMany({})
  await prisma.securityAudit.deleteMany({})
  await prisma.users.deleteMany({})
  await prisma.setting.deleteMany({ where: { OR: [{ key: { startsWith: "TICKET_RES:" } }, { key: { startsWith: "AUTH_LOCKOUT:" } }, { key: { in: ["CASH_COUNT_TOLERANCE_CENTS", "CLABE"] } }] } })

  // ---------- USERS ----------
  console.log(`\nGenerating ${cfg.USERS} users...`)
  const passHash = await bcrypt.hash("demopass123456", 10)
  const pinSecret = process.env.PIN_LOOKUP_SECRET;
  if (!pinSecret || pinSecret.length < 32) {
    throw new Error("Set PIN_LOOKUP_SECRET to an independent secret of at least 32 characters before seeding.");
  }

  const usersData: Prisma.usersCreateManyInput[] = [
    // Admin user demo
    {
      id: 1,
      email: "admin@demo.com",
      username: "admin",
      password: passHash,
      pin: null,
      role: "ADMIN",
      name: "Administrador General",
      registeredAt: cfg.START_DATE,
      active: true,
    },
  ]
  // Demo personnel use unique six-digit PINs on authorized terminals.
  for (let i = 2; i <= cfg.USERS; i++) {
    usersData.push({
      id: i,
      email: `staff${i}@demo.com`,
      username: i === 2 ? "supervisor2" : `staff${i}`,
      password: null,
      pin: await bcrypt.hash(String(100000 + i), 10),
      pinLookupHash: createPinLookupHash(String(100000 + i)),
      role: i === 2 ? "SUPERVISOR" : "STAFF",
      name: fullName(),
      registeredAt: timeAgoDate(cfg.START_DATE, cfg.END_DATE),
      active: chance(0.95),
    })
  }
  await prisma.users.createMany({ data: usersData })
  await prisma.installationState.upsert({
    where: { id: 1 },
    create: { id: 1, initializedAt: new Date() },
    update: { initializedAt: new Date() },
  })

  // ---------- CUSTOMERS ----------
  console.log(`Generating ${cfg.CUSTOMERS} customers...`)
  const customersData = []
  for (let i = 1; i <= cfg.CUSTOMERS; i++) {
    customersData.push({
      id: i,
      customerName: fullName(),
      phone: `${rand(221, 999)}${rand(1000000, 9999999)}`,
      alias: pick(ALIASES),
      currentBalanceCents: 0, // updated after creating debts
      registeredDate: timeAgoDate(cfg.START_DATE, cfg.END_DATE),
      lastConsumption: null, // updated after creating sales
    })
  }
  // chunked insert
  for (let i = 0; i < customersData.length; i += 1000) {
    await prisma.customer.createMany({ data: customersData.slice(i, i + 1000) })
  }

  // ---------- SUPPLIES ----------
  console.log(`Generating supplies (base: ${SUPPLIES_BASE.length}, total: ${cfg.SUPPLIES})...`)
  const supplyKeyToId = new Map<string, number>()
  const suppliesData: Prisma.suppliesCreateManyInput[] = []
  SUPPLIES_BASE.forEach((s, i) => {
    const id = i + 1
    supplyKeyToId.set(s.key, id)
    suppliesData.push({
      id,
      name: s.name,
      measureUnit: s.unit,
      currentStockMilliunits: rand(50_000, 800_000),
      unitCostCents: Math.round(s.cost * 100),
      active: true,
    })
  })
  // Fill with auxiliary supplies if needed
  for (let i = SUPPLIES_BASE.length + 1; i <= cfg.SUPPLIES; i++) {
    suppliesData.push({
      id: i,
      name: `Insumo Auxiliar ${i}`,
      measureUnit: pick(["kg", "pza", "litro", "gr"]),
      currentStockMilliunits: rand(10_000, 500_000),
      unitCostCents: randCents(5, 200),
      active: chance(0.9),
    })
  }
  await prisma.supplies.createMany({ data: suppliesData })

  // ---------- PRODUCTS ----------
  console.log(`Generating ${MENU.length} menu items...`)
  const productsData = MENU.map((m, i) => ({
    id: i + 1,
    name: m.name,
    priceCents: m.price * 100,
  }))
  await prisma.products.createMany({ data: productsData })

  // ---------- RECIPES ----------
  console.log("Generating recipes (product to supply)...")
  const recipesData: { productID: number; supplyID: number; quantityUsedMilliunits: number }[] = []
  MENU.forEach((m, i) => {
    const productID = i + 1
    for (const ing of m.supplies) {
      const supplyID = supplyKeyToId.get(ing.key)
      if (!supplyID) continue
      recipesData.push({ productID, supplyID, quantityUsedMilliunits: Math.round(ing.qty * 1000) })
    }
  })
  await prisma.recipes.createMany({ data: recipesData })

  // ---------- JORNADAS ----------
  console.log(`Generating ${cfg.JORNADAS} jornadas (1 day each)...`)
  const totalDays = Math.ceil(
    (cfg.END_DATE.getTime() - cfg.START_DATE.getTime()) / (1000 * 60 * 60 * 24)
  )
  const step = totalDays / cfg.JORNADAS
  const jornadasData: (Prisma.jornadaCreateManyInput & { id: number; openedAt: Date; closedAt: Date | null })[] = []
  let lastJornadaId = 0

  for (let i = 0; i < cfg.JORNADAS; i++) {
    const dayOffset = Math.floor(i * step)
    const opened = new Date(cfg.START_DATE)
    opened.setDate(opened.getDate() + dayOffset)
    opened.setHours(7, rand(0, 59), 0, 0)
    const closed = new Date(opened)
    closed.setHours(opened.getHours() + rand(10, 14), rand(0, 59), 0, 0)

    const isLast = i === cfg.JORNADAS - 1
    const isOpen = isLast // only the last one is OPEN
    const opening = randCents(500, 2000)

    jornadasData.push({
      id: i + 1,
      openedAt: opened,
      closedAt: isOpen ? null : closed,
      openedBy: rand(1, cfg.USERS),
      closedBy: isOpen ? null : rand(1, cfg.USERS),
      status: isOpen ? JornadaStatus.OPEN : JornadaStatus.CLOSED,
      openingAmountCents: opening,
      expectedClosingAmountCents: isOpen ? null : rand(opening + 100_000, opening + 1_500_000),
      expectedTransferAmountCents: isOpen ? null : randCents(500, 8000),
      actualClosingAmountCents: isOpen ? null : rand(opening + 80_000, opening + 1_550_000),
    })
    lastJornadaId = i + 1
  }
  for (let i = 0; i < jornadasData.length; i += 500) {
    await prisma.jornada.createMany({ data: jornadasData.slice(i, i + 500) })
  }
  console.log(`   Active jornada (OPEN): #${lastJornadaId}`)

  // fast index jornada -> [openedAt, closedAt]
  const jornadaRange = jornadasData.map(j => ({
    id: j.id, start: j.openedAt, end: j.closedAt ?? new Date(),
  }))

  // ---------- SALES + SALE_ITEMS + DEBTORS (heavy batch) ----------
  console.log(`Generating ${cfg.SALES.toLocaleString()} sales + sale_items + debtors...`)
  const sales: Prisma.salesCreateManyInput[] = []
  const saleItems: Prisma.sale_itemsCreateManyInput[] = []
  const debtorsData: Prisma.debtorsCreateManyInput[] = []
  const customerBalance = new Map<number, bigint>()
  const customerLastConsumption = new Map<number, Date>()

  let saleItemId = 1
  let debtorId = 1

  // distribution: 50 sales per day × 365 ≈ 18k. To reach 100k we use more per day.
  const salesPerJornada = Math.floor(cfg.SALES / cfg.JORNADAS)
  let saleId = 1

  for (const j of jornadaRange) {
    // factor per day (some days with more sales)
    const factor = chance(0.2) ? randFloat(1.3, 2.0) : randFloat(0.6, 1.2)
    const count = Math.max(1, Math.round(salesPerJornada * factor))

    for (let k = 0; k < count && saleId <= cfg.SALES; k++) {
      // Day inside the range of jornada
      const createdAt = timeAgoDate(j.start, j.end)
      const placedBy = rand(1, cfg.USERS)
      // 70% with customer, 30% with free sale (no customer)
      const customerID = chance(0.7) ? rand(1, cfg.CUSTOMERS) : null

      // Sales of 1 to 6 items
      const numItems = rand(1, 6)
      const itemsForSale: { productID: number; quantity: number; unitPrice: bigint; subtotal: bigint }[] = []
      const usedProductIds = new Set<number>()
      let saleTotal = BigInt(0)
      for (let m = 0; m < numItems; m++) {
        let productID: number
        do { productID = rand(1, MENU.length) } while (usedProductIds.has(productID))
        usedProductIds.add(productID)
        const unitPrice = BigInt(productsData[productID - 1].priceCents)
        const quantity = rand(1, 4)
        const subtotal = unitPrice * BigInt(quantity)
        saleTotal += subtotal
        itemsForSale.push({ productID, quantity, unitPrice, subtotal })
      }

      // status: CLOSED jornadas must not retain UNPAID sales; only the active OPEN jornada has UNPAID sales.
      const isOpenJornada = j.id === lastJornadaId
      const r = Math.random()
      let status: SaleStatus
      let paymentMethod: PaymentMethod | null
      if (r < (isOpenJornada ? 0.75 : 0.83)) {
        status = SaleStatus.PAID
        paymentMethod = chance(0.6) ? "CASH" : "TRANSFER"
      } else if (r < (isOpenJornada ? 0.87 : 0.95)) {
        status = SaleStatus.DEBT
        paymentMethod = null
      } else if (isOpenJornada && r < 0.95) {
        status = SaleStatus.UNPAID
        paymentMethod = null
      } else {
        status = SaleStatus.CANCELLED
        paymentMethod = null
      }

      // if is debt but no customer, assign a random customer to track the debt
      const finalCustomerID = (status === SaleStatus.DEBT && !customerID) ? rand(1, cfg.CUSTOMERS) : customerID

      const rawSource = pick(SOURCE_TYPES)
      const sourceType =
        status === SaleStatus.UNPAID && !rawSource.startsWith("MESA_")
          ? (finalCustomerID ? `CL- ${finalCustomerID}` : "MESA_1")
          : rawSource

      sales.push({
        id: saleId,
        totalCents: saleTotal,
        source_type: sourceType,
        customerID: finalCustomerID,
        placedBy,
        jornadaId: j.id,
        createdAt,
        status,
        payment_method: paymentMethod,
        ...(status === SaleStatus.PAID ? { paidAt: createdAt, paidJornadaId: j.id, collectedBy: placedBy } : {}),
      })

      for (const it of itemsForSale) {
        saleItems.push({
          id: saleItemId++,
          saleID: saleId,
          productID: it.productID,
          quantity: it.quantity,
          unitPriceCents: it.unitPrice,
          subtotalCents: it.subtotal,
        })
      }

      // if is debt, register in debtors (saleID is @unique)
      if (status === SaleStatus.DEBT && finalCustomerID) {
        debtorsData.push({
          id: debtorId++,
          saleID: saleId,
          customerID: finalCustomerID,
          amountCents: saleTotal,
          status: SaleStatus.DEBT,
          createdAt,
          createdJornadaId: j.id,
          paidAt: null,
        })
        customerBalance.set(finalCustomerID, (customerBalance.get(finalCustomerID) ?? BigInt(0)) + saleTotal)
      }

      // tracking of last consumption
      if (finalCustomerID) {
        const prev = customerLastConsumption.get(finalCustomerID)
        if (!prev || createdAt > prev) {
          customerLastConsumption.set(finalCustomerID, createdAt)
        }
      }

      saleId++
    }
  }

  console.log(`    Inserting ${sales.length.toLocaleString()} sales in chunks of ${cfg.CHUNK_SALES}...`)
  for (let i = 0; i < sales.length; i += cfg.CHUNK_SALES) {
    await prisma.sales.createMany({ data: sales.slice(i, i + cfg.CHUNK_SALES) })
    if (i % (cfg.CHUNK_SALES * 10) === 0) {
      process.stdout.write(`      ${i.toLocaleString()}/${sales.length.toLocaleString()}\r`)
    }
  }
  console.log(`      ${sales.length.toLocaleString()}/${sales.length.toLocaleString()}        `)

  console.log(`    Inserting ${saleItems.length.toLocaleString()} sale_items in chunks of ${cfg.CHUNK_ITEMS}...`)
  for (let i = 0; i < saleItems.length; i += cfg.CHUNK_ITEMS) {
    await prisma.sale_items.createMany({ data: saleItems.slice(i, i + cfg.CHUNK_ITEMS) })
    if (i % (cfg.CHUNK_ITEMS * 10) === 0) {
      process.stdout.write(`      ${i.toLocaleString()}/${saleItems.length.toLocaleString()}\r`)
    }
  }
  console.log(`      ${saleItems.length.toLocaleString()}/${saleItems.length.toLocaleString()}        `)

  if (debtorsData.length > 0) {
    console.log(`    Inserting ${debtorsData.length.toLocaleString()} debtors records...`)
    for (let i = 0; i < debtorsData.length; i += cfg.CHUNK_SALES) {
      await prisma.debtors.createMany({ data: debtorsData.slice(i, i + cfg.CHUNK_SALES) })
    }
  }


  // Update current balance and last_consumption for each affected customer
  console.log(`    Updating balance and lastConsumption of customers...`)
  const affected = new Set<number>([
    ...customerBalance.keys(),
    ...customerLastConsumption.keys(),
  ])


  const balanceUpdates = Array.from(customerBalance.entries())
  const lastConsumptionUpdates = Array.from(customerLastConsumption.entries())
  const BATCH_UPDATE = 1000

  for (let i = 0; i < balanceUpdates.length; i += BATCH_UPDATE) {
    const chunk = balanceUpdates.slice(i, i + BATCH_UPDATE)
    const values = chunk.map(([id, bal]) => `(${id}, ${bal})`).join(",")
    // Use $executeRawUnsafe to perform a bulk update with a VALUES clause
    await prisma.$executeRawUnsafe(
      `UPDATE "customer" AS c SET "currentBalanceCents" = v.bal::bigint
       FROM (VALUES ${values}) AS v(id, bal)
       WHERE c.id = v.id;`
    )
  }
  const mxDateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
  for (let i = 0; i < lastConsumptionUpdates.length; i += BATCH_UPDATE) {
    const chunk = lastConsumptionUpdates.slice(i, i + BATCH_UPDATE)
    const values = chunk.map(([id, d]) => `(${id}, '${mxDateFmt.format(d)}'::date)`).join(",")
    // Use $executeRawUnsafe to perform a bulk update with a VALUES clause
    await prisma.$executeRawUnsafe(
      `UPDATE "customer" AS c SET "lastConsumption" = v.dt
       FROM (VALUES ${values}) AS v(id, dt)
       WHERE c.id = v.id;`
    )
  }
  console.log(`      ${affected.size.toLocaleString()}  Updated customers`)

  // ---------- BILLS ----------
  console.log(`\nGenerating ${cfg.BILLS} bills...`)
  const bills: Prisma.billCreateManyInput[] = []
  for (let i = 1; i <= cfg.BILLS; i++) {
    const j = jornadaRange[rand(0, jornadaRange.length - 1)]
    const cat = pick(BILL_CATEGORIES)
    bills.push({
      id: i,
      description: pick(cat.descs),
      amountCents: randCents(cat.min, cat.max),
      category: cat.cat,
      date: timeAgoDate(j.start, j.end),
      registered_by: rand(1, cfg.USERS),
      jornadaId: j.id,
      payment_method: chance(0.7) ? "CASH" : "TRANSFER",
      receiptUrl: chance(0.3) ? `/uploads/receipts/r_${i}.jpg` : null,
    })
  }
  for (let i = 0; i < bills.length; i += 1000) {
    await prisma.bill.createMany({ data: bills.slice(i, i + 1000) })
  }

  // ---------- SALARY ----------
  console.log(`Generating salaries (${cfg.SALARY_PERIODS} periods × ${cfg.USERS - 1} staff)...`)
  const salaries: Prisma.salaryCreateManyInput[] = []
  let salId = 1
  // Biweekly periods in the range
  const totalMs = cfg.END_DATE.getTime() - cfg.START_DATE.getTime()
  const periodMs = totalMs / cfg.SALARY_PERIODS
  for (let p = 0; p < cfg.SALARY_PERIODS; p++) {
    const payDate = new Date(cfg.START_DATE.getTime() + periodMs * (p + 1))
    const label = `Biweekly ${String(p + 1).padStart(2, "0")} ${payDate.getFullYear()}`
    // jornadaId is required: use the jornada containing the date, or the latest
    // one that started before it (pay dates can fall between shifts).
    const payJornada =
      jornadaRange.find(r => payDate >= r.start && payDate <= r.end) ??
      [...jornadaRange].reverse().find(r => r.start <= payDate) ??
      jornadaRange[0]
    for (let u = 2; u <= cfg.USERS; u++) {
      salaries.push({
        id: salId++,
        userID: u,
        amountCents: randCents(2500, 6500),
        payDate,
        period: label,
        jornadaId: payJornada.id,
        payment_method: chance(0.5) ? "CASH" : "TRANSFER",
      })
    }
  }
  for (let i = 0; i < salaries.length; i += 1000) {
    await prisma.salary.createMany({ data: salaries.slice(i, i + 1000) })
  }

  // ---------- SAVINGS MOVEMENTS ----------
  console.log(`Generating ${cfg.SAVINGS_MOVS} savings movements...`)
  // We start with deposits to have a balance, then we mix them.
  // We ensure the balance is ≥ 0 when inserting withdrawals.
  const savingsData: Prisma.savings_movementCreateManyInput[] = []
  let runningBalance = 0
  let savingsExpenseId = cfg.BILLS + 1
  const savingsExpenses: Prisma.billCreateManyInput[] = []
  for (let i = 1; i <= cfg.SAVINGS_MOVS; i++) {
    const j = jornadaRange[rand(0, jornadaRange.length - 1)]
    const wantsWithdraw = runningBalance > 50_000 && chance(0.35)
    const amount = wantsWithdraw
      ? rand(5_000, Math.min(runningBalance - 5_000, 150_000))
      : randCents(100, 2500)
    const type = wantsWithdraw ? SavingsMovementType.WITHDRAW : SavingsMovementType.DEPOSIT
    runningBalance += type === SavingsMovementType.DEPOSIT ? amount : -amount

    const createdAt = timeAgoDate(j.start, j.end)
    const expenseId = wantsWithdraw ? savingsExpenseId++ : null
    if (expenseId !== null) savingsExpenses.push({ id: expenseId, amountCents: amount, category: "Ahorros", description: "Uso del ahorro disponible", date: createdAt, registered_by: 1, jornadaId: null, payment_method: "CASH" })
    savingsData.push({
      id: i,
      amountCents: amount,
      balanceDirection: type,
      operationDetails: encodeSavingsReceipt({ requestId: randomUUID(), type: wantsWithdraw ? "spend" : "deposit", goalId: null, goalName: null, amount, note: wantsWithdraw ? "Uso del ahorro disponible" : "Reserva del negocio", expenseId }),
      createdAt,
      registered_by: 1, // ADMIN
      jornadaId: wantsWithdraw ? null : j.id,
    })
  }
  for (let i = 0; i < savingsExpenses.length; i += 1000) {
    await prisma.bill.createMany({ data: savingsExpenses.slice(i, i + 1000) })
  }
  for (let i = 0; i < savingsData.length; i += 1000) {
    await prisma.savings_movement.createMany({ data: savingsData.slice(i, i + 1000) })
  }

  // ---------- SAVINGS GOALS + CONTRIBUTIONS ----------
  console.log(`Generating ${cfg.SAVINGS_GOALS} savings goals + contributions...`)
  const goalsData: (Prisma.savings_goalCreateManyInput & { id: number; targetAmountCents: number })[] = []
  for (let i = 1; i <= cfg.SAVINGS_GOALS; i++) {
    const target = randCents(5000, 80000)
    const deadline = new Date(cfg.END_DATE.getTime() + 1000 * 60 * 60 * 24 * rand(30, 365))
    goalsData.push({
      id: i,
      name: SAVINGS_GOAL_NAMES[(i - 1) % SAVINGS_GOAL_NAMES.length],
      targetAmountCents: target,
      deadline,
      fundingStatus: chance(0.1) ? GoalStatus.CANCELLED : (chance(0.3) ? GoalStatus.COMPLETED : GoalStatus.ACTIVE),
      description: `Meta de ahorro generada para pruebas (#${i})`,
      createdAt: timeAgoDate(cfg.START_DATE, cfg.END_DATE),
    })
  }
  await prisma.savings_goal.createMany({ data: goalsData })

  const contribsData: Prisma.savings_goal_movementCreateManyInput[] = []
  let cId = 1
  let availableSavings = runningBalance
  for (const g of goalsData) {
    if (g.fundingStatus === GoalStatus.CANCELLED) continue
    let allocated = 0
    const num = cfg.CONTRIB_PER_GOAL
  
    // Contributions accumulate up to near the target
    const percent = g.fundingStatus === GoalStatus.COMPLETED ? 105 : rand(10, 80)
    const accumTarget = Math.floor(g.targetAmountCents * percent / 100)
    const perContrib = Math.floor(accumTarget / num)
    for (let i = 0; i < num && availableSavings > 0; i++) {
      const amount = Math.min(availableSavings, Math.max(1, rand(Math.floor(perContrib / 2), Math.floor(perContrib * 3 / 2))))
      availableSavings -= amount
      allocated += amount
      contribsData.push({
        id: cId++,
        goalId: g.id,
        balanceChangeCents: amount,
        operationDetails: encodeSavingsReceipt({ requestId: randomUUID(), type: "assign", goalId: g.id, goalName: g.name, amount, note: "Asignación del ahorro disponible", expenseId: null }),
        createdAt: timeAgoDate(cfg.START_DATE, cfg.END_DATE),
      })
    }
    await prisma.savings_goal.update({ where: { id: g.id }, data: { fundingStatus: allocated >= g.targetAmountCents ? GoalStatus.COMPLETED : GoalStatus.ACTIVE } })
  }
  for (let i = 0; i < contribsData.length; i += 1000) {
    await prisma.savings_goal_movement.createMany({ data: contribsData.slice(i, i + 1000) })
  }

  // ---------- Adjust stock supplies ----------
  // Recalculate realistic stock: high initial stock and subtract approximate consumption
  // (is not exact, but reflects wear after 1 year of operation).
  console.log("\nAdjusting supply stock to reflect historical consumption...")
  await prisma.$executeRawUnsafe(`
    UPDATE "supplies" SET "currentStockMilliunits" = GREATEST(
      "currentStockMilliunits" - ("currentStockMilliunits" * FLOOR(RANDOM() * 6001)::bigint / 10000),
      5000
    );
  `)

  // ---------- Sequences ----------
  console.log("\nSynchronizing PostgreSQL sequences...")
  const tables = [
    "users","customer","products","supplies","jornada","sales","sale_items",
    "bill","debtors","salary","savings_movement","savings_goal","savings_goal_movement",
  ]
  for (const t of tables) {
    await prisma.$executeRawUnsafe(
      `SELECT setval(pg_get_serial_sequence('"${t}"','id'), coalesce(max(id)+1, 1), false) FROM "${t}";`
    )
  }

  // ---------- SUMMARY ----------
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1)
  console.log(`\nFinished in ${elapsed}s`)
  console.log("Summary:")
  console.log(`   • users:             ${cfg.USERS}`)
  console.log(`   • customers:         ${cfg.CUSTOMERS}`)
  console.log(`   • supplies:          ${cfg.SUPPLIES}`)
  console.log(`   • products:          ${MENU.length}`)
  console.log(`   • recipes:           ${recipesData.length}`)
  console.log(`   • jornadas:          ${cfg.JORNADAS} (1 OPEN, ${cfg.JORNADAS - 1} closed)`)
  console.log(`   • sales:             ${sales.length.toLocaleString()}`)
  console.log(`   • sale_items:        ${saleItems.length.toLocaleString()}`)
  console.log(`   • debtors:           ${debtorsData.length.toLocaleString()}`)
  console.log(`   • bills:             ${cfg.BILLS.toLocaleString()}`)
  console.log(`   • salaries:          ${salaries.length.toLocaleString()}`)
  console.log(`   • savings_movement:  ${cfg.SAVINGS_MOVS}`)
  console.log(`   • savings_goal:      ${cfg.SAVINGS_GOALS}`)
  console.log(`   • savings_goal_movement: ${contribsData.length}`)
  console.log(`\nDemo owner: admin@demo.com / demopass123456. Personnel require browser authorization; see docs/auth.md.`)
}

main()
  .catch(e => {
    console.error("ERROR WHILE SEEDING", e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
