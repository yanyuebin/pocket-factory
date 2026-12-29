# 口袋工厂 Pocket Factory

一款受《异星工厂 Factorio》启发、为 **iPhone 竖屏** 设计的自动化工厂游戏（Web PWA，可添加到主屏幕全屏离线游玩）。

> 个人学习项目：玩法机制参考 Factorio，美术（全部程序化绘制）、名称与代码均为原创。

- 设计文档（PM + 架构）：[docs/DESIGN.md](docs/DESIGN.md)

## 玩法

**阶段一：燃料时代**

- 手动采集矿石 → 手工合成（缺少的中间产物自动先做）
- 燃料采矿机 → 石炉冶炼 → 传送带 / 机械臂物流

**阶段二：电力与研究**

- 燃煤发电机 + 电线杆组成电网（放置时显示供电范围与连线范围），组装机、电力采矿机、快速机械臂、研究中心需要电
- 研究中心消耗研究包研究 7 项科技，解锁电力采矿机、地下传送带/分流器、快速机械臂、钢材/钢箱、物流研究包、组装机 2、采矿效率

**阶段三：物流与蓝图**

- 双车道传送带（弯道保持车道、侧面汇入）、地下传送带（最远 5 格，自动配对）、1x1 三向分流器（可设过滤）
- 📋 蓝图：框选复制 → 拖动摆放 / ⟳ 旋转 → ✔ 放置成虚影，建造无人机用背包物品自动建造；可一键制造缺少的物品

**通用**

- 16 个里程碑目标，最终目标：完成全部研究
- 自动保存；离开后再打开会补算最多 10 分钟的产量

| 操作 | 手势 |
|---|---|
| 平移 / 缩放 | 单指拖动 / 双指捏合（桌面：拖动 / 滚轮） |
| 手动采集、查看机器 | ✋ 工具下点击矿或机器 |
| 建造 | 底栏选择建筑后点击地图；传送带、机械臂可拖动连续铺设 |
| 旋转 | ⟳ 按钮，或点击同类建筑（桌面：R 键） |
| 拆除 | 🗑 工具点击或拖动 |
| 研究 | 底栏 🔬 选择科技 |
| 蓝图 | 底栏 📋 → 框选新蓝图（单指拖动框选）→ 点击/拖动摆放 → ✔ 放置 |

## 开发（Windows / macOS / Linux 均可）

需要 Node.js 20+。

```bash
npm install
npm run dev        # 本地开发，终端会显示局域网地址
npm test           # 核心模拟单元测试
npm run build      # 类型检查 + 生产构建到 dist/
npm run icons      # 重新生成 PNG 图标
```

## 在 iPhone 上玩

**方式一：局域网（开发调试）**

1. 电脑运行 `npm run dev`，记下 `Network: http://<电脑IP>:5173/`。
2. iPhone 连接同一 Wi-Fi，用 Safari 打开该地址（Windows 防火墙首次可能需要允许 Node.js 访问专用网络）。

**方式二：GitHub Pages（推荐，HTTPS + 离线）**

1. 在 GitHub 新建仓库并推送本项目：
   ```bash
   git remote add origin https://github.com/<你的用户名>/pocket-factory.git
   git push -u origin main
   ```
2. 仓库 Settings → Pages → Source 选择 **GitHub Actions**。推送后工作流会自动测试、构建并部署。
3. iPhone Safari 打开 `https://<你的用户名>.github.io/pocket-factory/` → 分享按钮 → **添加到主屏幕**。之后从主屏幕图标启动即为全屏 App，可离线游玩。

**方式三：原生 App（后续）**：用 Capacitor 包装，在云端 macOS（GitHub Actions macOS runner / Codemagic）构建并通过 TestFlight 安装，需要 Apple 开发者账号。

## 项目结构

```
src/core/      纯逻辑模拟（无 DOM，可单测）：数据表、世界生成、实体、背包、存档
src/render/    Canvas 2D 渲染与相机
src/input/     触控/鼠标手势
src/ui/        HUD、面板、样式
src/main.ts    游戏循环（固定 60 UPS）、自动保存、离线补算
tests/         Vitest 单元测试
```
