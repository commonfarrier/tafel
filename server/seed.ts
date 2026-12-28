import { sql } from "./db";
import { cleanLayout, cleanMenu, cleanProfile, DEFAULT_HOURS } from "./domain";

const I = (name: string, text: string, price: number, contains = "", look?: string, alcohol = false) => ({ name, text, price, contains, look, alcohol });
export const STARTER_MENU = [
  { name: "Starters", items: [I("Seed loaf", "Warm, with farm butter and salt", 65, "wheat, dairy"), I("Soup of the day", "Ask your waiter", 85, "ask your waiter")] },
  { name: "Mains", items: [I("Sirloin", "Chimichurri, charred onion", 245), I("Line fish", "Lemon, fennel, new potatoes", 238, "fish, dairy", "fish")] },
  { name: "Desserts", items: [I("Milk tart", "Cinnamon, short crust", 82, "wheat, egg, dairy")] },
  { name: "Drinks", items: [I("Rooibos spritz", "Orange, soda, no alcohol", 58), I("Flat white", "Double shot", 42, "dairy")] },
];
const MARULA = {
  profile: { name: "Marula", line: "Fire, sea and garden, under one tree", about: "A small dining room built around a living marula tree. Dinner is cooked over coals in the open kitchen, and the window tables catch the last of the sun.", address: "Demo restaurant", hours: DEFAULT_HOURS },
  layout: { room: { w: 11, d: 13, h: 4 }, tree: true, plants: 3, tables: [
    { id: 1, x: -3.4, z: 3.9, rot: -35, seats: 2 }, { id: 2, x: -3.5, z: 0.1, rot: -75, seats: 2 }, { id: 3, x: -3.4, z: -3.7, rot: -18, seats: 4 }, { id: 4, x: 3.4, z: -3.6, rot: 18, seats: 4 }, { id: 5, x: 3.6, z: 0.1, rot: 75, seats: 2 }, { id: 6, x: 3.1, z: 3.9, rot: 35, seats: 6, shape: "rect" } ] },
  menu: [
    { name: "Starters", items: [I("Seed loaf", "Warm, with farm butter and salt", 65, "wheat, dairy"), I("Charred mielie", "Smoked butter, chilli, lime", 98, "dairy"), I("Butternut soup", "Brown butter, toasted seeds", 92, "dairy"), I("West Coast mussels", "White wine, garlic, parsley", 128, "shellfish, alcohol, dairy")] },
    { name: "Mains", items: [I("Braaied sirloin", "Chimichurri, charred onion", 245), I("Kingklip", "Lemon, fennel, new potatoes", 238, "fish, dairy"), I("Lamb potjie", "Slow-cooked over coals", 225, "", "potjie"), I("Mushroom risotto", "Parmesan, thyme", 178, "dairy, alcohol")] },
    { name: "Desserts", items: [I("Malva pudding", "Hot, with vanilla custard", 95, "wheat, egg, dairy"), I("Milk tart", "Cinnamon, short crust", 82, "wheat, egg, dairy"), I("Marula ice cream", "Three scoops, honeycomb", 78, "dairy, egg")] },
    { name: "Drinks", items: [I("Chenin blanc", "Glass, Swartland style", 75, "alcohol, sulphites", "white", true), I("Pinotage", "Glass, dark fruit and smoke", 82, "alcohol, sulphites", "red", true), I("Rooibos spritz", "Orange, soda, no alcohol", 58), I("Flat white", "Double shot", 42, "dairy")] } ],
};
const KELP = {
  profile: { name: "Kelp & Salt", line: "Seafood on the harbour wall", about: "White tile, blue booths and whatever came off the boats this morning. Lunch runs long here, and the bar opens onto the water.", address: "Demo restaurant", hours: [["11:00", "17:00"], ["11:00", "22:00"], ["11:00", "22:00"], ["11:00", "22:00"], ["11:00", "22:00"], ["11:00", "23:00"], ["11:00", "23:00"]] },
  layout: { room: { w: 14, d: 10, h: 3.8 }, floor: "tile", lamps: "globe", mood: "sunset", plants: 5, walls: { left: "windows", right: "windows", back: "bar", front: "door" },
    colors: { wall: "#dfe9e6", dado: "#2f6f86", floor: "#c9d6d2", chair: "#1f5673", chair2: "#e9b44c", table: "#f4efe6", accent: "#5fc7d6", wood: "#b98a5a" },
    tables: [ { id: 1, shape: "booth", x: -5.4, z: 2.6, rot: -90, seats: 4 }, { id: 2, shape: "booth", x: -5.4, z: 0, rot: -90, seats: 4 }, { id: 3, shape: "booth", x: -5.4, z: -2.6, rot: -90, seats: 4 }, { id: 4, shape: "rect", x: -1.6, z: 1.6, rot: 0, seats: 6 }, { id: 5, x: 1.3, z: -1.4, seats: 2 }, { id: 6, x: 1.4, z: 2.6, rot: 20, seats: 3 }, { id: 7, shape: "square", x: 4.9, z: 2.6, rot: 45, seats: 4 }, { id: 8, shape: "square", x: 4.9, z: -1.2, rot: 45, seats: 4 } ] },
  menu: [
    { name: "From the sea", items: [I("Oysters", "Six, with lemon and pepper", 165, "shellfish"), I("Grilled prawns", "Peri-peri, garlic butter", 195, "shellfish, dairy"), I("Beer-battered hake", "Hand-cut chips, tartare", 158, "fish, wheat, egg, alcohol"), I("Seared tuna", "Sesame, soy, cucumber", 218, "fish, soy, sesame, wheat")] },
    { name: "From the land", items: [I("Harbour burger", "Cheddar, pickles, brioche", 148, "wheat, dairy, egg"), I("Garden salad", "Avocado, seeds, citrus", 112), I("Tomato flatbread", "Basil, mozzarella", 126, "wheat, dairy")] },
    { name: "Sweet", kind: "dessert", items: [I("Lemon tart", "Burnt meringue", 88, "wheat, egg, dairy"), I("Granadilla sorbet", "Three scoops", 72)] },
    { name: "Drinks", items: [I("Sauvignon blanc", "Glass, cool and grassy", 78, "alcohol, sulphites", "white", true), I("Harbour lager", "500 ml draught", 62, "alcohol, wheat", "beer", true), I("Fresh lemonade", "Mint, ice", 48)] } ],
};
export async function seed() {
  for (const [slug, r] of [["marula", MARULA], ["kelp-and-salt", KELP]] as const)
    await sql`insert into restaurants (slug, demo, profile, layout, menu) values (${slug}, true, ${cleanProfile(r.profile)}, ${cleanLayout(r.layout)}, ${cleanMenu(r.menu)}) on conflict (slug) do nothing`;
}
