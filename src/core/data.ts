export type Dir = 0 | 1 | 2 | 3; // 0=N 1=E 2=S 3=W
export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];
export const TPS = 60;

export type EntityType =
  | 'belt'
  | 'fast-belt'
  | 'express-belt'
  | 'splitter'
  | 'underground'
  | 'fast-underground'
  | 'express-underground'
  | 'inserter'
  | 'fast-inserter'
  | 'long-inserter'
  | 'filter-inserter'
  | 'stack-inserter'
  | 'chest'
  | 'steel-chest'
  | 'burner-drill'
  | 'electric-drill'
  | 'furnace'
  | 'steel-furnace'
  | 'electric-furnace'
  | 'assembler'
  | 'assembler-2'
  | 'assembler-3'
  | 'generator'
  | 'pole'
  | 'medium-pole'
  | 'big-pole'
  | 'substation'
  | 'solar-panel'
  | 'accumulator'
  | 'lab'
  | 'pumpjack'
  | 'refinery'
  | 'chemical-plant'
  | 'rocket-silo'
  | 'beacon'
  | 'offshore-pump'
  | 'boiler'
  | 'steam-engine'
  | 'radar'
  | 'roboport'
  | 'passive-provider-chest'
  | 'active-provider-chest'
  | 'storage-chest'
  | 'requester-chest'
  | 'rail'
  | 'train-stop'
  | 'constant-combinator'
  | 'small-lamp'
  | 'centrifuge'
  | 'nuclear-reactor'
  | 'heat-pipe'
  | 'heat-exchanger'
  | 'steam-turbine';

/** Belt-like tiers: speed in tiles/second and underground range. */
export const BELT_TIERS: Record<string, { speed: number; range: number; color: string }> = {
  belt: { speed: 1.875, range: 5, color: '#d4ad2e' },
  'fast-belt': { speed: 3.75, range: 7, color: '#d0493a' },
  'express-belt': { speed: 5.625, range: 9, color: '#3a86d8' },
};
export const UNDERGROUND_TIER: Record<string, string> = {
  underground: 'belt',
  'fast-underground': 'fast-belt',
  'express-underground': 'express-belt',
};
export const BELT_TYPES = new Set<EntityType>(['belt', 'fast-belt', 'express-belt']);
export const UNDERGROUND_TYPES = new Set<EntityType>(['underground', 'fast-underground', 'express-underground']);
export const INSERTER_TYPES = new Set<EntityType>(['inserter', 'fast-inserter', 'long-inserter', 'filter-inserter', 'stack-inserter']);

/**
 * Same-size buildings that can replace each other in place (fast replace / upgrade planner),
 * keeping position, direction, settings and contents. Ordered from lowest to highest tier.
 */
export const UPGRADE_CHAINS: readonly (readonly EntityType[])[] = [
  ['belt', 'fast-belt', 'express-belt'],
  ['underground', 'fast-underground', 'express-underground'],
  ['inserter', 'fast-inserter'],
  ['chest', 'steel-chest'],
  ['furnace', 'steel-furnace'],
  ['assembler', 'assembler-2', 'assembler-3'],
  ['pole', 'medium-pole'],
];
const CHAIN_OF = new Map<EntityType, readonly EntityType[]>(UPGRADE_CHAINS.flatMap((c) => c.map((t) => [t, c] as const)));

/** The upgrade chain containing `type`, if any. */
export function upgradeChain(type: EntityType): readonly EntityType[] | undefined {
  return CHAIN_OF.get(type);
}

