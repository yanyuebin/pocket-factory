import { BALANCE, BUILD_ORDER, CRAFT_RECIPES, ENTITIES, GOALS, ITEMS, RECIPES, TECHS } from '../core/data';
import type { Dir, EntityType } from '../core/data';
import {
  Assembler,
  Belt,
  Chest,
  Entity,
  Furnace,
  Generator,
  Inserter,
  Lab,
  MiningDrill,
  BurnerDrill,
  STATUS_TEXT,
} from '../core/entities';
import { Game } from '../core/game';
import type { InputHandlers } from '../input/input';
import type { Overlay } from '../render/renderer';

export type Tool = { kind: 'hand' } | { kind: 'build'; type: EntityType } | { kind: 'delete' };
type Panel = 'none' | 'inventory' | 'entity' | 'menu' | 'research';

export interface HudActions {
  save(): void;
  newGame(): void;
}

const DIR_NAMES = ['↑', '→', '↓', '←'];

const TOOL_LABEL: Record<EntityType, string> = {
  belt: '传送带',
  inserter: '机械臂',
  'fast-inserter': '快速臂',
  'burner-drill': '燃料钻',
  'electric-drill': '电钻',
  furnace: '石炉',
  chest: '铁箱',
  'steel-chest': '钢箱',
  assembler: '组装机',
  'assembler-2': '组装机2',
  generator: '发电机',
  pole: '电线杆',
  lab: '研究中心',
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function icon(id: string, cls = ''): string {
  const d = ITEMS[id];
  if (!d) return '';
  return `<span class="ico ico-${d.shape} ${cls}" style="--c:${d.color}">${esc(d.short)}</span>`;
}

function fmt(n: number): string {
  return n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function watts(w: number): string {
  return w >= 1e6 ? `${(w / 1e6).toFixed(2)} MW` : `${Math.round(w / 1e3)} kW`;
}

function packsHtml(packs: Record<string, number>): string {
  return Object.entries(packs)
    .map(([id, n]) => `${icon(id, 'tiny')}${n > 1 ? `×${n}` : ''}`)
    .join(' ');
}

export class Hud {
  tool: Tool = { kind: 'hand' };
  dir: Dir = 1;
  panel: Panel = 'none';
  selected: Entity | null = null;
  overlay: Overlay = { ghost: null, selected: null, deleteMode: false, showPower: false };

  private top: HTMLElement;
  private status: HTMLElement;
  private sheet: HTMLElement;
  private toolbar: HTMLElement;
  private toasts: HTMLElement;
  private sigs = new Map<HTMLElement, string>();
  private lastRefresh = 0;
  private dragLast: [number, number] | null = null;

  constructor(
    root: HTMLElement,
    private game: () => Game,
    private actions: HudActions,
  ) {
    root.innerHTML = `
      <div id="top"></div>
      <div id="status"></div>
      <div id="toasts"></div>
      <div id="sheet" hidden></div>
      <div id="toolbar"></div>`;
    this.top = root.querySelector('#top')!;
    this.status = root.querySelector('#status')!;
    this.sheet = root.querySelector('#sheet')!;
    this.toolbar = root.querySelector('#toolbar')!;
    this.toasts = root.querySelector('#toasts')!;
    root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (el) this.act(el.dataset.act!, el.dataset);
    });
    this.refresh(true);
  }

  // ------------------------------------------------------------------ public

  toast(msg: string) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild!.remove();
    setTimeout(() => el.classList.add('out'), 2200);
    setTimeout(() => el.remove(), 2700);
  }

  setTool(tool: Tool) {
    this.tool = tool;
    this.overlay.deleteMode = tool.kind === 'delete';
    if (tool.kind !== 'hand' && this.panel !== 'none') this.closePanel();
    this.refresh(true);
  }

  rotateTool() {
    if (this.selected && this.panel === 'entity' && ENTITIES[this.selected.type].rotatable) {
      this.game().rotate(this.selected);
      return;
    }
    this.dir = ((this.dir + 1) % 4) as Dir;
    if (this.overlay.ghost) this.overlay.ghost.dir = this.dir;
    this.refresh(true);
  }

  closePanel() {
    this.panel = 'none';
    this.selected = null;
    this.overlay.selected = null;
    this.refresh(true);
  }

  /** Called every animation frame. */
  frame(now: number) {
    const g = this.game();
    while (g.events.length) this.toast(g.events.shift()!);
    if (this.selected && !g.entities.has(this.selected.id)) this.closePanel();
    const t = this.tool;
    this.overlay.showPower =
      (t.kind === 'build' && !!ENTITIES[t.type].power) || (this.selected !== null && !!ENTITIES[this.selected.type].power);
    if (now - this.lastRefresh > 150) {
      this.lastRefresh = now;
      this.refresh(false);
    }
    this.updateBars();
  }

  // ------------------------------------------------------------------ input

  readonly handlers: InputHandlers = {
    onTap: (wx, wy) => this.tap(Math.floor(wx), Math.floor(wy)),
    onDragStart: (wx, wy) => {
      const t = this.tool;
      const drag = t.kind === 'delete' || (t.kind === 'build' && ENTITIES[t.type].size === 1);
      if (!drag) return false;
      const tx = Math.floor(wx);
      const ty = Math.floor(wy);
      this.dragLast = [tx, ty];
      this.applyDragAt(tx, ty, null);
      return true;
    },
    onDragMove: (wx, wy) => {
      if (!this.dragLast) return;
      const tx = Math.floor(wx);
      const ty = Math.floor(wy);
      // Walk tile by tile so fast swipes leave no gaps.
      while (this.dragLast && (this.dragLast[0] !== tx || this.dragLast[1] !== ty)) {
        const [lx, ly]: [number, number] = this.dragLast;
        const ddx = tx - lx;
        const ddy = ty - ly;
        let d: Dir;
        if (Math.abs(ddx) >= Math.abs(ddy)) d = ddx > 0 ? 1 : 3;
        else d = ddy > 0 ? 2 : 0;
        const nx: number = lx + (d === 1 ? 1 : d === 3 ? -1 : 0);
        const ny: number = ly + (d === 2 ? 1 : d === 0 ? -1 : 0);
        this.applyDragAt(nx, ny, d);
        if (this.dragLast) this.dragLast = [nx, ny];
      }
      this.updateGhost(tx, ty);
    },
    onDragEnd: () => {
      this.dragLast = null;
      this.overlay.ghost = null;
    },
    onPress: (wx, wy) => this.updateGhost(Math.floor(wx), Math.floor(wy)),
    onRelease: () => (this.overlay.ghost = null),
  };

  private updateGhost(tx: number, ty: number) {
    const t = this.tool;
    if (t.kind !== 'build') {
      this.overlay.ghost = null;
      return;
    }
    const [x, y] = Game.anchor(t.type, tx, ty);
    const g = this.game();
    const existing = g.entityAt(tx, ty);
    const ok = !g.canPlace(t.type, x, y) || (existing?.type === t.type && ENTITIES[t.type].rotatable);
    this.overlay.ghost = { type: t.type, x, y, dir: this.dir, ok };
  }

  private applyDragAt(tx: number, ty: number, moveDir: Dir | null) {
    const g = this.game();
    const t = this.tool;
    if (t.kind === 'delete') {
      const e = g.entityAt(tx, ty);
      if (e) g.remove(e);
      return;
    }
    if (t.kind !== 'build') return;
    if (t.type === 'belt' && moveDir !== null) {
      this.dir = moveDir;
      // Turn the previous belt so the line connects around corners.
      const prev = this.dragLast && g.entityAt(this.dragLast[0], this.dragLast[1]);
      if (prev instanceof Belt) g.rotate(prev, moveDir);
    }
    const existing = g.entityAt(tx, ty);
    if (existing) {
      if (existing.type === t.type && t.type === 'belt') g.rotate(existing, this.dir);
      return;
    }
    const res = g.place(t.type, tx, ty, this.dir);
    if (typeof res === 'string' && g.player.count(t.type) < 1) {
      this.toast(res);
      this.dragLast = null;
    }
  }

  private tap(tx: number, ty: number) {
    const g = this.game();
    const t = this.tool;
    const e = g.entityAt(tx, ty);
    if (t.kind === 'delete') {
      if (e) {
        g.remove(e);
        this.toast(`已拆除 ${ENTITIES[e.type].name}`);
      }
      return;
    }
    if (t.kind === 'build') {
      if (e && e.type === t.type && ENTITIES[t.type].rotatable) {
        g.rotate(e);
        this.dir = e.dir;
        return;
      }
      if (e) {
        this.select(e);
        return;
      }
      const [x, y] = Game.anchor(t.type, tx, ty);
      const res = g.place(t.type, x, y, this.dir);
      if (typeof res === 'string') this.toast(res);
      else if (g.player.count(t.type) === 0) this.setTool({ kind: 'hand' });
      return;
    }
    if (e) {
      this.select(e);
      return;
    }
    if (g.manual && g.manual.x === tx && g.manual.y === ty) {
      g.manual = null;
      return;
    }
    if (g.setManualMine(tx, ty)) {
      this.toast(`开始手动采集 ${ITEMS[g.world.resourceItem(tx, ty)!].name}`);
      return;
    }
    if (this.panel !== 'none') this.closePanel();
  }

  private select(e: Entity) {
    this.selected = e;
    this.overlay.selected = e;
    this.panel = 'entity';
    if (this.tool.kind !== 'hand') this.tool = { kind: 'hand' };
    this.refresh(true);
  }

  // ------------------------------------------------------------------ actions

  private act(act: string, data: DOMStringMap) {
    const g = this.game();
    const e = this.selected;
    switch (act) {
      case 'tool-hand':
        this.setTool({ kind: 'hand' });
        break;
      case 'tool-build': {
        const type = data.type as EntityType;
        if (this.tool.kind === 'build' && this.tool.type === type) this.setTool({ kind: 'hand' });
        else if (g.player.count(type) < 1) {
          const n = g.craftableCount(type, 1);
          if (n > 0 && g.craft(type)) this.toast(`背包里没有${ITEMS[type].name}，已加入制造队列`);
          else this.toast(`没有${ITEMS[type].name}，材料也不够`);
        } else this.setTool({ kind: 'build', type });
        break;
      }
      case 'tool-delete':
        this.setTool(this.tool.kind === 'delete' ? { kind: 'hand' } : { kind: 'delete' });
        break;
      case 'rotate':
        this.rotateTool();
        break;
      case 'open-inv':
        this.panel = this.panel === 'inventory' ? 'none' : 'inventory';
        this.selected = null;
        this.overlay.selected = null;
        if (this.tool.kind !== 'hand') this.tool = { kind: 'hand' };
        break;
      case 'open-menu':
        this.panel = this.panel === 'menu' ? 'none' : 'menu';
        break;
      case 'close':
        this.closePanel();
        return;
      case 'craft': {
        const n = Number(data.n ?? 1);
        const max = g.craftableCount(data.id!, n);
        if (max <= 0) this.toast('材料不足');
        else g.craft(data.id!, max);
        break;
      }
      case 'cancel-craft':
        g.cancelCrafting();
        break;
      case 'stop-mine':
        g.manual = null;
        break;
      case 'select-item': {
        const def = ITEMS[data.item!];
        if (def?.place) {
          this.panel = 'none';
          this.setTool({ kind: 'build', type: def.place });
          this.toast(`建造：${def.name}（拖动可连续放置 1x1 建筑）`);
        }
        break;
      }
      case 'remove':
        if (e) {
          g.remove(e);
          this.closePanel();
        }
        return;
      case 'put':
        if (e) {
          const n = g.transferToEntity(e, data.item!, data.n ? Number(data.n) : ITEMS[data.item!].stack);
          if (!n) this.toast('放不进去');
        }
        break;
      case 'take':
        if (e) g.takeFromEntity(e, data.item);
        break;
      case 'take-slot':
        if (e) g.takeSlot(e, data.slot as 'fuel' | 'input');
        break;
      case 'recipe':
        if (e instanceof Assembler) g.setRecipe(e, data.id === e.recipe ? null : data.id!);
        break;
      case 'open-research':
        this.panel = this.panel === 'research' ? 'none' : 'research';
        this.selected = null;
        this.overlay.selected = null;
        if (this.tool.kind !== 'hand') this.tool = { kind: 'hand' };
        break;
      case 'research':
        if (data.id === g.research) g.setResearch(null);
        else if (g.setResearch(data.id!)) this.toast(`开始研究：${TECHS[data.id!].name}（需要研究中心和研究包）`);
        break;
      case 'save':
        this.actions.save();
        this.toast('已保存');
        break;
      case 'new-game':
        if (confirm('开始新游戏？当前进度将被覆盖。')) this.actions.newGame();
        break;
      default:
        break;
    }
    this.refresh(true);
  }

  // ------------------------------------------------------------------ rendering

  private set(el: HTMLElement, html: string) {
    if (this.sigs.get(el) === html) return;
    this.sigs.set(el, html);
    el.innerHTML = html;
  }

  refresh(force: boolean) {
    if (force) this.sigs.clear();
    const g = this.game();
    this.set(this.top, this.renderTop(g));
    this.set(this.status, this.renderStatus(g));
    this.set(this.toolbar, this.renderToolbar(g));
    const body = this.panel === 'none' ? '' : this.renderPanel(g);
    this.sheet.hidden = !body;
    this.set(this.sheet, body);
  }

  private updateBars() {
    const g = this.game();
    const values: Record<string, number> = {};
    const job = g.craftQueue[0];
    values.craft = job ? 1 - job.ticks / job.total : 0;
    values.mine = g.manual?.progress ?? 0;
    const e = this.selected;
    if (e instanceof Furnace || e instanceof MiningDrill || e instanceof Assembler || e instanceof Lab) values.ent = e.progress;
    if (e instanceof Furnace || e instanceof BurnerDrill || e instanceof Generator) values.fuel = Math.min(1, e.burner.energy / 4e6);
    if (e?.net) values.power = e.net.satisfaction;
    if (g.research) values.research = (g.researchUnits[g.research] ?? 0) / TECHS[g.research].count;
    const gi = g.goalIndex();
    if (gi < GOALS.length) values.goal = g.goalProgress(GOALS[gi]);
    for (const bar of document.querySelectorAll<HTMLElement>('[data-bar]')) {
      const v = values[bar.dataset.bar!] ?? 0;
      (bar.firstElementChild as HTMLElement).style.width = `${(v * 100).toFixed(1)}%`;
    }
  }

  private renderTop(g: Game): string {
    const gi = g.goalIndex();
    let goal: string;
    if (gi >= GOALS.length) {
      goal = `<div class="goal done">🏆 全部目标完成！你已经是一名合格的工厂主了</div>`;
    } else {
      const cur = GOALS[gi];
      let count = '';
      if (cur.item) count = `${fmt(Math.min(g.produced[cur.item] ?? 0, cur.count!))}/${fmt(cur.count!)}`;
      else if (cur.tech === '*') count = `${g.researched.size}/${Object.keys(TECHS).length}`;
      else if (cur.tech) count = `${g.researchUnits[cur.tech] ?? 0}/${TECHS[cur.tech].count}`;
      goal = `<div class="goal"><div class="goal-text">🎯 ${gi + 1}/${GOALS.length} ${esc(cur.text)}
             <span class="dim">${count}</span></div>
             <div class="bar" data-bar="goal"><i></i></div></div>`;
    }
    return `${goal}<button class="round" data-act="open-menu" aria-label="菜单">☰</button>`;
  }

  private renderStatus(g: Game): string {
    let html = '';
    if (g.manual) {
      const item = g.world.resourceItem(g.manual.x, g.manual.y);
      html += `<div class="chip">⛏ 采集 ${item ? icon(item) : ''}<div class="bar small" data-bar="mine"><i></i></div>
        <button data-act="stop-mine">停止</button></div>`;
    }
    if (g.craftQueue.length) {
      const job = g.craftQueue[0];
      const out = Object.keys(RECIPES[job.recipe].out)[0];
      html += `<div class="chip">🔨 ${icon(out)} 队列 ${g.craftQueue.length}<div class="bar small" data-bar="craft"><i></i></div>
        <button data-act="cancel-craft">取消</button></div>`;
    }
    return html;
  }

  private renderToolbar(g: Game): string {
    const t = this.tool;
    const btn = (act: string, label: string, active: boolean, extra = '') =>
      `<button class="tool ${active ? 'on' : ''}" data-act="${act}" ${extra}>${label}</button>`;
    let html = btn('tool-hand', '<span class="emoji">✋</span><small>手</small>', t.kind === 'hand');
    for (const type of BUILD_ORDER) {
      const n = g.player.count(type);
      if (!n && !g.isUnlocked(type)) continue;
      html += btn(
        'tool-build',
        `${icon(type)}<small>${TOOL_LABEL[type]}</small><b class="badge ${n ? '' : 'zero'}">${fmt(n)}</b>`,
        t.kind === 'build' && t.type === type,
        `data-type="${type}"`,
      );
    }
    html += btn('rotate', `<span class="emoji">⟳</span><small>${DIR_NAMES[this.dir]}</small>`, false);
    html += btn('tool-delete', '<span class="emoji">🗑</span><small>拆除</small>', t.kind === 'delete');
    html += btn('open-research', `<span class="emoji">🔬</span><small>研究</small>${g.research ? '<b class="badge">…</b>' : ''}`, this.panel === 'research');
    html += btn('open-inv', '<span class="emoji">🎒</span><small>背包</small>', this.panel === 'inventory');
    return html;
  }

  private renderPanel(g: Game): string {
    if (this.panel === 'inventory') return this.renderInventory(g);
    if (this.panel === 'menu') return this.renderMenu(g);
    if (this.panel === 'research') return this.renderResearch(g);
    if (this.panel === 'entity' && this.selected) return this.renderEntity(g, this.selected);
    return '';
  }

  private head(title: string, extra = ''): string {
    return `<div class="sheet-head"><b>${title}</b>${extra}<span class="sp"></span><button class="round" data-act="close" aria-label="关闭">✕</button></div>`;
  }

  private renderInventory(g: Game): string {
    let recipes = '';
    for (const r of CRAFT_RECIPES) {
      if (!g.isUnlocked(r.id)) continue;
      const out = Object.keys(r.out)[0];
      const can = g.craftableCount(r.id, 99);
      const ing = Object.entries(r.in)
        .map(([id, n]) => `${icon(id, 'tiny')}${n}`)
        .join(' ');
      recipes += `<div class="card ${can ? '' : 'off'}">
        <button class="card-main" data-act="craft" data-id="${r.id}" data-n="1">${icon(out)}<span>${esc(r.name)}${r.out[out] > 1 ? `×${r.out[out]}` : ''}</span><b class="badge ${can ? '' : 'zero'}">${can >= 99 ? '99+' : can}</b></button>
        <div class="ing">${ing}</div>
        <button class="mini" data-act="craft" data-id="${r.id}" data-n="5">×5</button></div>`;
    }
    let items = '';
    for (const [id, n] of g.player.entries()) {
      items += `<button class="slot" data-act="select-item" data-item="${id}">${icon(id)}<b>${fmt(n)}</b><small>${esc(ITEMS[id].name)}</small></button>`;
    }
    return `${this.head('背包与制造', `<span class="dim">已用 ${g.player.usedSlots()}/${g.player.slots} 格</span>`)}
      <div class="section">制造（缺少的中间产物会自动先做）</div><div class="cards">${recipes}</div>
      <div class="section">物品（点击建筑物品可直接建造）</div><div class="slots">${items || '<span class="dim">空</span>'}</div>`;
  }

  private renderResearch(g: Game): string {
    let cur = '<div class="dim">未选择研究。选择下方科技，然后建造研究中心并放入研究包。</div>';
    if (g.research) {
      const t = TECHS[g.research];
      const labs = [...g.entities.values()].filter((e) => e instanceof Lab);
      const working = labs.filter((e) => e.status === 'working').length;
      cur = `<div class="tech cur"><b>${esc(t.name)}</b> <span class="dim">${g.researchUnits[t.id] ?? 0}/${t.count} · 每单位 ${packsHtml(t.packs)} · ${t.time}s</span>
        <div class="bar" data-bar="research"><i></i></div>
        <div class="dim">研究中心 ${working}/${labs.length} 台工作中</div></div>`;
    }
    let list = '';
    for (const t of Object.values(TECHS)) {
      const done = g.researched.has(t.id);
      const avail = g.techAvailable(t.id);
      const state = done ? '✅ 已完成' : t.id === g.research ? '🔬 研究中' : avail ? '可研究' : '🔒 需要先研究：' + t.prereq.filter((p) => !g.researched.has(p)).map((p) => TECHS[p].name).join('、');
      const unlocks = t.unlocks.map((r) => icon(Object.keys(RECIPES[r].out)[0], 'tiny')).join('');
      list += `<button class="tech ${done ? 'done' : ''} ${t.id === g.research ? 'sel' : ''}" data-act="research" data-id="${t.id}" ${done || !avail ? 'disabled' : ''}>
        <div><b>${esc(t.name)}</b> ${unlocks} <span class="dim">${state}</span></div>
        <div class="dim">${esc(t.desc)}</div>
        <div class="dim">${packsHtml(t.packs)} × ${t.count}${g.researchUnits[t.id] ? `（已完成 ${g.researchUnits[t.id]}）` : ''}</div></button>`;
    }
    return `${this.head('科技研究', `<span class="dim">已完成 ${g.researched.size}/${Object.keys(TECHS).length}</span>`)}${cur}
      <div class="section">科技树</div><div class="techs">${list}</div>`;
  }

  private renderMenu(g: Game): string {
    const gi = g.goalIndex();
    const goals = GOALS.map(
      (goal, i) => `<li class="${i < gi ? 'ok' : i === gi ? 'cur' : ''}">${g.goalDone(goal) ? '✅' : i === gi ? '🎯' : '⬜'} ${esc(goal.text)}</li>`,
    ).join('');
    const stats = Object.entries(g.produced)
      .filter(([id]) => ITEMS[id])
      .map(([id, n]) => `<span class="stat">${icon(id, 'tiny')} ${fmt(n)}</span>`)
      .join('');
    const minutes = Math.floor(g.tick / 3600);
    return `${this.head('菜单', `<span class="dim">游戏时间 ${minutes} 分钟</span>`)}
      <div class="row"><button class="wide" data-act="save">💾 立即保存</button><button class="wide danger" data-act="new-game">🆕 新游戏</button></div>
      <div class="section">目标</div><ul class="goals">${goals}</ul>
      <div class="section">累计产量</div><div class="stats">${stats || '<span class="dim">暂无</span>'}</div>
      <div class="section">操作说明</div>
      <ul class="help">
        <li>单指拖动平移，双指捏合缩放。</li>
        <li>✋ 手：点矿开始手动采集，点机器查看详情、加燃料、取产物。</li>
        <li>选中传送带/机械臂后，单指拖动可连续铺设，传送带会按拖动方向自动转弯。</li>
        <li>点击同类建筑可旋转；⟳ 设置放置方向。机械臂从背后抓取、放到箭头所指的前方。</li>
        <li>采矿机必须放在矿上，产物从黄色箭头一侧输出，可直接输出到熔炉或传送带。</li>
        <li>⚡ 电力：燃煤发电机烧煤发电；电线杆为周围 5x5 范围供电，相距 7.5 格内的电线杆自动连线。组装机、电力采矿机、快速机械臂、研究中心需要电。</li>
        <li>🔬 研究：在研究面板选择科技，研究中心放入研究包即可研究，完成后解锁新配方。</li>
        <li>游戏自动保存；离开后回来会补算最多 10 分钟的产量。</li>
      </ul>`;
  }

  private renderPower(e: Entity): string {
    if (!ENTITIES[e.type].power) return '';
    const net = e.net;
    if (!net) return `<div class="power warn">⚡ 未接入电网：在附近放置电线杆（覆盖 5x5 范围）</div>`;
    const pct = Math.round(net.satisfaction * 100);
    return `<div class="label">⚡ 电网满足率 ${pct}% · 发电能力 ${watts(net.capacity)} · 用电 ${watts(net.lastDemand)}</div>
      <div class="bar power" data-bar="power"><i></i></div>
      <div class="dim">本电网：${net.generators.length} 台发电机 · ${net.consumers.length} 台用电设备 · ${net.poles.length} 根电线杆</div>`;
  }

  private renderEntity(g: Game, e: Entity): string {
    const def = ENTITIES[e.type];
    const st = `<span class="st st-${e.status}">${STATUS_TEXT[e.status]}</span>`;
    const actions = `<div class="row">
      ${def.rotatable ? `<button class="wide" data-act="rotate">⟳ 旋转（${DIR_NAMES[e.dir]}）</button>` : ''}
      <button class="wide danger" data-act="remove">拆除</button></div>`;
    let body = '';

    const slot = (label: string, id: string | null, n: number, act = '', extra = '') =>
      `<button class="slot big" ${act ? `data-act="${act}"` : 'disabled'} ${extra}>${id ? icon(id) : '<span class="ico empty"></span>'}<b>${id ? fmt(n) : ''}</b><small>${label}</small></button>`;

    if (e instanceof Furnace || e instanceof BurnerDrill || e instanceof Generator) {
      body += `<div class="slots">${slot('燃料', e.burner.item, e.burner.count, 'take-slot', 'data-slot="fuel"')}`;
      if (e instanceof Furnace) {
        body += slot('原料', e.input.item, e.input.count, 'take-slot', 'data-slot="input"');
        body += slot('产物', e.output.item, e.output.count, 'take');
      }
      body += `</div><div class="label">燃烧</div><div class="bar fuel" data-bar="fuel"><i></i></div>`;
      if (!(e instanceof Generator)) body += `<div class="label">进度</div><div class="bar" data-bar="ent"><i></i></div>`;
      else body += `<div class="dim">当前输出 ${watts(e.output)} / 最大 ${watts(BALANCE.generatorPower)}</div>`;
    } else if (e instanceof MiningDrill) {
      body += `<div class="label">进度</div><div class="bar" data-bar="ent"><i></i></div>`;
    }
    if (e instanceof MiningDrill) {
      const [ox, oy] = e.outputTile();
      const target = g.entityAt(ox, oy);
      body += `<div class="dim">开采范围 ${e.area}x${e.area} · 速度 ${(e.speed * (1 + g.miningBonus())).toFixed(2)}/秒 · 输出到前方：${target ? ENTITIES[target.type].name : '（空地，请放置传送带/箱子/熔炉）'}</div>`;
    } else if (e instanceof Assembler) {
      const r = e.recipe ? RECIPES[e.recipe] : null;
      if (r) {
        const ins = Object.entries(r.in)
          .map(([id, n]) => slot(`需 ${n}`, id, e.inputs[id] ?? 0))
          .join('');
        const out = Object.keys(r.out)[0];
        body += `<div class="slots">${ins}<span class="arrow">→</span>${slot('产物', e.output.item ?? out, e.output.count, 'take')}</div>
          <div class="label">进度 · 制造速度 ${e.speed}</div><div class="bar" data-bar="ent"><i></i></div>`;
      }
      body += `<div class="section">选择配方</div><div class="slots">`;
      for (const rc of CRAFT_RECIPES) {
        if (!g.isUnlocked(rc.id)) continue;
        const out = Object.keys(rc.out)[0];
        body += `<button class="slot ${e.recipe === rc.id ? 'sel' : ''}" data-act="recipe" data-id="${rc.id}">${icon(out)}<small>${esc(rc.name)}</small></button>`;
      }
      body += '</div>';
    } else if (e instanceof Lab) {
      body += '<div class="slots">';
      for (const p of ['red-science', 'green-science']) body += slot(ITEMS[p].name, p, e.packs[p] ?? 0);
      body += '</div>';
      const t = g.research ? TECHS[g.research] : null;
      body += t
        ? `<div class="label">正在研究：${esc(t.name)}（${g.researchUnits[t.id] ?? 0}/${t.count}）· 本单位进度</div><div class="bar" data-bar="ent"><i></i></div>`
        : `<div class="power warn">未选择研究 <button class="mini" data-act="open-research">打开研究面板</button></div>`;
    } else if (e instanceof Chest) {
      body += '<div class="slots">';
      for (const [id, n] of e.inv.entries()) body += slot(ITEMS[id].name, id, n, 'take', `data-item="${id}"`);
      body += `</div><div class="dim">已用 ${e.inv.usedSlots()}/${e.inv.slots} 格 · 点击物品取出</div>`;
    } else if (e instanceof Belt) {
      body += `<div class="dim">方向 ${DIR_NAMES[e.dir]} · 上面有 ${e.items.length} 个物品</div>`;
    } else if (e instanceof Inserter) {
      body += `<div class="dim">从背后抓取，放到 ${DIR_NAMES[e.dir]} 方向。${e.held ? `手上：${ITEMS[e.held].name}` : ''}</div>`;
    } else if (e.type === 'pole') {
      body += `<div class="dim">为周围 5x5 范围内的设备供电，自动连接 ${BALANCE.poleReach} 格内的其它电线杆。</div>`;
    }
    body += this.renderPower(e);

    const accept = g.player.entries().filter(([id]) => e.canAccept(id));
    if (accept.length && !(e instanceof Belt)) {
      body += `<div class="section">从背包放入（点击放入 5 个）</div><div class="slots">`;
      for (const [id, n] of accept) {
        body += `<div class="put">${slot(ITEMS[id].name, id, n, 'put', `data-item="${id}" data-n="5"`)}
          <button class="mini" data-act="put" data-item="${id}">全部</button></div>`;
      }
      body += '</div>';
    }
    return `${this.head(def.name, st)}${body}${actions}`;
  }
}
