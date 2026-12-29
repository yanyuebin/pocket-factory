export type Dir = 0 | 1 | 2 | 3; // 0=N 1=E 2=S 3=W
export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];
export const TPS = 60;

export type EntityType = 'belt' | 'inserter' | 'chest' | 'burner-drill' | 'furnace' | 'assembler';
export type ItemShape = 'ore' | 'plate' | 'part' | 'building';

export interface ItemDef {
  id: string;
  name: string;
  short: string;
  color: string;
  stack: number;
  shape: ItemShape;
  /** Fuel value in joules. */
  fuel?: number;
  place?: EntityType;
}

const ITEM_LIST: ItemDef[] = [
  { id: 'coal', name: '煤', short: '煤', color: '#1d1d1f', stack: 50, shape: 'ore', fuel: 4e6 },
  { id: 'stone', name: '石头', short: '石', color: '#a39274', stack: 50, shape: 'ore' },
  { id: 'iron-ore', name: '铁矿', short: '铁', color: '#6d8aa0', stack: 50, shape: 'ore' },
  { id: 'copper-ore', name: '铜矿', short: '铜', color: '#c8723d', stack: 50, shape: 'ore' },
  { id: 'iron-plate', name: '铁板', short: '铁板', color: '#c3cdd4', stack: 100, shape: 'plate' },
  { id: 'copper-plate', name: '铜板', short: '铜板', color: '#e8945a', stack: 100, shape: 'plate' },
  { id: 'stone-brick', name: '石砖', short: '砖', color: '#cdb48a', stack: 100, shape: 'plate' },
  { id: 'iron-gear', name: '齿轮', short: '齿', color: '#8f9ca6', stack: 100, shape: 'part' },
  { id: 'copper-cable', name: '铜线', short: '线', color: '#f4a464', stack: 200, shape: 'part' },
  { id: 'circuit', name: '电路板', short: '电', color: '#3fae4a', stack: 200, shape: 'part' },
  { id: 'belt', name: '传送带', short: '带', color: '#e6c13a', stack: 100, shape: 'building', place: 'belt' },
  { id: 'inserter', name: '机械臂', short: '臂', color: '#e0a030', stack: 50, shape: 'building', place: 'inserter' },
  { id: 'chest', name: '铁箱', short: '箱', color: '#8a8f95', stack: 50, shape: 'building', place: 'chest' },
  { id: 'burner-drill', name: '燃料采矿机', short: '钻', color: '#b08a3a', stack: 50, shape: 'building', place: 'burner-drill' },
  { id: 'furnace', name: '石炉', short: '炉', color: '#9b8366', stack: 50, shape: 'building', place: 'furnace' },
  { id: 'assembler', name: '组装机', short: '组', color: '#5f7fa8', stack: 50, shape: 'building', place: 'assembler' },
];

export const ITEMS: Record<string, ItemDef> = Object.fromEntries(ITEM_LIST.map((d) => [d.id, d]));

/** Resource codes stored in world tiles. Index = code. */
export const RESOURCE_ITEMS: readonly (string | null)[] = [null, 'iron-ore', 'copper-ore', 'coal', 'stone'];
export const RESOURCE_COLORS: readonly string[] = ['', '#4f6d84', '#a65a2c', '#141416', '#8c7c60'];

export interface EntityDef {
  type: EntityType;
  name: string;
  size: number;
  /** Whether this entity can be rotated meaningfully. */
  rotatable: boolean;
}

export const ENTITIES: Record<EntityType, EntityDef> = {
  belt: { type: 'belt', name: '传送带', size: 1, rotatable: true },
  inserter: { type: 'inserter', name: '机械臂', size: 1, rotatable: true },
  chest: { type: 'chest', name: '铁箱', size: 1, rotatable: false },
  'burner-drill': { type: 'burner-drill', name: '燃料采矿机', size: 2, rotatable: true },
  furnace: { type: 'furnace', name: '石炉', size: 2, rotatable: false },
  assembler: { type: 'assembler', name: '组装机', size: 3, rotatable: false },
};

export const BUILD_ORDER: EntityType[] = ['belt', 'inserter', 'burner-drill', 'furnace', 'chest', 'assembler'];