/** Can a building of type `a` be swapped in place for type `b`? */
export function canFastReplace(a: EntityType, b: EntityType): boolean {
  return a !== b && !!CHAIN_OF.get(a)?.includes(b);
}
export type ItemShape = 'ore' | 'plate' | 'part' | 'building' | 'fluid';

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
  { id: 'wood', name: '木材', short: '木', color: '#9a6a3a', stack: 100, shape: 'part', fuel: 2e6 },
  { id: 'stone', name: '石头', short: '石', color: '#a39274', stack: 50, shape: 'ore' },
  { id: 'iron-ore', name: '铁矿', short: '铁', color: '#6d8aa0', stack: 50, shape: 'ore' },
  { id: 'copper-ore', name: '铜矿', short: '铜', color: '#c8723d', stack: 50, shape: 'ore' },
  { id: 'iron-plate', name: '铁板', short: '铁板', color: '#c3cdd4', stack: 100, shape: 'plate' },
  { id: 'copper-plate', name: '铜板', short: '铜板', color: '#e8945a', stack: 100, shape: 'plate' },
  { id: 'stone-brick', name: '石砖', short: '砖', color: '#cdb48a', stack: 100, shape: 'plate' },
  { id: 'steel-plate', name: '钢材', short: '钢', color: '#6f7d8a', stack: 100, shape: 'plate' },
  { id: 'iron-gear', name: '齿轮', short: '齿', color: '#8f9ca6', stack: 100, shape: 'part' },
  { id: 'copper-cable', name: '铜线', short: '线', color: '#f4a464', stack: 200, shape: 'part' },
  { id: 'circuit', name: '电路板', short: '电', color: '#3fae4a', stack: 200, shape: 'part' },
  { id: 'red-science', name: '自动化研究包', short: '红', color: '#d8433a', stack: 200, shape: 'part' },
  { id: 'green-science', name: '物流研究包', short: '绿', color: '#8fd13f', stack: 200, shape: 'part' },
  { id: 'crude-oil', name: '原油', short: '油', color: '#4a2f5c', stack: 100, shape: 'fluid' },
  { id: 'petroleum', name: '石油气', short: '气', color: '#9b6fb8', stack: 100, shape: 'fluid' },
  { id: 'plastic', name: '塑料', short: '塑', color: '#e8e8e8', stack: 100, shape: 'plate' },
  { id: 'sulfur', name: '硫磺', short: '硫', color: '#e2d23a', stack: 50, shape: 'ore' },
  { id: 'solid-fuel', name: '固体燃料', short: '固', color: '#6a6a50', stack: 50, shape: 'part', fuel: 12e6 },
  { id: 'advanced-circuit', name: '高级电路', short: '高', color: '#c8403a', stack: 200, shape: 'part' },
  { id: 'engine', name: '发动机', short: '发', color: '#7a8a6a', stack: 50, shape: 'part' },
  { id: 'blue-science', name: '化工研究包', short: '蓝', color: '#3a7be0', stack: 200, shape: 'part' },
  { id: 'lds', name: '低密度结构', short: '低', color: '#b09a6a', stack: 10, shape: 'part' },
  { id: 'rocket-fuel', name: '火箭燃料', short: '燃', color: '#d8702a', stack: 10, shape: 'part', fuel: 100e6 },
  { id: 'rcu', name: '火箭控制单元', short: '控', color: '#2ab0a0', stack: 10, shape: 'part' },
  { id: 'sulfuric-acid', name: '硫酸', short: '酸', color: '#c8d83a', stack: 100, shape: 'fluid' },
  { id: 'processing-unit', name: '处理器', short: '处', color: '#3a5ad8', stack: 100, shape: 'part' },
  { id: 'speed-module', name: '速度模块', short: '速1', color: '#4a8ae0', stack: 50, shape: 'part' },
  { id: 'speed-module-2', name: '速度模块 2', short: '速2', color: '#3a70d0', stack: 50, shape: 'part' },
  { id: 'speed-module-3', name: '速度模块 3', short: '速3', color: '#2a56c0', stack: 50, shape: 'part' },
  { id: 'efficiency-module', name: '节能模块', short: '节1', color: '#5ac05a', stack: 50, shape: 'part' },
  { id: 'efficiency-module-2', name: '节能模块 2', short: '节2', color: '#40a840', stack: 50, shape: 'part' },
  { id: 'efficiency-module-3', name: '节能模块 3', short: '节3', color: '#2a902a', stack: 50, shape: 'part' },
  { id: 'productivity-module', name: '产能模块', short: '产1', color: '#e08a3a', stack: 50, shape: 'part' },
  { id: 'productivity-module-2', name: '产能模块 2', short: '产2', color: '#d0702a', stack: 50, shape: 'part' },
  { id: 'productivity-module-3', name: '产能模块 3', short: '产3', color: '#c0561a', stack: 50, shape: 'part' },
  { id: 'purple-science', name: '生产研究包', short: '紫', color: '#a04ad0', stack: 200, shape: 'part' },
  { id: 'yellow-science', name: '效能研究包', short: '黄', color: '#e8c83a', stack: 200, shape: 'part' },
  { id: 'white-science', name: '太空研究包', short: '白', color: '#f0f0f4', stack: 2000, shape: 'part' },
  { id: 'satellite', name: '卫星', short: '星', color: '#b8c8d8', stack: 1, shape: 'part' },
  { id: 'belt', name: '传送带', short: '带', color: '#e6c13a', stack: 100, shape: 'building', place: 'belt' },
  { id: 'fast-belt', name: '高速传送带', short: '红带', color: '#d0493a', stack: 100, shape: 'building', place: 'fast-belt' },
  { id: 'express-belt', name: '极速传送带', short: '蓝带', color: '#3a86d8', stack: 100, shape: 'building', place: 'express-belt' },
  { id: 'splitter', name: '分流器', short: '分', color: '#d9a82a', stack: 50, shape: 'building', place: 'splitter' },
  { id: 'underground', name: '地下传送带', short: '地', color: '#b8952a', stack: 50, shape: 'building', place: 'underground' },
  { id: 'fast-underground', name: '高速地下传送带', short: '红地', color: '#a83a2e', stack: 50, shape: 'building', place: 'fast-underground' },
  { id: 'express-underground', name: '极速地下传送带', short: '蓝地', color: '#2e6aa8', stack: 50, shape: 'building', place: 'express-underground' },
  { id: 'inserter', name: '机械臂', short: '臂', color: '#e0a030', stack: 50, shape: 'building', place: 'inserter' },
  { id: 'fast-inserter', name: '快速机械臂', short: '快', color: '#3a8ee0', stack: 50, shape: 'building', place: 'fast-inserter' },
  { id: 'long-inserter', name: '长臂机械臂', short: '长', color: '#c8453a', stack: 50, shape: 'building', place: 'long-inserter' },
  { id: 'filter-inserter', name: '过滤机械臂', short: '滤', color: '#9a5ad0', stack: 50, shape: 'building', place: 'filter-inserter' },
  { id: 'stack-inserter', name: '堆叠机械臂', short: '叠', color: '#5ab040', stack: 50, shape: 'building', place: 'stack-inserter' },
  { id: 'chest', name: '铁箱', short: '箱', color: '#8a8f95', stack: 50, shape: 'building', place: 'chest' },
  { id: 'steel-chest', name: '钢箱', short: '钢箱', color: '#5d6a78', stack: 50, shape: 'building', place: 'steel-chest' },
  { id: 'burner-drill', name: '燃料采矿机', short: '钻', color: '#b08a3a', stack: 50, shape: 'building', place: 'burner-drill' },
  { id: 'electric-drill', name: '电力采矿机', short: '电钻', color: '#3f7fae', stack: 50, shape: 'building', place: 'electric-drill' },
  { id: 'furnace', name: '石炉', short: '炉', color: '#9b8366', stack: 50, shape: 'building', place: 'furnace' },
  { id: 'steel-furnace', name: '钢炉', short: '钢炉', color: '#6a6e78', stack: 50, shape: 'building', place: 'steel-furnace' },
  { id: 'electric-furnace', name: '电炉', short: '电炉', color: '#7a5aa8', stack: 50, shape: 'building', place: 'electric-furnace' },
  { id: 'assembler', name: '组装机', short: '组', color: '#5f7fa8', stack: 50, shape: 'building', place: 'assembler' },
  { id: 'assembler-2', name: '组装机 2', short: '组2', color: '#4f8f8a', stack: 50, shape: 'building', place: 'assembler-2' },
  { id: 'assembler-3', name: '组装机 3', short: '组3', color: '#7a8a3a', stack: 50, shape: 'building', place: 'assembler-3' },
  { id: 'generator', name: '燃煤发电机', short: '发电', color: '#8a5a3a', stack: 20, shape: 'building', place: 'generator' },
  { id: 'pole', name: '电线杆', short: '杆', color: '#9a7b4f', stack: 50, shape: 'building', place: 'pole' },
  { id: 'medium-pole', name: '中型电线杆', short: '中杆', color: '#8a8f98', stack: 50, shape: 'building', place: 'medium-pole' },
  { id: 'big-pole', name: '大型电线杆', short: '大杆', color: '#6a7080', stack: 50, shape: 'building', place: 'big-pole' },
  { id: 'substation', name: '广域配电站', short: '配电', color: '#5a6a5a', stack: 50, shape: 'building', place: 'substation' },
  { id: 'solar-panel', name: '太阳能板', short: '光', color: '#2a4a8a', stack: 50, shape: 'building', place: 'solar-panel' },
  { id: 'accumulator', name: '蓄电池', short: '蓄', color: '#8a6a2a', stack: 50, shape: 'building', place: 'accumulator' },
  { id: 'lab', name: '研究中心', short: '研', color: '#5a9ad0', stack: 20, shape: 'building', place: 'lab' },
  { id: 'pumpjack', name: '抽油机', short: '抽', color: '#6a4a7a', stack: 20, shape: 'building', place: 'pumpjack' },
  { id: 'refinery', name: '炼油厂', short: '炼', color: '#8a6a4a', stack: 10, shape: 'building', place: 'refinery' },
  { id: 'chemical-plant', name: '化工厂', short: '化', color: '#4a8a6a', stack: 10, shape: 'building', place: 'chemical-plant' },
  { id: 'rocket-silo', name: '火箭发射井', short: '井', color: '#5a5a6a', stack: 1, shape: 'building', place: 'rocket-silo' },
  { id: 'beacon', name: '插件塔', short: '塔', color: '#6a5ad0', stack: 10, shape: 'building', place: 'beacon' },
  { id: 'offshore-pump', name: '抽水机', short: '泵', color: '#3a8ac0', stack: 20, shape: 'building', place: 'offshore-pump' },
  { id: 'boiler', name: '锅炉', short: '锅', color: '#a0603a', stack: 50, shape: 'building', place: 'boiler' },
  { id: 'steam-engine', name: '蒸汽机', short: '蒸', color: '#8a8a70', stack: 10, shape: 'building', place: 'steam-engine' },
  { id: 'radar', name: '雷达', short: '雷', color: '#6a8a6a', stack: 50, shape: 'building', place: 'radar' },
  { id: 'cliff-explosives', name: '悬崖炸药', short: '炸', color: '#c84a2a', stack: 20, shape: 'part' },
  { id: 'battery', name: '电池', short: '池', color: '#8aa03a', stack: 200, shape: 'part' },
  { id: 'electric-engine', name: '电动机', short: '电机', color: '#4a8ab0', stack: 50, shape: 'part' },
  { id: 'flying-robot-frame', name: '飞行机器人框架', short: '框', color: '#9aa0a8', stack: 50, shape: 'part' },
  { id: 'logistic-robot', name: '物流机器人', short: '物机', color: '#e0a040', stack: 50, shape: 'part' },
  { id: 'construction-robot', name: '建设机器人', short: '建机', color: '#60c070', stack: 50, shape: 'part' },
  { id: 'roboport', name: '机器人指令平台', short: '平台', color: '#5a5a48', stack: 10, shape: 'building', place: 'roboport' },
  { id: 'passive-provider-chest', name: '被动供货箱', short: '红箱', color: '#c84a3a', stack: 50, shape: 'building', place: 'passive-provider-chest' },
  { id: 'active-provider-chest', name: '主动供货箱', short: '紫箱', color: '#9a4ac8', stack: 50, shape: 'building', place: 'active-provider-chest' },
  { id: 'storage-chest', name: '仓储箱', short: '黄箱', color: '#d8b83a', stack: 50, shape: 'building', place: 'storage-chest' },
  { id: 'requester-chest', name: '请求箱', short: '蓝箱', color: '#3a7ad8', stack: 50, shape: 'building', place: 'requester-chest' },
  { id: 'rail', name: '铁轨', short: '轨', color: '#8a7a6a', stack: 100, shape: 'building', place: 'rail' },
  { id: 'train-stop', name: '火车站', short: '站', color: '#d05a3a', stack: 10, shape: 'building', place: 'train-stop' },
  { id: 'locomotive', name: '内燃机车', short: '机车', color: '#c0443a', stack: 5, shape: 'part' },
  { id: 'cargo-wagon', name: '货运车厢', short: '车厢', color: '#8a9098', stack: 5, shape: 'part' },
  { id: 'red-wire', name: '电路导线', short: '线', color: '#d83a3a', stack: 200, shape: 'part' },
  { id: 'constant-combinator', name: '常量运算器', short: '常', color: '#8a6a3a', stack: 50, shape: 'building', place: 'constant-combinator' },
  { id: 'small-lamp', name: '小灯', short: '灯', color: '#e8e0a0', stack: 50, shape: 'building', place: 'small-lamp' },
  { id: 'uranium-ore', name: '铀矿', short: '铀', color: '#62c83c', stack: 50, shape: 'ore' },
  { id: 'uranium-238', name: '铀-238', short: '238', color: '#3f6a32', stack: 100, shape: 'part' },
  { id: 'uranium-235', name: '铀-235', short: '235', color: '#4cff3a', stack: 100, shape: 'part' },
  { id: 'uranium-fuel-cell', name: '铀燃料棒', short: '燃棒', color: '#9cf04a', stack: 50, shape: 'part' },
  { id: 'depleted-uranium-fuel-cell', name: '乏燃料棒', short: '乏', color: '#5d6a50', stack: 50, shape: 'part' },
  { id: 'centrifuge', name: '离心机', short: '离心', color: '#6a8a5a', stack: 50, shape: 'building', place: 'centrifuge' },
  { id: 'nuclear-reactor', name: '核反应堆', short: '核', color: '#4a6a3a', stack: 10, shape: 'building', place: 'nuclear-reactor' },
  { id: 'heat-pipe', name: '热管', short: '管', color: '#c87a3a', stack: 50, shape: 'building', place: 'heat-pipe' },
  { id: 'heat-exchanger', name: '换热器', short: '换', color: '#9a6a4a', stack: 50, shape: 'building', place: 'heat-exchanger' },
  { id: 'steam-turbine', name: '蒸汽轮机', short: '涡', color: '#7a8a8a', stack: 10, shape: 'building', place: 'steam-turbine' },
];

