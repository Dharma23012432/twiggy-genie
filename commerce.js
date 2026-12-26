import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { z } from "zod";

try {
  process.loadEnvFile(fileURLToPath(new URL(".env", import.meta.url)));
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}

const dataset = (name) =>
  JSON.parse(
    readFileSync(new URL("./data/" + name + ".json", import.meta.url)),
  );
export const restaurants = dataset("restaurants");
export const dishes = dataset("dishes");
const byDish = new Map(dishes.map((d) => [d.id, d]));
const byRestaurant = new Map(restaurants.map((r) => [r.id, r]));
export const cities = [...new Set(restaurants.map((r) => r.city))];
export const diets = ["veg", "jain", "eggetarian", "nonveg"];
export const allergens = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "egg",
  "soy",
  "shellfish",
];
export const profileSchema = z
  .object({
    city: z.enum(cities),
    diet: z.enum(diets),
    allergens: z.array(z.enum(allergens)).default([]),
    other_allergies: z
      .array(z.string().trim().min(1).max(60))
      .max(20)
      .default([])
      .transform((list) => [...new Set(list.map((s) => s.toLowerCase()))]),
    address: z.string().max(300).default(""),
    budget: z.number().int().positive().default(500),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine(
    (p) => (p.lat == null) === (p.lng == null),
    "Supply both coordinates",
  );
export const centers = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
  Hyderabad: [17.385, 78.4867],
};
export const usePg = Boolean(
  process.env.DATABASE_URL && process.env.DB_PATH !== ":memory:",
);
export const pool = usePg
  ? new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      ssl: { rejectUnauthorized: false },
    })
  : null;
const file = process.env.DB_PATH || "var/twiggy.sqlite";
if (!usePg && file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
export const db = usePg ? null : new DatabaseSync(file);
if (!usePg) {
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL,cart TEXT DEFAULT '[]',chat TEXT DEFAULT '{}',preview TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),expires INTEGER);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),created INTEGER,cart TEXT,cancelled INTEGER DEFAULT 0);`);
}
export async function initDb() {
  if (!usePg) return;
  await pool.query(`
CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL,cart TEXT NOT NULL DEFAULT '[]',chat TEXT NOT NULL DEFAULT '{}',preview TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,cart TEXT NOT NULL,cancelled INTEGER NOT NULL DEFAULT 0);`);
}
export async function row(uid) {
  if (usePg) {
    const r = await pool.query("SELECT * FROM users WHERE id=$1", [uid]);
    return r.rows[0];
  }
  return db.prepare("SELECT * FROM users WHERE id=?").get(uid);
}
export async function getUserByEmail(email) {
  if (usePg) {
    const r = await pool.query("SELECT * FROM users WHERE email=$1", [email]);
    return r.rows[0];
  }
  return db.prepare("SELECT * FROM users WHERE email=?").get(email);
}
export async function createUser(profile) {
  if (usePg) {
    const r = await pool.query(
      "INSERT INTO users(profile) VALUES($1) RETURNING id",
      [JSON.stringify(profile)],
    );
    return Number(r.rows[0].id);
  }
  return Number(
    db
      .prepare("INSERT INTO users(profile) VALUES(?)")
      .run(JSON.stringify(profile)).lastInsertRowid,
  );
}
export async function createAccount(email, passwordHash, profile) {
  if (usePg) {
    const r = await pool.query(
      "INSERT INTO users(email,password,profile) VALUES($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id",
      [email, passwordHash, JSON.stringify(profile)],
    );
    return r.rows[0] ? Number(r.rows[0].id) : null;
  }
  const inserted = db
    .prepare(
      "INSERT OR IGNORE INTO users(email,password,profile) VALUES(?,?,?)",
    )
    .run(email, passwordHash, JSON.stringify(profile));
  return inserted.changes ? Number(inserted.lastInsertRowid) : null;
}
export async function setProfile(uid, profile) {
  if (usePg) {
    await pool.query(
      "UPDATE users SET profile=$1,cart='[]',preview=NULL,chat='{}' WHERE id=$2",
      [JSON.stringify(profile), uid],
    );
    return;
  }
  db.prepare(
    "UPDATE users SET profile=?,cart='[]',preview=NULL,chat='{}' WHERE id=?",
  ).run(JSON.stringify(profile), uid);
}
export async function setChat(uid, state) {
  if (usePg) {
    await pool.query("UPDATE users SET chat=$1 WHERE id=$2", [
      JSON.stringify(state),
      uid,
    ]);
    return;
  }
  db.prepare("UPDATE users SET chat=? WHERE id=?").run(
    JSON.stringify(state),
    uid,
  );
}
export async function clearPreviewIfMatch(uid, confirmationId) {
  if (usePg) {
    await pool.query(
      "UPDATE users SET preview=NULL WHERE id=$1 AND preview IS NOT NULL AND (preview::jsonb)->>'confirmation_id'=$2",
      [uid, confirmationId],
    );
    return;
  }
  db.prepare(
    "UPDATE users SET preview=NULL WHERE id=? AND json_extract(preview,'$.confirmation_id')=?",
  ).run(uid, confirmationId);
}
export async function clearPreviewAndConfirm(uid) {
  if (usePg) {
    await pool.query(
      "UPDATE users SET chat=((chat::jsonb)-'confirm')::text,preview=NULL WHERE id=$1",
      [uid],
    );
    return;
  }
  db.prepare(
    "UPDATE users SET chat=json_remove(chat,'$.confirm'),preview=NULL WHERE id=?",
  ).run(uid);
}
export const opaque = () => randomBytes(24).toString("base64url");
const digest = (token) => createHash("sha256").update(token).digest("hex");
export async function issue(uid) {
  const token = opaque();
  const expires = Date.now() + 7 * 86400000;
  if (usePg) {
    await pool.query(
      "INSERT INTO sessions(token,uid,expires) VALUES($1,$2,$3)",
      [digest(token), uid, expires],
    );
  } else {
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
      digest(token),
      uid,
      expires,
    );
  }
  return { token };
}
export async function identify(token) {
  if (usePg) {
    const r = await pool.query(
      "SELECT uid FROM sessions WHERE token=$1 AND expires>$2",
      [digest(token), Date.now()],
    );
    return r.rows[0] ? Number(r.rows[0].uid) : undefined;
  }
  return db
    .prepare("SELECT uid FROM sessions WHERE token=? AND expires>?")
    .get(digest(token), Date.now())?.uid;
}
export function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
function check(test, message) {
  if (!test) throw Error(message);
}
export function eta(r, p, prep) {
  const [lat, lng] = p.lat == null ? centers[p.city] : [p.lat, p.lng];
  const rad = Math.PI / 180;
  const h =
    Math.sin(((r.lat - lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) *
      Math.cos(r.lat * rad) *
      Math.sin(((r.lng - lng) * rad) / 2) ** 2;
  return (
    prep +
    Math.ceil((2 * 6371 * Math.asin(Math.sqrt(Math.min(1, h))) * 60) / 24)
  );
}
const clue = {
  egg: /\begg\b/i,
  shellfish: /prawn|shrimp|crab/i,
  dairy: /paneer|rasmalai/i,
  peanut: /peanut/i,
};
export function matchesCustomAllergy(d, term) {
  const norm = (s) => String(s || "").toLowerCase().replaceAll("_", " ").trim();
  const needle = norm(term);
  if (!needle) return false;
  const ingredients = Array.isArray(d.ingredients)
    ? d.ingredients.join(" ")
    : d.ingredients || "";
  const haystack = [d.name, ingredients, ...(d.allergens || [])]
    .map(norm)
    .join(" ");
  return haystack.includes(needle);
}
export function safe(d, p) {
  const veg = d.veg_type === "veg";
  return (
    (p.diet === "nonveg" ||
      veg ||
      (p.diet === "eggetarian" && d.veg_type === "egg")) &&
    (p.diet !== "jain" || d.jain_friendly) &&
    !p.allergens.some((a) => d.allergens.includes(a) || clue[a]?.test(d.name)) &&
    !(p.other_allergies || []).some((a) => matchesCustomAllergy(d, a))
  );
}
function customAllergyWarning(list) {
  if (!list?.length) return null;
  return (
    "Custom allergies (" +
    list.join(", ") +
    ") are checked against dish names and any available ingredient data, but cannot be fully verified."
  );
}
const number = z.number().nonnegative();
const filters = {
  query: z.string().max(150).optional(),
  cuisine: z.string().optional(),
  diet: z.enum(diets).optional(),
  allergens: z.array(z.enum(allergens)).optional(),
  max_price: number.optional(),
  min_rating: number.max(5).optional(),
  max_eta: number.optional(),
  min_spice: number.max(5).optional(),
  max_spice: number.max(5).optional(),
  restaurant_id: z.string().optional(),
};
const dishSchema = z.object({
  id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  price: number,
  eta_minutes: number,
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: number,
  allergens: z.array(z.string()),
  rating: number,
  prep_minutes: number,
});
const restaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: number,
  is_open: z.boolean(),
});
const cartSchema = z.object({
  items: z.array(dishSchema.extend({ quantity: number })),
  total: number,
});
const orderSchema = z.object({
  order_id: z.string(),
  status: z.string(),
  cart: cartSchema,
  created_at: number,
});
const quantity = z.number().int().min(1).max(100);
export const specs = {
  search_restaurants: [
    "Find open restaurants and matching safe dishes in your city.",
    filters,
    {
      restaurants: z.array(
        restaurantSchema.extend({ matches: z.array(dishSchema) }),
      ),
    },
  ],
  get_menu: [
    "Read a profile-filtered menu.",
    { ...filters, restaurant_id: z.string() },
    { restaurant: restaurantSchema, dishes: z.array(dishSchema) },
  ],
  add_to_cart: [
    "Add a quantity, set an absolute quantity (zero removes), or replace a dish atomically.",
    {
      dish_id: z.string(),
      quantity: quantity.default(1).or(z.literal(0)),
      mode: z.enum(["add", "set"]).default("add"),
      replace_dish_id: z.string().optional(),
      max_total: number.optional(),
    },
    cartSchema.shape,
  ],
  view_cart: ["Read your current cart.", {}, cartSchema.shape],
  preview_order: [
    "Review the current cart. Show total and ask for consent before placing.",
    {},
    {
      ...cartSchema.shape,
      confirmation_id: z.string(),
      expires_at: number,
      requires_extra_confirmation: z.boolean(),
      requires_allergy_acknowledgement: z.boolean().optional(),
      unverified_allergies: z.array(z.string()).optional(),
      allergy_warning: z.string().optional(),
    },
  ],
  place_order: [
    "After explicit consent submit the preview ID. For a high total the first call returns a new challenge. Ask the user again before submitting it.",
    {
      confirmation_id: z.string().min(1),
      acknowledge_unverified_allergies: z.boolean().optional(),
    },
    {
      order: orderSchema.optional(),
      requires_extra_confirmation: z.boolean(),
      confirmation_id: z.string().optional(),
      total: number,
    },
  ],
  track_order: [
    "Get the current status of your order.",
    { order_id: z.string() },
    orderSchema.shape,
  ],
  cancel_order: [
    "Cancel a placed or accepted order.",
    { order_id: z.string() },
    orderSchema.shape,
  ],
};
function publicRestaurant({ id, name, city, cuisine, rating, is_open }) {
  return { id, name, city, cuisine, rating, is_open };
}
function menu(r, p, f) {
  return dishes
    .filter(
      (d) =>
        d.restaurant_id === r.id &&
        safe(d, p) &&
        safe(d, { diet: f.diet || "nonveg", allergens: f.allergens || [] }),
    )
    .map((d) => ({ ...d, eta_minutes: eta(r, p, d.prep_minutes) }))
    .filter(
      (d) =>
        d.price <= (f.max_price ?? Infinity) &&
        d.eta_minutes <= (f.max_eta ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 0) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        (!f.query ||
          d.name.toLowerCase().includes(f.query.toLowerCase()) ||
          r.name.toLowerCase() === f.query.toLowerCase() ||
          r.cuisine.toLowerCase() === f.query.toLowerCase()),
    )
    .sort((a, b) => b.rating - a.rating || a.price - b.price);
}
const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
function formatOrderRow(id, o) {
  const created = Number(o.created);
  return {
    order_id: id,
    created_at: created,
    cart: JSON.parse(o.cart),
    status: Number(o.cancelled)
      ? "CANCELLED"
      : stages[Math.min(4, Math.floor((Date.now() - created) / 15000))],
  };
}
export async function order(uid, id, client = null) {
  let o;
  if (usePg) {
    const r = await (client || pool).query(
      "SELECT * FROM orders WHERE uid=$1 AND id=$2",
      [uid, id],
    );
    o = r.rows[0];
  } else {
    o = db.prepare("SELECT * FROM orders WHERE uid=? AND id=?").get(uid, id);
  }
  check(o, "Order not found");
  return formatOrderRow(id, o);
}
export async function run(uid, name, args) {
  check(Object.hasOwn(specs, name), "Unknown tool");
  const f = z.object(specs[name][1]).strict().parse(args);
  async function exec(tx) {
    const u = usePg
      ? (
          await tx.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [uid])
        ).rows[0]
      : db.prepare("SELECT * FROM users WHERE id=?").get(uid);
    const p = JSON.parse(u.profile);
    const lines = JSON.parse(u.cart);
    function cart() {
      const items = lines.map((l) => {
        const d = byDish.get(l.id);
        return {
          ...d,
          quantity: l.q,
          eta_minutes: eta(
            byRestaurant.get(d.restaurant_id),
            p,
            d.prep_minutes,
          ),
        };
      });
      return {
        items,
        total: items.reduce((s, d) => s + d.price * d.quantity, 0),
      };
    }
    function eligible(d) {
      check(d, "Unknown dish");
      const r = byRestaurant.get(d.restaurant_id);
      check(
        r.city === p.city && r.is_open,
        "Restaurant closed or outside your city",
      );
      check(safe(d, p), "Dish conflicts with diet or allergens");
    }
    if (name === "search_restaurants") {
      const hits = restaurants
        .filter(
          (r) =>
            r.city === p.city &&
            r.is_open &&
            (!f.restaurant_id || r.id === f.restaurant_id) &&
            (!f.cuisine ||
              r.cuisine.toLowerCase() === f.cuisine.toLowerCase()) &&
            r.rating >= (f.min_rating ?? 0),
        )
        .map((r) => ({
          ...publicRestaurant(r),
          matches: menu(r, p, f).slice(0, 5),
        }))
        .filter((r) => r.matches.length);
      return { restaurants: hits.sort((a, b) => b.rating - a.rating) };
    }
    if (name === "get_menu") {
      const r = byRestaurant.get(f.restaurant_id);
      check(r && r.city === p.city, "Restaurant not found in your city");
      return { restaurant: publicRestaurant(r), dishes: menu(r, p, f) };
    }
    if (name === "view_cart") return cart();
    if (name === "add_to_cart") {
      const d = byDish.get(f.dish_id);
      eligible(d);
      if (f.replace_dish_id) {
        const i = lines.findIndex((l) => l.id === f.replace_dish_id);
        check(i >= 0, "Original dish missing");
        lines.splice(i, 1);
      }
      check(
        lines.every((l) => byDish.get(l.id).restaurant_id === d.restaurant_id),
        "Choose items from one restaurant per order",
      );
      const i = lines.findIndex((l) => l.id === d.id);
      check(f.mode === "set" || f.quantity > 0, "Use set to remove an item");
      const q = f.quantity + (f.mode === "add" && i >= 0 ? lines[i].q : 0);
      check(q <= 100, "Quantity exceeds 100");
      if (i >= 0) lines.splice(i, 1);
      if (q) lines.push({ id: d.id, q });
      check(
        cart().total <= Math.min(p.budget, f.max_total ?? Infinity),
        "Total exceeds the budget. Update your profile budget to allow more.",
      );
      if (usePg) {
        await tx.query("UPDATE users SET cart=$1,preview=NULL WHERE id=$2", [
          JSON.stringify(lines),
          uid,
        ]);
      } else {
        db.prepare("UPDATE users SET cart=?,preview=NULL WHERE id=?").run(
          JSON.stringify(lines),
          uid,
        );
      }
      return cart();
    }
    if (name === "track_order") return order(uid, f.order_id, tx);
    if (name === "cancel_order") {
      check(
        ["PLACED", "ACCEPTED"].includes(
          (await order(uid, f.order_id, tx)).status,
        ),
        "Too late to cancel",
      );
      if (usePg) {
        await tx.query(
          "UPDATE orders SET cancelled=1 WHERE uid=$1 AND id=$2",
          [uid, f.order_id],
        );
      } else {
        db.prepare("UPDATE orders SET cancelled=1 WHERE uid=? AND id=?").run(
          uid,
          f.order_id,
        );
      }
      return order(uid, f.order_id, tx);
    }
    const c = cart();
    check(lines.length, "Cart is empty");
    lines.forEach((l) => eligible(byDish.get(l.id)));
    check(c.total <= p.budget, "Above profile budget");
    async function preview(second) {
      const v = {
        confirmation_id: opaque(),
        expires_at: Date.now() + 300000,
        second,
      };
      if (usePg) {
        await tx.query("UPDATE users SET preview=$1 WHERE id=$2", [
          JSON.stringify(v),
          uid,
        ]);
      } else {
        db.prepare("UPDATE users SET preview=? WHERE id=?").run(
          JSON.stringify(v),
          uid,
        );
      }
      return v;
    }
    if (name === "preview_order") {
      const { confirmation_id, expires_at } = await preview(false);
      const warning = customAllergyWarning(p.other_allergies);
      return {
        ...c,
        confirmation_id,
        expires_at,
        requires_extra_confirmation: c.total > 2000,
        ...(warning
          ? {
              requires_allergy_acknowledgement: true,
              unverified_allergies: p.other_allergies,
              allergy_warning: warning,
            }
          : {}),
      };
    }
    const v = u.preview ? JSON.parse(u.preview) : null;
    check(
      v && v.confirmation_id === f.confirmation_id && v.expires_at > Date.now(),
      "Preview missing, stale or expired",
    );
    if (p.other_allergies?.length) {
      check(
        f.acknowledge_unverified_allergies === true,
        customAllergyWarning(p.other_allergies) +
          " Please acknowledge this warning before placing your order.",
      );
    }
    if (c.total > 2000 && !v.second)
      return {
        requires_extra_confirmation: true,
        total: c.total,
        confirmation_id: (await preview(true)).confirmation_id,
      };
    const id = "TG-" + opaque().slice(0, 12);
    const created = Date.now();
    if (usePg) {
      await tx.query(
        "INSERT INTO orders(id,uid,created,cart) VALUES($1,$2,$3,$4)",
        [id, uid, created, JSON.stringify(c)],
      );
      await tx.query("UPDATE users SET cart='[]',preview=NULL WHERE id=$1", [
        uid,
      ]);
    } else {
      db.prepare(
        "INSERT INTO orders(id,uid,created,cart) VALUES(?,?,?,?)",
      ).run(id, uid, created, JSON.stringify(c));
      db.prepare("UPDATE users SET cart='[]',preview=NULL WHERE id=?").run(uid);
    }
    return {
      order: await order(uid, id, tx),
      total: c.total,
      requires_extra_confirmation: false,
    };
  }
  if (usePg) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await exec(client);
      await client.query("COMMIT");
      return result;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = await exec(null);
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