export interface Recipe {
  id: string;
  name: string;
  category: 'smelt' | 'craft';
  /** Seconds at crafting speed 1. */
  time: number;
  in: Record<string, number>;
  out: Record<string, number>;
}

const R = (id: string, name: string, category: Recipe['category'], time: number, inp: Record<string, number>, out: Record<string, number>): Recipe => ({ id, name, category, time, in: inp, out });

export const RECIPES: Record<string, Recipe> = Object.fromEntries(
  [
    R('iron-plate', '铁板', 'smelt', 3.2, { 'iron-ore': 1 }, { 'iron-plate': 1 }),
    R('copper-plate', '铜板', 'smelt', 3.2, { 'copper-ore': 1 }, { 'copper-plate': 1 }),
    R('stone-brick', '石砖', 'smelt', 3.2, { stone: 2 }, { 'stone-brick': 1 }),
    R('iron-gear', '齿轮', 'craft', 0.5, { 'iron-plate': 2 }, { 'iron-gear': 1 }),
    R('copper-cable', '铜线', 'craft', 0.5, { 'copper-plate': 1 }, { 'copper-cable': 2 }),
    R('circuit', '电路板', 'craft', 0.5, { 'iron-plate': 1, 'copper-cable': 3 }, { circuit: 1 }),
    R('belt', '传送带', 'craft', 0.5, { 'iron-gear': 1, 'iron-plate': 1 }, { belt: 2 }),
    R('inserter', '机械臂', 'craft', 0.5, { circuit: 1, 'iron-gear': 1, 'iron-plate': 1 }, { inserter: 1 }),
    R('chest', '铁箱', 'craft', 0.5, { 'iron-plate': 8 }, { chest: 1 }),
    R('furnace', '石炉', 'craft', 0.5, { stone: 5 }, { furnace: 1 }),
    R('burner-drill', '燃料采矿机', 'craft', 2, { 'iron-gear': 3, furnace: 1, 'iron-plate': 3 }, { 'burner-drill': 1 }),
    R('assembler', '组装机', 'craft', 0.5, { circuit: 3, 'iron-gear': 5, 'iron-plate': 9 }, { assembler: 1 }),
  ].map((r) => [r.id, r]),
);

export const SMELT_BY_INPUT: Record<string, Recipe> = Object.fromEntries(
  Object.values(RECIPES)
    .filter((r) => r.category === 'smelt')
    .map((r) => [Object.keys(r.in)[0], r]),
);

export const CRAFT_RECIPES: Recipe[] = Object.values(RECIPES).filter((r) => r.category === 'craft');

/** Hand-craft recipe producing a given item (used for recursive crafting). */
export const HAND_RECIPE_FOR: Record<string, Recipe> = Object.fromEntries(
  CRAFT_RECIPES.map((r) => [Object.keys(r.out)[0], r]),
);

export const BALANCE = {
  beltSpeed: 1.875 / TPS, // tiles per tick
  beltSpacing: 0.25,
  inserterSwingTicks: 36,
  drillPower: 150e3, // W
  drillSpeed: 0.25, // items per second
  furnacePower: 90e3,
  furnaceSpeed: 1,
  assemblerSpeed: 0.5,
  manualMineSeconds: 1,
  playerSlots: 80,
  chestSlots: 16,
  maxOfflineSeconds: 600,
};

export interface Goal {
  item: string;
  count: number;
  text: string;
}

export const GOALS: Goal[] = [
  { item: 'stone', count: 10, text: '手动采集 10 块石头（点击石头矿）' },
  { item: 'furnace', count: 1, text: '制造 1 个石炉' },
  { item: 'iron-ore', count: 30, text: '获得 30 个铁矿（试试采矿机）' },
  { item: 'iron-plate', count: 50, text: '冶炼 50 块铁板' },
  { item: 'copper-plate', count: 30, text: '冶炼 30 块铜板' },
  { item: 'iron-gear', count: 20, text: '制造 20 个齿轮' },
  { item: 'circuit', count: 20, text: '制造 20 块电路板' },
  { item: 'assembler', count: 2, text: '制造 2 台组装机' },
  { item: 'iron-plate', count: 1000, text: '累计生产 1000 块铁板' },
  { item: 'circuit', count: 500, text: '累计生产 500 块电路板（阶段一完成！）' },
];