export const ITEMS: Record<string, ItemDef> = Object.fromEntries(ITEM_LIST.map((d) => [d.id, d]));

/** Resource codes stored in world tiles. Index = code. */
export const RESOURCE_ITEMS: readonly (string | null)[] = [null, 'iron-ore', 'copper-ore', 'coal', 'stone', 'crude-oil', 'uranium-ore'];
export const RESOURCE_COLORS: readonly string[] = ['', '#4f6d84', '#a65a2c', '#141416', '#8c7c60', '#3a2a48', '#3f8a2c'];
export const OIL_CODE = 5;
export const URANIUM_CODE = 6;

/** What a drill extracts: plain ores, plain ores + uranium (electric drills), or oil. */
export type MineKind = 'ore' | 'any-ore' | 'oil';

/** Can a drill of this kind extract the resource with this code? */
export function canMineCode(mines: MineKind, code: number): boolean {
  if (mines === 'oil') return code === OIL_CODE;
  return (code >= 1 && code < OIL_CODE) || (mines === 'any-ore' && code === URANIUM_CODE);
}

export type PowerKind = 'consumer' | 'producer' | 'pole' | 'storage';

export interface EntityDef {
  type: EntityType;
  name: string;
  size: number;
  /** Whether this entity can be rotated meaningfully. */
  rotatable: boolean;
  power?: PowerKind;
  /** Side length of the square area a mining drill extracts from (centered on the drill). */
  miningArea?: number;
  /** What a drill extracts. */
  mines?: MineKind;
}

export const ENTITIES: Record<EntityType, EntityDef> = {
  belt: { type: 'belt', name: '传送带', size: 1, rotatable: true },
  splitter: { type: 'splitter', name: '分流器', size: 1, rotatable: true },
  underground: { type: 'underground', name: '地下传送带', size: 1, rotatable: true },
  inserter: { type: 'inserter', name: '机械臂', size: 1, rotatable: true },
  'fast-inserter': { type: 'fast-inserter', name: '快速机械臂', size: 1, rotatable: true, power: 'consumer' },
  'long-inserter': { type: 'long-inserter', name: '长臂机械臂', size: 1, rotatable: true, power: 'consumer' },
  'filter-inserter': { type: 'filter-inserter', name: '过滤机械臂', size: 1, rotatable: true, power: 'consumer' },
  'stack-inserter': { type: 'stack-inserter', name: '堆叠机械臂', size: 1, rotatable: true, power: 'consumer' },
  'fast-belt': { type: 'fast-belt', name: '高速传送带', size: 1, rotatable: true },
  'express-belt': { type: 'express-belt', name: '极速传送带', size: 1, rotatable: true },
  'fast-underground': { type: 'fast-underground', name: '高速地下传送带', size: 1, rotatable: true },
  'express-underground': { type: 'express-underground', name: '极速地下传送带', size: 1, rotatable: true },
  chest: { type: 'chest', name: '铁箱', size: 1, rotatable: false },
  'steel-chest': { type: 'steel-chest', name: '钢箱', size: 1, rotatable: false },
  'burner-drill': { type: 'burner-drill', name: '燃料采矿机', size: 2, rotatable: true, miningArea: 2, mines: 'ore' },
  'electric-drill': { type: 'electric-drill', name: '电力采矿机', size: 3, rotatable: true, power: 'consumer', miningArea: 5, mines: 'any-ore' },
  furnace: { type: 'furnace', name: '石炉', size: 2, rotatable: false },
  'steel-furnace': { type: 'steel-furnace', name: '钢炉', size: 2, rotatable: false },
  'electric-furnace': { type: 'electric-furnace', name: '电炉', size: 3, rotatable: false, power: 'consumer' },
  assembler: { type: 'assembler', name: '组装机', size: 3, rotatable: false, power: 'consumer' },
  'assembler-2': { type: 'assembler-2', name: '组装机 2', size: 3, rotatable: false, power: 'consumer' },
  'assembler-3': { type: 'assembler-3', name: '组装机 3', size: 3, rotatable: false, power: 'consumer' },
  generator: { type: 'generator', name: '燃煤发电机', size: 3, rotatable: false, power: 'producer' },
  pole: { type: 'pole', name: '电线杆', size: 1, rotatable: false, power: 'pole' },
  'medium-pole': { type: 'medium-pole', name: '中型电线杆', size: 1, rotatable: false, power: 'pole' },
  'big-pole': { type: 'big-pole', name: '大型电线杆', size: 2, rotatable: false, power: 'pole' },
  substation: { type: 'substation', name: '广域配电站', size: 2, rotatable: false, power: 'pole' },
  'solar-panel': { type: 'solar-panel', name: '太阳能板', size: 3, rotatable: false, power: 'producer' },
  accumulator: { type: 'accumulator', name: '蓄电池', size: 2, rotatable: false, power: 'storage' },
  lab: { type: 'lab', name: '研究中心', size: 3, rotatable: false, power: 'consumer' },
  pumpjack: { type: 'pumpjack', name: '抽油机', size: 3, rotatable: true, power: 'consumer', miningArea: 3, mines: 'oil' },
  refinery: { type: 'refinery', name: '炼油厂', size: 3, rotatable: false, power: 'consumer' },
  'chemical-plant': { type: 'chemical-plant', name: '化工厂', size: 3, rotatable: false, power: 'consumer' },
  'rocket-silo': { type: 'rocket-silo', name: '火箭发射井', size: 5, rotatable: false, power: 'consumer' },
  beacon: { type: 'beacon', name: '插件塔', size: 3, rotatable: false, power: 'consumer' },
  'offshore-pump': { type: 'offshore-pump', name: '抽水机', size: 1, rotatable: true },
  boiler: { type: 'boiler', name: '锅炉', size: 2, rotatable: false },
  'steam-engine': { type: 'steam-engine', name: '蒸汽机', size: 3, rotatable: false, power: 'producer' },
  radar: { type: 'radar', name: '雷达', size: 3, rotatable: false, power: 'consumer' },
  roboport: { type: 'roboport', name: '机器人指令平台', size: 4, rotatable: false, power: 'consumer' },
  'passive-provider-chest': { type: 'passive-provider-chest', name: '被动供货箱', size: 1, rotatable: false },
  'active-provider-chest': { type: 'active-provider-chest', name: '主动供货箱', size: 1, rotatable: false },
  'storage-chest': { type: 'storage-chest', name: '仓储箱', size: 1, rotatable: false },
  'requester-chest': { type: 'requester-chest', name: '请求箱', size: 1, rotatable: false },
  rail: { type: 'rail', name: '铁轨', size: 1, rotatable: false },
  'train-stop': { type: 'train-stop', name: '火车站', size: 1, rotatable: false },
  'constant-combinator': { type: 'constant-combinator', name: '常量运算器', size: 1, rotatable: false },
  'small-lamp': { type: 'small-lamp', name: '小灯', size: 1, rotatable: false, power: 'consumer' },
  centrifuge: { type: 'centrifuge', name: '离心机', size: 3, rotatable: false, power: 'consumer' },
  'nuclear-reactor': { type: 'nuclear-reactor', name: '核反应堆', size: 3, rotatable: false },
  'heat-pipe': { type: 'heat-pipe', name: '热管', size: 1, rotatable: false },
  'heat-exchanger': { type: 'heat-exchanger', name: '换热器', size: 2, rotatable: false },
  'steam-turbine': { type: 'steam-turbine', name: '蒸汽轮机', size: 3, rotatable: false, power: 'producer' },
};

export const BUILD_ORDER: EntityType[] = [
  'belt',
  'fast-belt',
  'express-belt',
  'underground',
  'fast-underground',
  'express-underground',
  'splitter',
  'rail',
  'train-stop',
  'inserter',
  'fast-inserter',
  'long-inserter',
  'filter-inserter',
  'stack-inserter',
  'burner-drill',
  'electric-drill',
  'furnace',
  'steel-furnace',
  'electric-furnace',
  'chest',
  'steel-chest',
  'passive-provider-chest',
  'active-provider-chest',
  'storage-chest',
  'requester-chest',
  'assembler',
  'assembler-2',
  'assembler-3',
  'generator',
  'offshore-pump',
  'boiler',
  'steam-engine',
  'nuclear-reactor',
  'heat-pipe',
  'heat-exchanger',
  'steam-turbine',
  'solar-panel',
  'accumulator',
  'pole',
  'medium-pole',
  'big-pole',
  'substation',
  'lab',
  'radar',
  'roboport',
  'constant-combinator',
  'small-lamp',
  'beacon',
  'pumpjack',
  'refinery',
  'chemical-plant',
  'centrifuge',
  'rocket-silo',
];

