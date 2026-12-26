import { dishes, restaurants, allergens } from "./commerce.js";
import { interpret } from "./planner.js";

const names = [
  ...new Set(dishes.map((d) => d.name.split(" (")[0].toLowerCase())),
].sort((a, b) => b.length - a.length);
const words = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const count = (s) => words[s] || Number(s);
export async function converse({
  text,
  state,
  profile,
  tool,
  onUsage,
  acknowledgeUnverifiedAllergies = false,
}) {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/biryanis/g, "biryani");
  const say = (kind, message, extra = {}) => ({ kind, message, ...extra });
  const customAllergies = profile.other_allergies || [];
  async function preview() {
    const p = await tool("preview_order", {});
    state.confirm = p.confirmation_id;
    const allergyMeta = p.requires_allergy_acknowledgement
      ? {
          requires_allergy_acknowledgement: true,
          unverified_allergies: p.unverified_allergies,
          allergy_warning: p.allergy_warning,
        }
      : {};
    return say(
      "preview",
      p.items.map((d) => d.quantity + " × " + d.name).join(", ") +
        " comes to ₹" +
        p.total +
        ". " +
        (p.requires_extra_confirmation
          ? "Orders above ₹2,000 need two confirmations. "
          : "") +
        (p.allergy_warning
          ? "Warning: " +
            p.allergy_warning +
            ' Check the acknowledgement box or reply "yes, I acknowledge" to place this order.'
          : "Place this order?"),
      allergyMeta,
    );
  }
  const answer = t
    .replace(/[,!\.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const acknowledgedByText =
    /^(?:(?:yes|yep|yeah)(?: please)? )?(?:i )?(?:acknowledge|understand)(?: (?:the warning|custom allergies|and place (?:it|(?:this|the) order)))?(?: please)?$/.test(
      answer,
    );
  const approves =
    acknowledgedByText ||
    /^(?:(?:yes|yep|yeah)(?: please)?(?: (?:go ahead|place (?:it|(?:this|the) order)|confirm))?|confirm|place it|go ahead)(?: please)?$/.test(
      answer,
    );
  if (approves) {
    if (!state.confirm)
      return say("clarify", "Which dish would you like to order?");
    const acknowledged = acknowledgeUnverifiedAllergies || acknowledgedByText;
    if (customAllergies.length && !acknowledged) {
      const warning =
        "Custom allergies (" +
        customAllergies.join(", ") +
        ") are checked against dish names and any available ingredient data, but cannot be fully verified.";
      return say(
        "preview",
        "Warning: " +
          warning +
          ' Please check the acknowledgement box or reply "yes, I acknowledge" before I place this order.',
        {
          requires_allergy_acknowledgement: true,
          unverified_allergies: customAllergies,
          allergy_warning: warning,
        },
      );
    }
    let r;
    try {
      r = await tool("place_order", {
        confirmation_id: state.confirm,
        ...(acknowledged ? { acknowledge_unverified_allergies: true } : {}),
      });
    } catch (e) {
      if (!/Preview missing, stale or expired/.test(e.message)) throw e;
      return preview();
    }
    if (r.requires_extra_confirmation) {
      state.confirm = r.confirmation_id;
      return say(
        "reconfirm",
        "Please confirm again. Place this ₹" + r.total + " order?",
      );
    }
    state.confirm = null;
    state.filters = {};
    state.order = r.order.order_id;
    return {
      ...say(
        "placed",
        "Your order is placed. You can track it here.",
      ),
      order_id: state.order,
    };
  }
  state.confirm = null;
  if (
    /^(no|no thanks|no thank you|stop|never mind|(?:no )?(?:don't|do not) (?:order|place (?:it|this order)))$/.test(
      answer,
    )
  )
    return say("paused", "Checkout paused. Your cart is saved.");
  if (/\b(track|status|cancel)\b/.test(t)) {
    if (!state.order)
      return say("clarify", "Which order ID would you like to look up?");
    const r = await tool(
      t.includes("cancel") ? "cancel_order" : "track_order",
      { order_id: state.order },
    );
    const statusText = r.status.replaceAll("_", " ").toLowerCase();
    return say(
      "status",
      "Order status: " + statusText[0].toUpperCase() + statusText.slice(1),
    );
  }
  const cart = await tool("view_cart", {});
  if (/^(checkout|preview|show cart|view cart|place order)$/.test(t))
    return cart.items.length
      ? preview()
      : say("clarify", "What would you like to add first?");
  const edit = answer.match(
    /^(?:(?:yes|no)(?: but)? )?(?:please )?(?:make it|change (?:it|that) to)\s+(\d+|one|two|three|four|five)(?: please)?$/,
  );
  const plan = await interpret(text,onUsage,cart.items);
  if(plan.question)return say("clarify",plan.question);
  if(plan.target_id&&!cart.items.some(d=>d.id===plan.target_id))return say("clarify","Which cart item would you like to change?");
  const swap = plan.edit==="swap" || /\bswap|replace|less spicy\b/.test(t);
  const target =
    cart.items.find(d=>d.id===plan.target_id)||cart.items.find((d) => t.includes(d.name.split(" ")[0].toLowerCase())) ||
    cart.items.at(-1);
  const f = { ...(cart.items.length ? state.filters : {}) };
  const totalCap = Math.min(profile.budget, f.max_total ?? Infinity);
  if (edit || ["set_quantity","add_quantity"].includes(plan.edit)) {
    const amount=edit?count(edit[1]):plan.quantity;
    if(!amount)return say("clarify","How many portions would you like?");
    if (!target)
      return say("clarify", "Which dish would you like to change?");
    await tool("add_to_cart", {
      dish_id: target.id,
      mode: plan.edit==="add_quantity"&&!edit?"add":"set",
      quantity: amount,
      max_total: totalCap,
    });
    return preview();
  }
  if (swap && !target)
    return say("clarify", "Which dish would you like to replace?");
  const requested = t.match(
    /(?:under|below|within|budget(?: of)?|up to)\s*(?:rs\.?|₹)?\s*([\d,]+)/,
  );
  const limit = requested
    ? Number(requested[1].replaceAll(",", "")) -
      Number(/^(under|below)/.test(requested[0]))
    : totalCap;
  const budget = Math.min(limit, totalCap, plan.max_total ?? Infinity);
  const quantity = swap
    ? target.quantity
    : count(
        t
          .match(
            /(?:order|get|add)\s+(\d+|two|three|four)\b|\bfor (two|three|four|\d+)\b/,
          )
          ?.slice(1)
          .find(Boolean) ||
          plan.quantity ||
          1,
      );
  const remainder =
    budget - cart.total + (swap ? target.price * target.quantity : 0);
  const filter = { max_price: Math.max(0, Math.floor(remainder / quantity)) };
  if (target) filter.restaurant_id = target.restaurant_id;
  const named = restaurants.find((r) => t.includes(r.name.toLowerCase()));
  if (named) filter.restaurant_id = named.id;
  else if (/\bfrom\s+[a-z][\w ]+\d+/.test(t))
    return say(
      "unavailable",
      "I couldn’t find that restaurant. Which other restaurant would you like?",
    );
  const cuisine = [...new Set(restaurants.map((r) => r.cuisine))].find((c) =>
    t.includes(c.toLowerCase().replace(/s$/, "")),
  );
  if (cuisine || plan.cuisine) filter.cuisine = cuisine || plan.cuisine;
  const query =
    names.find((n) => t.includes(n)) ||
    [
      "chicken biryani",
      "prawn",
      "paneer",
      "salad",
      "biryani",
      "dosa",
      "noodles",
      "rice",
    ].find((n) => t.includes(n));
  if ((query || plan.dish) && !swap) filter.query = query || plan.dish;
  if (plan.min_spice) filter.min_spice = plan.min_spice;
  if (plan.max_spice) filter.max_spice = plan.max_spice;
  if (/not spicy|non.spicy|mild/.test(t)) filter.max_spice = 2;
  else if (/spicy/.test(t) && !swap) filter.min_spice = 4;
  if (/\blight\b/.test(t) && !filter.cuisine) filter.cuisine = "Healthy";
  if (swap && t.includes("less spicy"))
    filter.max_spice = target.spice_level - 1;
  if (swap && /\b(?:with|for) /.test(t)) {
    const after = t.split(/\b(?:with|for) /).at(-1);
    const replacement = names.find((n) => after.includes(n));
    if (replacement) filter.query = replacement;
  }
  const minutes = t.match(/(\d+)\s*(?:minutes?|mins?)/);
  const etaCap = Math.min(
    minutes ? Number(minutes[1]) : Infinity,
    plan.max_eta ?? Infinity,
    f.max_eta ?? Infinity,
  );
  if (Number.isFinite(etaCap)) filter.max_eta = etaCap;
  const diet = /\bjain\b/.test(t)
    ? "jain"
    : /vegetarian|\bveg\b/.test(t)
      ? "veg"
      : f.diet || plan.diet;
  if (diet) filter.diet = diet;
  filter.allergens = [
    ...new Set([
      ...(f.allergens || []),
      ...(plan.allergens || []),
      ...allergens.filter((a) =>
        new RegExp(
          "(?:no|without|avoid|allergic to)\\s+" +
            a.replace("_", "[ _-]") +
            "s?\\b|" +
            a.replace("_", "[ _-]") +
            "[ -]free",
        ).test(t),
      ),
    ]),
  ];
  if (
    !swap &&
    !filter.query &&
    !filter.cuisine &&
    !named &&
    !requested &&
    !diet &&
    !minutes &&
    !/spicy|lunch|dinner|breakfast|recommend|surprise me/.test(t)
  )
    return say("clarify", "What dish or cuisine are you in the mood for?");
  const found = await tool("search_restaurants", filter);
  const candidates = found.restaurants
    .flatMap((r) => r.matches)
    .filter((d) => !swap || d.id !== target.id);
  const pick = candidates.sort(
    (a, b) => b.rating - a.rating || a.price - b.price,
  )[0];
  if (!pick)
    return say(
      "unavailable",
      "No matching dish fits your city, food preferences and remaining ₹" +
        Math.max(0, remainder) +
        " budget. " +
        (quantity > 1
          ? "Would you like fewer portions?"
          : "Would you like another dish?"),
    );
  await tool("add_to_cart", {
    dish_id: pick.id,
    quantity,
    max_total: budget,
    ...(swap ? { replace_dish_id: target.id } : {}),
  });
  state.filters = {
    max_total: budget,
    diet,
    allergens: filter.allergens,
    max_eta: filter.max_eta,
  };
  return preview();
}
