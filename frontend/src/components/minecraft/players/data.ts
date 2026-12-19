// Tipos y listas de la pestaña Jugadores

export interface PlayerRow {
  name: string;
  uuid: string | null;
  online: boolean;
  since: number | null;
  ip: string | null;
  op: number | null;
  whitelisted: boolean;
  banned: { reason: string | null; source: string | null; created: string | null; expires: string | null } | null;
  lastSeen: string | null;
  group: string | null;
  bedrock: boolean;
}

export interface Snapshot {
  players: PlayerRow[];
  whitelistEnabled: boolean;
  enforceWhitelist: boolean;
  onlineMode: boolean;
  maxPlayers: number;
  ipBans: { ip: string; reason?: string; created?: string; source?: string }[];
  luckperms: boolean;
  spark: boolean;
  graves: boolean;
  gravesSupported: boolean;
  online: boolean;
}

export interface Detail {
  uuid: string;
  stats: {
    playTimeTicks: number; deaths: number; mobKills: number; playerKills: number; jumps: number;
    distanceCm: number; blocksMined: number; itemsCrafted: number; damageDealt: number; damageTaken: number;
    timeSinceDeathTicks: number | null; sleptTimes: number; fishCaught: number; tradedWithVillager: number;
  } | null;
  data: {
    savedAt: string | null; dimension: string | null; pos: [number, number, number] | null;
    gamemode: string | null; health: number | null; food: number | null; xpLevel: number | null; inventoryCount: number | null;
  } | null;
}

export const GAMEMODES: { id: string; label: string; icon: string; help: string }[] = [
  { id: "survival", label: "Supervivencia", icon: "⛏️", help: "Juego normal: vida, hambre y recolectar" },
  { id: "creative", label: "Creativo", icon: "🧱", help: "Bloques infinitos, vuela y no muere" },
  { id: "adventure", label: "Aventura", icon: "🗺️", help: "No puede romper ni poner bloques (mapas)" },
  { id: "spectator", label: "Espectador", icon: "👻", help: "Invisible, atraviesa paredes, solo mira" },
];

export const DIMENSIONS: { id: string; label: string }[] = [
  { id: "minecraft:overworld", label: "Mundo normal" },
  { id: "minecraft:the_nether", label: "Nether" },
  { id: "minecraft:the_end", label: "End" },
];

export const EFFECTS: { id: string; label: string }[] = [
  { id: "speed", label: "Velocidad" }, { id: "haste", label: "Prisa minera" },
  { id: "strength", label: "Fuerza" }, { id: "jump_boost", label: "Salto" },
  { id: "regeneration", label: "Regeneración" }, { id: "resistance", label: "Resistencia" },
  { id: "fire_resistance", label: "Resistencia al fuego" }, { id: "water_breathing", label: "Respiración acuática" },
  { id: "invisibility", label: "Invisibilidad" }, { id: "night_vision", label: "Visión nocturna" },
  { id: "absorption", label: "Absorción" }, { id: "saturation", label: "Saturación" },
  { id: "slow_falling", label: "Caída lenta" }, { id: "luck", label: "Suerte" },
  { id: "glowing", label: "Brillo (se ve a través de paredes)" }, { id: "levitation", label: "Levitación" },
  { id: "slowness", label: "Lentitud" }, { id: "blindness", label: "Ceguera" },
  { id: "nausea", label: "Náusea" }, { id: "poison", label: "Veneno" }, { id: "weakness", label: "Debilidad" },
];

export const ITEMS: string[] = [
  "diamond", "iron_ingot", "gold_ingot", "netherite_ingot", "emerald", "coal", "redstone", "lapis_lazuli",
  "diamond_sword", "diamond_pickaxe", "diamond_axe", "diamond_shovel", "netherite_sword", "netherite_pickaxe",
  "bow", "arrow", "crossbow", "trident", "shield", "elytra", "firework_rocket", "totem_of_undying",
  "diamond_helmet", "diamond_chestplate", "diamond_leggings", "diamond_boots",
  "golden_apple", "enchanted_golden_apple", "cooked_beef", "bread", "golden_carrot",
  "oak_log", "oak_planks", "cobblestone", "stone", "glass", "torch", "crafting_table", "furnace", "chest",
  "ender_pearl", "ender_eye", "experience_bottle", "name_tag", "saddle", "lead", "bucket", "water_bucket",
  "lava_bucket", "tnt", "obsidian", "flint_and_steel", "shulker_box", "beacon", "anvil", "enchanting_table",
  "bookshelf", "spawner", "command_block",
];

export const GAMEMODE_LABEL: Record<string, string> = Object.fromEntries(GAMEMODES.map((g) => [g.id, g.label]));
export const DIM_LABEL: Record<string, string> = Object.fromEntries(DIMENSIONS.map((d) => [d.id, d.label]));

export const ago = (iso: string | number | null): string => {
  if (!iso) return "nunca";
  const ms = Date.now() - (typeof iso === "number" ? iso : new Date(iso).getTime());
  const m = Math.round(ms / 60000);
  if (m < 1) return "recién";
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d < 30) return `hace ${d} día${d === 1 ? "" : "s"}`;
  const mo = Math.round(d / 30);
  return `hace ${mo} mes${mo === 1 ? "" : "es"}`;
};

export const hours = (ticks: number) => {
  const h = ticks / 20 / 3600;
  return h < 1 ? `${Math.round(h * 60)} min` : `${h < 10 ? h.toFixed(1) : Math.round(h)} h`;
};

export const pingClass = (ms: number) => (ms < 80 ? "good" : ms < 180 ? "ok" : "bad");