export interface Recipe {
  id: string;
  name: string;
  category: 'smelt' | 'craft' | 'refine' | 'chem' | 'centrifuge';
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
    R('steel-plate', '钢材', 'smelt', 16, { 'iron-plate': 5 }, { 'steel-plate': 1 }),
    R('iron-gear', '齿轮', 'craft', 0.5, { 'iron-plate': 2 }, { 'iron-gear': 1 }),
    R('copper-cable', '铜线', 'craft', 0.5, { 'copper-plate': 1 }, { 'copper-cable': 2 }),
    R('circuit', '电路板', 'craft', 0.5, { 'iron-plate': 1, 'copper-cable': 3 }, { circuit: 1 }),
    R('red-science', '自动化研究包', 'craft', 5, { 'copper-plate': 1, 'iron-gear': 1 }, { 'red-science': 1 }),
    R('green-science', '物流研究包', 'craft', 6, { inserter: 1, belt: 1 }, { 'green-science': 1 }),
    R('belt', '传送带', 'craft', 0.5, { 'iron-gear': 1, 'iron-plate': 1 }, { belt: 2 }),
    R('splitter', '分流器', 'craft', 1, { circuit: 5, 'iron-plate': 5, belt: 4 }, { splitter: 1 }),
    R('underground', '地下传送带', 'craft', 1, { 'iron-plate': 10, belt: 5 }, { underground: 2 }),
    R('inserter', '机械臂', 'craft', 0.5, { circuit: 1, 'iron-gear': 1, 'iron-plate': 1 }, { inserter: 1 }),
    R('fast-inserter', '快速机械臂', 'craft', 0.5, { circuit: 2, 'iron-plate': 2, inserter: 1 }, { 'fast-inserter': 1 }),
    R('long-inserter', '长臂机械臂', 'craft', 0.5, { inserter: 1, 'iron-gear': 1, 'iron-plate': 1 }, { 'long-inserter': 1 }),
    R('filter-inserter', '过滤机械臂', 'craft', 0.5, { 'fast-inserter': 1, circuit: 4 }, { 'filter-inserter': 1 }),
    R('stack-inserter', '堆叠机械臂', 'craft', 0.5, { 'fast-inserter': 1, 'advanced-circuit': 1, circuit: 15, 'iron-gear': 15 }, { 'stack-inserter': 1 }),
    R('fast-belt', '高速传送带', 'craft', 0.5, { 'iron-gear': 5, belt: 1 }, { 'fast-belt': 1 }),
    R('express-belt', '极速传送带', 'craft', 0.5, { 'iron-gear': 10, 'fast-belt': 1, petroleum: 2 }, { 'express-belt': 1 }),
    R('fast-underground', '高速地下传送带', 'craft', 2, { 'iron-gear': 40, underground: 2 }, { 'fast-underground': 2 }),
    R('express-underground', '极速地下传送带', 'craft', 2, { 'iron-gear': 80, 'fast-underground': 2, petroleum: 4 }, { 'express-underground': 2 }),
    R('steel-furnace', '钢炉', 'craft', 3, { 'steel-plate': 6, 'stone-brick': 10 }, { 'steel-furnace': 1 }),
    R('electric-furnace', '电炉', 'craft', 5, { 'steel-plate': 10, 'advanced-circuit': 5, 'stone-brick': 10 }, { 'electric-furnace': 1 }),
    R('assembler-3', '组装机 3', 'craft', 0.5, { 'assembler-2': 2, 'advanced-circuit': 10 }, { 'assembler-3': 1 }),
    R('solar-panel', '太阳能板', 'craft', 10, { 'steel-plate': 5, circuit: 15, 'copper-plate': 5 }, { 'solar-panel': 1 }),
    R('accumulator', '蓄电池', 'craft', 10, { 'iron-plate': 2, 'copper-cable': 10, sulfur: 5 }, { accumulator: 1 }),
    R('medium-pole', '中型电线杆', 'craft', 0.5, { 'steel-plate': 2, 'copper-plate': 2, 'iron-plate': 2 }, { 'medium-pole': 1 }),
    R('big-pole', '大型电线杆', 'craft', 0.5, { 'steel-plate': 5, 'copper-plate': 5, 'iron-plate': 8 }, { 'big-pole': 1 }),
    R('substation', '广域配电站', 'craft', 0.5, { 'steel-plate': 10, 'advanced-circuit': 5, 'copper-plate': 5 }, { substation: 1 }),
    R('chest', '铁箱', 'craft', 0.5, { 'iron-plate': 8 }, { chest: 1 }),
    R('steel-chest', '钢箱', 'craft', 0.5, { 'steel-plate': 8 }, { 'steel-chest': 1 }),
    R('furnace', '石炉', 'craft', 0.5, { stone: 5 }, { furnace: 1 }),
    R('burner-drill', '燃料采矿机', 'craft', 2, { 'iron-gear': 3, furnace: 1, 'iron-plate': 3 }, { 'burner-drill': 1 }),
    R('electric-drill', '电力采矿机', 'craft', 2, { circuit: 3, 'iron-gear': 5, 'iron-plate': 10 }, { 'electric-drill': 1 }),
    R('assembler', '组装机', 'craft', 0.5, { circuit: 3, 'iron-gear': 5, 'iron-plate': 9 }, { assembler: 1 }),
    R('assembler-2', '组装机 2', 'craft', 0.5, { 'steel-plate': 2, circuit: 3, 'iron-gear': 5, assembler: 1 }, { 'assembler-2': 1 }),
    R('generator', '燃煤发电机', 'craft', 2, { 'iron-gear': 8, 'iron-plate': 10, furnace: 1 }, { generator: 1 }),
    R('offshore-pump', '抽水机', 'craft', 0.5, { circuit: 2, 'iron-gear': 1, 'iron-plate': 1 }, { 'offshore-pump': 1 }),
    R('boiler', '锅炉', 'craft', 0.5, { furnace: 1, 'iron-plate': 4 }, { boiler: 1 }),
    R('steam-engine', '蒸汽机', 'craft', 0.5, { 'iron-gear': 8, 'iron-plate': 15 }, { 'steam-engine': 1 }),
    R('radar', '雷达', 'craft', 0.5, { circuit: 5, 'iron-gear': 5, 'iron-plate': 10 }, { radar: 1 }),
    R('cliff-explosives', '悬崖炸药', 'craft', 8, { coal: 10, sulfur: 5, 'iron-plate': 5 }, { 'cliff-explosives': 1 }),
    // ---- Robots
    R('battery', '电池', 'chem', 4, { 'sulfuric-acid': 2, 'iron-plate': 1, 'copper-plate': 1 }, { battery: 1 }),
    R('electric-engine', '电动机', 'craft', 10, { engine: 1, circuit: 2 }, { 'electric-engine': 1 }),
    R('flying-robot-frame', '飞行机器人框架', 'craft', 20, { 'electric-engine': 1, battery: 2, 'steel-plate': 1, circuit: 3 }, { 'flying-robot-frame': 1 }),
    R('logistic-robot', '物流机器人', 'craft', 0.5, { 'flying-robot-frame': 1, 'advanced-circuit': 2 }, { 'logistic-robot': 1 }),
    R('construction-robot', '建设机器人', 'craft', 0.5, { 'flying-robot-frame': 1, circuit: 2 }, { 'construction-robot': 1 }),
    R('roboport', '机器人指令平台', 'craft', 5, { 'steel-plate': 20, 'iron-gear': 20, 'advanced-circuit': 20 }, { roboport: 1 }),
    R('passive-provider-chest', '被动供货箱', 'craft', 0.5, { 'steel-chest': 1, circuit: 3, 'advanced-circuit': 1 }, { 'passive-provider-chest': 1 }),
    R('active-provider-chest', '主动供货箱', 'craft', 0.5, { 'steel-chest': 1, circuit: 3, 'advanced-circuit': 1 }, { 'active-provider-chest': 1 }),
    R('storage-chest', '仓储箱', 'craft', 0.5, { 'steel-chest': 1, circuit: 3, 'advanced-circuit': 1 }, { 'storage-chest': 1 }),
    R('requester-chest', '请求箱', 'craft', 0.5, { 'steel-chest': 1, circuit: 3, 'advanced-circuit': 1 }, { 'requester-chest': 1 }),
    // ---- Trains
    R('rail', '铁轨', 'craft', 0.5, { stone: 1, 'steel-plate': 1, 'iron-plate': 1 }, { rail: 2 }),
    R('train-stop', '火车站', 'craft', 0.5, { circuit: 5, 'iron-plate': 6, 'steel-plate': 3 }, { 'train-stop': 1 }),
    R('locomotive', '内燃机车', 'craft', 4, { engine: 20, circuit: 10, 'steel-plate': 30 }, { locomotive: 1 }),
    R('cargo-wagon', '货运车厢', 'craft', 1, { 'iron-gear': 10, 'iron-plate': 20, 'steel-plate': 20 }, { 'cargo-wagon': 1 }),
    // ---- Circuit network
    R('red-wire', '电路导线', 'craft', 0.5, { circuit: 1, 'copper-cable': 1 }, { 'red-wire': 1 }),
    R('constant-combinator', '常量运算器', 'craft', 0.5, { 'copper-cable': 5, circuit: 2 }, { 'constant-combinator': 1 }),
    R('small-lamp', '小灯', 'craft', 0.5, { circuit: 1, 'copper-cable': 3, 'iron-plate': 1 }, { 'small-lamp': 1 }),
    // ---- Nuclear power
    R('centrifuge', '离心机', 'craft', 4, { 'steel-plate': 50, 'advanced-circuit': 50, 'iron-gear': 50 }, { centrifuge: 1 }),
    R('uranium-processing', '铀处理（得铀-238）', 'centrifuge', 12, { 'uranium-ore': 10 }, { 'uranium-238': 1 }),
    R('uranium-enrichment', '铀浓缩（得铀-235）', 'centrifuge', 60, { 'uranium-ore': 50 }, { 'uranium-235': 1 }),
    R('uranium-fuel-cell', '铀燃料棒', 'craft', 10, { 'iron-plate': 10, 'uranium-235': 1, 'uranium-238': 19 }, { 'uranium-fuel-cell': 10 }),
    R('nuclear-fuel-reprocessing', '乏燃料后处理', 'centrifuge', 60, { 'depleted-uranium-fuel-cell': 5 }, { 'uranium-238': 3 }),
    R('nuclear-reactor', '核反应堆', 'craft', 8, { 'steel-plate': 200, 'advanced-circuit': 200, 'copper-plate': 200, 'stone-brick': 200 }, { 'nuclear-reactor': 1 }),
    R('heat-pipe', '热管', 'craft', 1, { 'steel-plate': 10, 'copper-plate': 20 }, { 'heat-pipe': 1 }),
    R('heat-exchanger', '换热器', 'craft', 3, { 'steel-plate': 10, 'copper-plate': 100, 'iron-gear': 10 }, { 'heat-exchanger': 1 }),
    R('steam-turbine', '蒸汽轮机', 'craft', 3, { 'iron-gear': 50, 'copper-plate': 50, 'steel-plate': 20 }, { 'steam-turbine': 1 }),
    R('pole', '电线杆', 'craft', 0.5, { 'copper-cable': 2, 'iron-plate': 1 }, { pole: 2 }),
    R('lab', '研究中心', 'craft', 2, { circuit: 10, 'iron-gear': 10, belt: 4 }, { lab: 1 }),
    // ---- Endgame (oil, chemical science, rocket)
    R('pumpjack', '抽油机', 'craft', 5, { 'steel-plate': 5, 'iron-gear': 10, circuit: 5, 'iron-plate': 10 }, { pumpjack: 1 }),
    R('refinery', '炼油厂', 'craft', 8, { 'steel-plate': 15, 'iron-gear': 10, circuit: 10, 'stone-brick': 10, 'iron-plate': 15 }, { refinery: 1 }),
    R('chemical-plant', '化工厂', 'craft', 5, { 'steel-plate': 5, 'iron-gear': 5, circuit: 5, 'iron-plate': 5 }, { 'chemical-plant': 1 }),
    R('oil-processing', '原油精炼', 'refine', 5, { 'crude-oil': 4 }, { petroleum: 3 }),
    R('plastic', '塑料', 'chem', 1, { petroleum: 2, coal: 1 }, { plastic: 2 }),
    R('sulfur', '硫磺', 'chem', 1, { petroleum: 3 }, { sulfur: 2 }),
    R('solid-fuel', '固体燃料', 'chem', 2, { petroleum: 2 }, { 'solid-fuel': 1 }),
    R('advanced-circuit', '高级电路', 'craft', 6, { circuit: 2, plastic: 2, 'copper-cable': 4 }, { 'advanced-circuit': 1 }),
    R('engine', '发动机', 'craft', 10, { 'steel-plate': 1, 'iron-gear': 1, 'iron-plate': 2 }, { engine: 1 }),
    R('blue-science', '化工研究包', 'craft', 24, { 'advanced-circuit': 3, engine: 2, sulfur: 1 }, { 'blue-science': 2 }),
    R('lds', '低密度结构', 'craft', 10, { 'steel-plate': 2, 'copper-plate': 5, plastic: 3 }, { lds: 1 }),
    R('rocket-fuel', '火箭燃料', 'craft', 15, { 'solid-fuel': 5 }, { 'rocket-fuel': 1 }),
    R('rcu', '火箭控制单元', 'craft', 15, { 'advanced-circuit': 1, circuit: 2 }, { rcu: 1 }),
    R('rocket-silo', '火箭发射井', 'craft', 30, { 'steel-plate': 50, 'advanced-circuit': 20, engine: 20, 'stone-brick': 50, 'iron-gear': 50 }, { 'rocket-silo': 1 }),
    // ---- Post-launch: modules, production/utility science, satellite
    R('sulfuric-acid', '硫酸', 'chem', 1, { sulfur: 5, 'iron-plate': 1 }, { 'sulfuric-acid': 10 }),
    R('processing-unit', '处理器', 'craft', 10, { circuit: 20, 'advanced-circuit': 2, 'sulfuric-acid': 1 }, { 'processing-unit': 1 }),
    R('speed-module', '速度模块', 'craft', 15, { circuit: 5, 'advanced-circuit': 5 }, { 'speed-module': 1 }),
    R('efficiency-module', '节能模块', 'craft', 15, { circuit: 5, 'advanced-circuit': 5 }, { 'efficiency-module': 1 }),
    R('productivity-module', '产能模块', 'craft', 15, { circuit: 5, 'advanced-circuit': 5 }, { 'productivity-module': 1 }),
    R('speed-module-2', '速度模块 2', 'craft', 30, { 'speed-module': 4, 'advanced-circuit': 5, 'processing-unit': 5 }, { 'speed-module-2': 1 }),
    R('efficiency-module-2', '节能模块 2', 'craft', 30, { 'efficiency-module': 4, 'advanced-circuit': 5, 'processing-unit': 5 }, { 'efficiency-module-2': 1 }),
    R('productivity-module-2', '产能模块 2', 'craft', 30, { 'productivity-module': 4, 'advanced-circuit': 5, 'processing-unit': 5 }, { 'productivity-module-2': 1 }),
    R('speed-module-3', '速度模块 3', 'craft', 60, { 'speed-module-2': 5, 'advanced-circuit': 5, 'processing-unit': 5 }, { 'speed-module-3': 1 }),
    R('efficiency-module-3', '节能模块 3', 'craft', 60, { 'efficiency-module-2': 5, 'advanced-circuit': 5, 'processing-unit': 5 }, { 'efficiency-module-3': 1 }),
    R('productivity-module-3', '产能模块 3', 'craft', 60, { 'productivity-module-2': 5, 'advanced-circuit': 5, 'processing-unit': 5 }, { 'productivity-module-3': 1 }),
    R('purple-science', '生产研究包', 'craft', 21, { 'electric-furnace': 1, 'productivity-module': 1, 'steel-plate': 10, stone: 10 }, { 'purple-science': 3 }),
    R('yellow-science', '效能研究包', 'craft', 21, { lds: 3, 'processing-unit': 2, engine: 2 }, { 'yellow-science': 3 }),
    R('satellite', '卫星', 'craft', 5, { lds: 25, 'solar-panel': 25, accumulator: 25, 'processing-unit': 25, 'rocket-fuel': 25 }, { satellite: 1 }),
    R('beacon', '插件塔', 'craft', 15, { circuit: 20, 'advanced-circuit': 20, 'steel-plate': 10, 'copper-cable': 10 }, { beacon: 1 }),
  ].map((r) => [r.id, r]),
);

/** Recipes available without research. */
export const DEFAULT_RECIPES: readonly string[] = [
  'iron-plate', 'copper-plate', 'stone-brick', 'iron-gear', 'copper-cable', 'circuit', 'red-science',
  'belt', 'inserter', 'chest', 'furnace', 'burner-drill', 'assembler', 'generator', 'pole', 'lab',
  'offshore-pump', 'boiler', 'steam-engine', 'radar',
];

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

export const SCIENCE_PACKS: readonly string[] = ['red-science', 'green-science', 'blue-science', 'purple-science', 'yellow-science', 'white-science'];

export interface Tech {
  id: string;
  name: string;
  desc: string;
  /** Science packs consumed per research unit. */
  packs: Record<string, number>;
  /** Number of units (for infinite techs: units of level 1; level N costs count × N). */
  count: number;
  /** Seconds per unit at lab speed 1. */
  time: number;
  prereq: string[];
  unlocks: string[];
  miningBonus?: number;
  /** Infinite tech: can be researched again and again, each level costing more. */
  infinite?: boolean;
  /** Mining productivity added per level (extra ore without depleting the patch). */
  miningProductivity?: number;
}

export const TECHS: Record<string, Tech> = Object.fromEntries(
  (
    [
      { id: 'electric-mining', name: '电力采矿', desc: '解锁电力采矿机（3x3，开采 5x5 范围）', packs: { 'red-science': 1 }, count: 10, time: 10, prereq: [], unlocks: ['electric-drill'] },
      { id: 'logistics', name: '物流学', desc: '解锁地下传送带（最远 5 格）和分流器（三向轮流分配，可设过滤）', packs: { 'red-science': 1 }, count: 20, time: 10, prereq: [], unlocks: ['underground', 'splitter'] },
      { id: 'fast-inserter', name: '快速机械臂', desc: '解锁快速机械臂（速度 3 倍）、长臂机械臂（隔一格抓放）、过滤机械臂（只搬指定物品）', packs: { 'red-science': 1 }, count: 20, time: 10, prereq: [], unlocks: ['fast-inserter', 'long-inserter', 'filter-inserter'] },
      { id: 'steel-processing', name: '钢材冶炼', desc: '石炉可将 5 铁板炼成 1 钢材；解锁钢箱（32 格）', packs: { 'red-science': 1 }, count: 30, time: 10, prereq: [], unlocks: ['steel-plate', 'steel-chest'] },
      { id: 'logistic-science', name: '物流研究包', desc: '解锁物流研究包', packs: { 'red-science': 1 }, count: 40, time: 10, prereq: [], unlocks: ['green-science'] },
      { id: 'automation-2', name: '自动化 2', desc: '解锁组装机 2（速度 0.75）', packs: { 'red-science': 1, 'green-science': 1 }, count: 40, time: 15, prereq: ['logistic-science', 'steel-processing'], unlocks: ['assembler-2'] },
      { id: 'mining-productivity', name: '采矿效率', desc: '所有采矿机速度 +25%', packs: { 'red-science': 1, 'green-science': 1 }, count: 60, time: 15, prereq: ['logistic-science', 'electric-mining'], unlocks: [], miningBonus: 0.25 },
      { id: 'oil-processing', name: '石油处理', desc: '解锁抽油机、炼油厂、化工厂，以及塑料、硫磺、固体燃料（原油在出生点北方）', packs: { 'red-science': 1, 'green-science': 1 }, count: 50, time: 15, prereq: ['logistic-science', 'steel-processing'], unlocks: ['pumpjack', 'refinery', 'chemical-plant', 'oil-processing', 'plastic', 'sulfur', 'solid-fuel'] },
      { id: 'advanced-electronics', name: '高级电路', desc: '解锁高级电路（电路板 + 塑料 + 铜线）', packs: { 'red-science': 1, 'green-science': 1 }, count: 50, time: 15, prereq: ['oil-processing'], unlocks: ['advanced-circuit'] },
      { id: 'engine', name: '发动机', desc: '解锁发动机（钢材 + 齿轮 + 铁板）', packs: { 'red-science': 1, 'green-science': 1 }, count: 40, time: 15, prereq: ['steel-processing', 'logistic-science'], unlocks: ['engine'] },
      { id: 'chemical-science', name: '化工研究包', desc: '解锁化工研究包（高级电路 + 发动机 + 硫磺）', packs: { 'red-science': 1, 'green-science': 1 }, count: 75, time: 15, prereq: ['advanced-electronics', 'engine'], unlocks: ['blue-science'] },
      { id: 'mining-productivity-2', name: '采矿效率 2', desc: '所有采矿机速度再 +25%', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 80, time: 20, prereq: ['mining-productivity', 'chemical-science'], unlocks: [], miningBonus: 0.25 },
      { id: 'rocket-silo', name: '火箭发射井', desc: '解锁火箭发射井及火箭零件：低密度结构、火箭燃料、火箭控制单元', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['chemical-science'], unlocks: ['rocket-silo', 'lds', 'rocket-fuel', 'rcu'] },
      { id: 'logistics-2', name: '物流学 2', desc: '解锁高速传送带（2 倍速）和高速地下传送带（最远 7 格）', packs: { 'red-science': 1, 'green-science': 1 }, count: 60, time: 15, prereq: ['logistics', 'logistic-science'], unlocks: ['fast-belt', 'fast-underground'] },
      { id: 'advanced-material-processing', name: '高级材料处理', desc: '解锁钢炉（2 倍速，烧燃料）', packs: { 'red-science': 1, 'green-science': 1 }, count: 75, time: 15, prereq: ['steel-processing', 'logistic-science'], unlocks: ['steel-furnace'] },
      { id: 'stack-inserter', name: '堆叠机械臂', desc: '解锁堆叠机械臂（每次搬 4 个同种物品）', packs: { 'red-science': 1, 'green-science': 1 }, count: 100, time: 15, prereq: ['fast-inserter', 'advanced-electronics'], unlocks: ['stack-inserter'] },
      { id: 'logistics-3', name: '物流学 3', desc: '解锁极速传送带（3 倍速）和极速地下传送带（最远 9 格）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['logistics-2', 'chemical-science'], unlocks: ['express-belt', 'express-underground'] },
      { id: 'advanced-material-processing-2', name: '高级材料处理 2', desc: '解锁电炉（3x3，2 倍速，用电）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['advanced-material-processing', 'chemical-science'], unlocks: ['electric-furnace'] },
      { id: 'automation-3', name: '自动化 3', desc: '解锁组装机 3（速度 1.25）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 120, time: 20, prereq: ['automation-2', 'chemical-science'], unlocks: ['assembler-3'] },
      { id: 'solar-energy', name: '太阳能', desc: '解锁太阳能板（白天最高 60kW，晚上不发电）', packs: { 'red-science': 1, 'green-science': 1 }, count: 100, time: 15, prereq: ['logistic-science', 'steel-processing'], unlocks: ['solar-panel'] },
      { id: 'electric-energy-distribution-1', name: '电力输送 1', desc: '解锁中型电线杆（覆盖 7x7，连线 9 格）和大型电线杆（连线 30 格）', packs: { 'red-science': 1, 'green-science': 1 }, count: 120, time: 15, prereq: ['logistic-science', 'steel-processing'], unlocks: ['medium-pole', 'big-pole'] },
      { id: 'accumulators', name: '蓄电池', desc: '解锁蓄电池（储存 5MJ，白天充电晚上放电）', packs: { 'red-science': 1, 'green-science': 1 }, count: 150, time: 15, prereq: ['solar-energy', 'oil-processing'], unlocks: ['accumulator'] },
      { id: 'electric-energy-distribution-2', name: '电力输送 2', desc: '解锁广域配电站（覆盖 18x18，连线 18 格）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['electric-energy-distribution-1', 'chemical-science'], unlocks: ['substation'] },
      { id: 'modules', name: '模块', desc: '解锁速度/节能/产能模块 1。模块插进组装机 2/3、电钻、电炉、化工厂等机器的模块槽：速度模块加速但更耗电，节能模块省电，产能模块额外产出（仅中间产品）', packs: { 'red-science': 1, 'green-science': 1 }, count: 100, time: 30, prereq: ['advanced-electronics'], unlocks: ['speed-module', 'efficiency-module', 'productivity-module'] },
      { id: 'advanced-electronics-2', name: '处理器', desc: '解锁硫酸（化工厂：硫磺 + 铁板）和处理器（蓝色电路）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 150, time: 20, prereq: ['chemical-science'], unlocks: ['sulfuric-acid', 'processing-unit'] },
      { id: 'production-science', name: '生产研究包', desc: '解锁生产研究包（电炉 + 产能模块 + 钢材 + 石头）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['modules', 'advanced-material-processing-2'], unlocks: ['purple-science'] },
      { id: 'utility-science', name: '效能研究包', desc: '解锁效能研究包（低密度结构 + 处理器 + 发动机）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['advanced-electronics-2', 'rocket-silo'], unlocks: ['yellow-science'] },
      { id: 'modules-2', name: '模块 2', desc: '解锁速度/节能/产能模块 2', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1, 'purple-science': 1 }, count: 150, time: 30, prereq: ['production-science', 'advanced-electronics-2'], unlocks: ['speed-module-2', 'efficiency-module-2', 'productivity-module-2'] },
      { id: 'modules-3', name: '模块 3', desc: '解锁速度/节能/产能模块 3', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1, 'purple-science': 1, 'yellow-science': 1 }, count: 200, time: 30, prereq: ['modules-2', 'utility-science'], unlocks: ['speed-module-3', 'efficiency-module-3', 'productivity-module-3'] },
      { id: 'space-science', name: '太空研究', desc: '解锁卫星。把卫星放进火箭发射井一起发射，会带回 1000 个太空研究包', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1, 'purple-science': 1, 'yellow-science': 1 }, count: 200, time: 30, prereq: ['utility-science', 'production-science', 'accumulators'], unlocks: ['satellite'] },
      { id: 'effect-transmission', name: '效果传输', desc: '解锁插件塔（3x3，2 个模块槽）：把自身模块效果的 50% 传给周围 9x9 范围内有模块槽的机器。不能装产能模块', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1, 'purple-science': 1 }, count: 75, time: 30, prereq: ['production-science', 'advanced-electronics-2'], unlocks: ['beacon'] },
      { id: 'cliff-explosives', name: '悬崖炸药', desc: '解锁悬崖炸药（煤 + 硫磺 + 铁板）。背包里有炸药时，用 ✋ 点悬崖或用 ⬚ 框选悬崖即可炸开 3x3 范围', packs: { 'red-science': 1, 'green-science': 1 }, count: 100, time: 15, prereq: ['oil-processing'], unlocks: ['cliff-explosives'] },
      { id: 'robotics', name: '机器人学', desc: '解锁电池（化工厂：硫酸 + 铁板 + 铜板）、电动机和飞行机器人框架', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['advanced-electronics-2'], unlocks: ['battery', 'electric-engine', 'flying-robot-frame'] },
      { id: 'construction-robotics', name: '建设机器人', desc: '解锁机器人指令平台、建设机器人、被动供货箱、仓储箱。指令平台 110x110 范围内的蓝图虚影由建设机器人用物流网络里的物品自动建造', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 100, time: 20, prereq: ['robotics'], unlocks: ['roboport', 'construction-robot', 'passive-provider-chest', 'storage-chest'] },
      { id: 'logistic-robotics', name: '物流机器人', desc: '解锁物流机器人和请求箱：物流机器人把供货箱/仓储箱里的物品送到请求箱（指令平台 50x50 范围内）', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 150, time: 20, prereq: ['robotics'], unlocks: ['roboport', 'logistic-robot', 'passive-provider-chest', 'storage-chest', 'requester-chest'] },
      { id: 'logistic-system', name: '物流系统', desc: '解锁主动供货箱：放进去的物品会被机器人主动搬到仓储箱', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1, 'yellow-science': 1 }, count: 200, time: 30, prereq: ['logistic-robotics', 'utility-science'], unlocks: ['active-provider-chest'] },
      { id: 'railway', name: '铁路', desc: '解锁铁轨、火车站、内燃机车和货运车厢。火车按时刻表在车站之间自动运行，停站时机械臂可以装卸车厢、给机车加燃料', packs: { 'red-science': 1, 'green-science': 1 }, count: 75, time: 30, prereq: ['logistics-2', 'engine'], unlocks: ['rail', 'train-stop', 'locomotive', 'cargo-wagon'] },
      { id: 'circuit-network', name: '电路网络', desc: '解锁电路导线、常量运算器和小灯。用 🔌 电线把箱子、传送带、机械臂、运算器、灯连起来：网络把箱子和传送带上的物品数量相加作为信号，机械臂/传送带/灯可以设置“信号 < 数值”之类的条件来开关', packs: { 'red-science': 1, 'green-science': 1 }, count: 100, time: 15, prereq: ['logistic-science'], unlocks: ['red-wire', 'constant-combinator', 'small-lamp'] },
      { id: 'nuclear-power', name: '核能', desc: '解锁离心机、铀处理/铀浓缩、铀燃料棒、核反应堆、热管、换热器和蒸汽轮机。铀矿在离出生点较远的地方（东边约 150 格有一片），只能用电力采矿机开采。反应堆加热 → 热管传热 → 换热器把水变成蒸汽 → 蒸汽轮机发电；相邻且都在运行的反应堆每个邻居 +100% 产热', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1 }, count: 200, time: 30, prereq: ['chemical-science'], unlocks: ['centrifuge', 'uranium-processing', 'uranium-enrichment', 'uranium-fuel-cell', 'nuclear-fuel-reprocessing', 'nuclear-reactor', 'heat-pipe', 'heat-exchanger', 'steam-turbine'] },
      { id: 'mining-productivity-inf', name: '采矿产能（无限）', desc: '每级让所有采矿机和抽油机额外产出 +10%（不消耗矿藏）。可无限研究，每级成本递增', packs: { 'red-science': 1, 'green-science': 1, 'blue-science': 1, 'purple-science': 1, 'yellow-science': 1, 'white-science': 1 }, count: 100, time: 60, prereq: ['space-science', 'mining-productivity-2'], unlocks: [], infinite: true, miningProductivity: 0.1 },
    ] as Tech[]
  ).map((t) => [t.id, t]),
);

export const BALANCE = {
  beltSpeed: 1.875 / TPS, // tiles per tick
  beltSpacing: 0.25,
  /** Max distance from an underground entrance to its exit (4 tiles in between). */
  undergroundRange: 5,
  splitterBuffer: 2,
  /** Ticks between construction-drone builds of ghosts. */
  ghostBuildTicks: 6,
  maxBlueprints: 12,
  inserterSwingTicks: 36,
  fastInserterSwingTicks: 12,
  fastInserterPower: 46e3,
  drillPower: 150e3, // W
  drillSpeed: 0.25, // items per second
  electricDrillPower: 90e3,
  electricDrillSpeed: 0.5,
  furnacePower: 90e3,
  furnaceSpeed: 1,
  assemblerSpeed: 0.5,
  assemblerPower: 75e3,
  assembler2Speed: 0.75,
  assembler2Power: 150e3,
  generatorPower: 900e3,
  labPower: 60e3,
  labPackCap: 10,
  poleReach: 7.5,
  /** Supply radius: a pole powers machines touching the (2r+1)x(2r+1) square around it. */
  poleSupply: 2,
  manualMineSeconds: 1,
  /** One tap mines this many ores, then stops (tap again for more). */
  manualMineBatch: 10,
  playerSlots: 80,
  chestSlots: 16,
  steelChestSlots: 32,
  maxOfflineSeconds: 600,
  pumpjackPower: 90e3,
  pumpjackSpeed: 1,
  refineryPower: 300e3,
  refinerySpeed: 1,
  chemPlantPower: 200e3,
  chemPlantSpeed: 1,
  siloPower: 250e3,
  /** Seconds to build one rocket part. */
  rocketPartTime: 3,
  rocketParts: 20,
  /** Ticks the launch animation lasts. */
  launchTicks: 240,
};

/** Ingredients for one rocket part, consumed inside the silo. */
export const ROCKET_PART: Record<string, number> = { lds: 1, 'rocket-fuel': 1, rcu: 1 };

/** `supply`: tiles beyond the pole's own footprint that it powers; `reach`: max wire length between pole centres. */
export const POLE_SPECS: Record<string, { supply: number; reach: number }> = {
  pole: { supply: 2, reach: 7.5 },
  'medium-pole': { supply: 3, reach: 9 },
  'big-pole': { supply: 1, reach: 30 },
  substation: { supply: 8, reach: 18 },
};

export const SOLAR = {
  peak: 60e3,
  /** Full day-night cycle length in ticks (7 minutes). */
  dayTicks: 7 * 60 * TPS,
};

export const ACCUMULATOR = {
  capacity: 5e6,
  rate: 300e3,
};

/**
 * Daylight (0..1) at a point of the day cycle, like Factorio: 50% full day,
 * 20% dusk, 10% night, 20% dawn.
 */
export function daylightAt(tick: number): number {
  const p = (tick % SOLAR.dayTicks) / SOLAR.dayTicks;
  if (p < 0.5) return 1;
  if (p < 0.7) return 1 - (p - 0.5) / 0.2;
  if (p < 0.8) return 0;
  return (p - 0.8) / 0.2;
}

export interface InserterSpec {
  /** Ticks per half swing. */
  swing: number;
  /** Watts (0 = needs no power). */
  power: number;
  /** Tiles between the inserter and its pickup/drop tiles. */
  reach: number;
  /** Max items per swing. */
  stack: number;
  /** Only moves the configured item. */
  filter?: boolean;
}

export const INSERTER_SPECS: Record<string, InserterSpec> = {
  inserter: { swing: 36, power: 0, reach: 1, stack: 1 },
  'fast-inserter': { swing: 12, power: 46e3, reach: 1, stack: 1 },
  'long-inserter': { swing: 26, power: 20e3, reach: 2, stack: 1 },
  'filter-inserter': { swing: 12, power: 53e3, reach: 1, stack: 1, filter: true },
  'stack-inserter': { swing: 12, power: 133e3, reach: 1, stack: 4 },
};

export const FURNACE_SPECS: Record<string, { speed: number; power: number; electric: boolean }> = {
  furnace: { speed: 1, power: 90e3, electric: false },
  'steel-furnace': { speed: 2, power: 90e3, electric: false },
  'electric-furnace': { speed: 2, power: 180e3, electric: true },
};

export const ASSEMBLER_SPECS: Record<string, { speed: number; power: number; category: 'craft' | 'refine' | 'chem' | 'centrifuge' }> = {
  assembler: { speed: 0.5, power: 75e3, category: 'craft' },
  'assembler-2': { speed: 0.75, power: 150e3, category: 'craft' },
  'assembler-3': { speed: 1.25, power: 375e3, category: 'craft' },
  refinery: { speed: 1, power: 300e3, category: 'refine' },
  'chemical-plant': { speed: 1, power: 200e3, category: 'chem' },
  centrifuge: { speed: 1, power: 350e3, category: 'centrifuge' },
};

/** Module effects as fractions: speed/energy are relative changes, prod is extra output. */
export interface ModuleEffect {
  speed: number;
  energy: number;
  prod: number;
}

export const MODULES: Record<string, ModuleEffect> = {
  'speed-module': { speed: 0.2, energy: 0.5, prod: 0 },
  'speed-module-2': { speed: 0.3, energy: 0.6, prod: 0 },
  'speed-module-3': { speed: 0.5, energy: 0.7, prod: 0 },
  'efficiency-module': { speed: 0, energy: -0.3, prod: 0 },
  'efficiency-module-2': { speed: 0, energy: -0.4, prod: 0 },
  'efficiency-module-3': { speed: 0, energy: -0.5, prod: 0 },
  'productivity-module': { speed: -0.05, energy: 0.4, prod: 0.04 },
  'productivity-module-2': { speed: -0.1, energy: 0.6, prod: 0.06 },
  'productivity-module-3': { speed: -0.15, energy: 0.8, prod: 0.1 },
};
export const MODULE_ITEMS: readonly string[] = Object.keys(MODULES);

/** Module slots per building (others have none). */
export const MODULE_SLOTS: Partial<Record<EntityType, number>> = {
  'assembler-2': 2,
  'assembler-3': 4,
  'electric-drill': 3,
  'electric-furnace': 2,
  refinery: 3,
  'chemical-plant': 3,
  lab: 2,
  pumpjack: 2,
  'rocket-silo': 4,
  centrifuge: 2,
  beacon: 2,
};

/** Beacons share half of their module effects with machines whose footprint touches the area `range` tiles around them. */
export const BEACON = { power: 480e3, range: 3, effectivity: 0.5 };

/** Productivity modules only work on intermediate products (not buildings, modules or the satellite). */
export function productivityAllowed(recipeId: string | null): boolean {
  const r = recipeId ? RECIPES[recipeId] : undefined;
  if (!r) return false;
  const out = Object.keys(r.out)[0];
  return ITEMS[out]?.shape !== 'building' && !MODULES[out] && out !== 'satellite';
}

/** Space science packs returned by a rocket launched with a satellite. */
export const SATELLITE_PACKS = 1000;

/**
 * Steam power, in Factorio's fluid units: one pump feeds 20 boilers, one boiler feeds 2 engines.
 * Fluids flow directly between touching buildings (pump → boiler ↔ boiler, boiler → engine ↔ engine).
 */
export const STEAM = {
  pumpRate: 1200, // water per second
  boilerPower: 1.8e6, // fuel burnt while boiling (W)
  boilerRate: 60, // water → steam per second
  enginePower: 900e3, // max output (W)
  /** Energy in one unit of steam (J). */
  steamEnergy: 30e3,
  capacity: 200,
};
/** Seconds to clear an obstacle by hand. */
export const OBSTACLE_SECONDS = { tree: 0.5, rock: 1.5 };

/**
 * Radar: keeps chunks within `nearby` (Chebyshev, in chunks) charted while powered, and slowly
 * scans uncharted chunks out to `range`, nearest first, spending `scanEnergy` per chunk.
 */
export const RADAR = { power: 300e3, nearby: 3, range: 14, scanEnergy: 3e6 };
/** Chunks charted around spawn in a new game (Chebyshev radius in chunks). */
export const START_CHART_RADIUS = 3;

/** Logistic chest behaviour. */
export type LogisticRole = 'passive' | 'active' | 'storage' | 'requester';
export const LOGISTIC_ROLE: Partial<Record<EntityType, LogisticRole>> = {
  'passive-provider-chest': 'passive',
  'active-provider-chest': 'active',
  'storage-chest': 'storage',
  'requester-chest': 'requester',
};

/**
 * Roboports: `logistic`/`construction` are half-widths of the square areas around the roboport centre.
 * Robots fly at `speed` tiles/tick (20% without power) carrying up to `cargo` items.
 */
export const ROBOPORT = {
  logistic: 25,
  construction: 55,
  power: 50e3,
  /** Extra draw per robot in flight from this roboport (charging). */
  robotPower: 20e3,
  robotSlots: 100,
  speed: 3 / TPS,
  cargo: 4,
  maxRequests: 4,
  /** Ticks between dispatch passes. */
  schedule: 10,
};

/** Circuit network: max wire length between entity centres, signals per constant combinator, lamp power. */
export const CIRCUIT = { reach: 9, combinatorSignals: 4, lampPower: 5e3 };

/**
 * Nuclear power. Temperatures in °C, heat capacities in J/°C.
 * A reactor heats itself; heat flows to touching heat pipes / exchangers / reactors;
 * exchangers above `workTemp` boil water into the same steam that boilers make.
 */
export const NUCLEAR = {
  reactorPower: 40e6,
  /** Extra heat per touching reactor that is also burning fuel. */
  neighbourBonus: 1,
  fuelCellEnergy: 8e9,
  maxTemp: 1000,
  workTemp: 500,
  ambient: 15,
  reactorHeatCap: 10e6,
  pipeHeatCap: 1e6,
  exchangerHeatCap: 1e6,
  exchangerPower: 10e6,
  turbinePower: 5.8e6,
  /** Fraction of the temperature gap closed between two touching heat buildings per tick. */
  conduction: 0.25,
};

/** Trains: speeds in tiles/tick. One car per rail tile. */
export const TRAIN = {
  maxSpeed: 0.2,
  accel: 0.003,
  brake: 0.006,
  power: 600e3,
  wagonSlots: 40,
  /** Ticks between attempts to find / reserve a route. */
  retry: 30,
};

export interface Goal {
  text: string;
  /** Produce `count` of `item` (or of any of `anyOf`, summed) in total, finish research `tech` ('*' = all research), or launch rockets. */
  item?: string;
  anyOf?: string[];
  count?: number;
  tech?: string;
  launch?: number;
}

export const GOALS: Goal[] = [
  { item: 'stone', count: 10, text: '手动采集 10 块石头（点击石头矿）' },
  { item: 'furnace', count: 1, text: '制造 1 个石炉' },
  { item: 'iron-ore', count: 30, text: '获得 30 个铁矿（试试采矿机）' },
  { item: 'iron-plate', count: 50, text: '冶炼 50 块铁板' },
  { item: 'copper-plate', count: 30, text: '冶炼 30 块铜板' },
  { item: 'iron-gear', count: 20, text: '制造 20 个齿轮' },
  { item: 'circuit', count: 20, text: '制造 20 块电路板' },
  { anyOf: ['generator', 'steam-engine'], count: 1, text: '造发电机或蒸汽机，用电线杆给组装机供电' },
  { item: 'red-science', count: 10, text: '生产 10 个自动化研究包' },
  { tech: 'electric-mining', text: '在研究中心完成研究：电力采矿' },
  { tech: 'logistics', text: '完成研究：物流学（地下传送带、分流器）' },
  { item: 'iron-plate', count: 1000, text: '累计生产 1000 块铁板' },
  { tech: 'logistic-science', text: '完成研究：物流研究包' },
  { item: 'circuit', count: 500, text: '累计生产 500 块电路板' },
  { item: 'green-science', count: 50, text: '生产 50 个物流研究包' },
  { tech: 'oil-processing', text: '完成研究：石油处理（原油在出生点北方）' },
  { item: 'plastic', count: 100, text: '生产 100 块塑料' },
  { item: 'blue-science', count: 50, text: '生产 50 个化工研究包' },
  { tech: 'rocket-silo', text: '完成研究：火箭发射井' },
  { launch: 1, text: '建造火箭并发射！（通关）' },
  { item: 'productivity-module', count: 1, text: '制造 1 个产能模块，插进机器的模块槽试试' },
  { item: 'purple-science', count: 50, text: '生产 50 个生产研究包' },
  { item: 'yellow-science', count: 50, text: '生产 50 个效能研究包' },
  { item: 'white-science', count: 1000, text: '发射载有卫星的火箭，带回太空研究包' },
  { tech: '*', text: '完成全部研究（无限研究除外）' },
];
