# LEONIDA 机位地图 · GTA6 拍照留言系统

基于 GTA VI 官方 Leonida 地图的玩家拍照机位分享社区。玩家可以注册登录后，在地图上标记自己的独家拍照机位、上传实拍照片，并给其他玩家留下拍摄指引。

> 在线体验地址：`<部署后填写>`　|　GitHub 仓库：`<推送后填写>`

## 功能特性

| 需求 | 实现 |
|---|---|
| ① 登录注册 + 未登录仅浏览 | 密码注册/登录（scrypt 加盐哈希 + HttpOnly Session Cookie）；未登录可浏览全部机位与详情，但添加/点赞/删除会引导登录 |
| ② 前后端交互 | Node.js + Express REST API，前端 Fetch 调用，会话与数据全部经服务端校验 |
| ③ GTA6 高清交互地图 | 使用 Rockstar 官方 Leonida 地图原图（5775×7900 可打印版压缩为 Web 版），Leaflet 实现缩放/拖拽/定位 |
| ④ 地图点击图标照片留言 | 地图上有相机图标标记，点击查看机位详情；登录后点击"添加拍照机位"→在地图上选点→填写指引并上传照片发布 |
| 演示照片 | 5 个官方示例机位配有 Rockstar 官方游戏实机截图（Vice City 天际线、海岸、沼泽、群岛、港口），见 `public/assets/spots/` |
| ⑤ 管理员审核系统 | 管理员后台审核玩家机位（通过/拒绝）、管理玩家账号（违规计数/手动封禁/解封）；玩家发布机位进入待审核，审核通过后才展示在地图；累计 3 次违规自动封禁 |
| ⑥ 审核进度模块 | 玩家在「我的机位」中查看每个机位的审核状态与时间线（已提交 → 审核中 → 已通过/已拒绝），拒绝时可查看原因 |

额外功能：按区域筛选、关键词搜索、点赞、删除自己的机位、图片上传校验（类型 + 5MB 限制）。

## 管理员账号

管理员账号在**首次启动时自动创建**，用户名固定为 `admin`，密码来源有两种：

1. **设置环境变量 `ADMIN_PASSWORD`**（推荐用于线上部署）：启动时用该密码创建管理员。
2. **不设置环境变量**：启动时随机生成 12 位密码，打印在控制台，并写入 `data/admin-credentials.json`。查看该文件即可获得密码。

```bash
# 方式 1：指定密码
ADMIN_PASSWORD=你的密码 npm start

# 方式 2：随机生成
npm start
# 然后查看 data/admin-credentials.json
```

登录成功后，顶栏会出现「🛡️ 管理后台」按钮。首次启动会自动生成一条待审核机位供演示。

> 安全说明：源码中**不含任何硬编码密码**。`data/` 下的用户数据、会话、管理员凭据均被 `.gitignore` 排除，不会进入版本库。

## 运行方式

```bash
cd gta6-photo-map
npm install
npm start
```

然后访问 **http://localhost:3000**

**Windows 用户可直接双击 `start.bat` 一键启动**（会自动检测端口占用并在独立窗口运行服务）。

> 服务端口默认为 3000，可通过环境变量 `PORT` 修改：`PORT=8080 npm start`。
>
> ⚠️ 如果预览面板显示"无法访问此页面"，说明服务进程已停止（会话切换时可能被系统清理）。这不是代码被删除——所有代码文件都完好。重新运行 `npm start` 或双击 `start.bat` 后刷新页面即可。

## 部署到线上

本项目是 Node.js 全栈应用（含后端服务和文件持久化），**不能直接用 GitHub Pages 托管**（Pages 只支持静态站点）。推荐方式：

1. 把代码推送到 GitHub 仓库（本仓库即为此用途）。
2. 使用支持 Node.js 的平台托管，例如 **Render / Railway / Fly.io** 等，或任意可运行 Node 的云服务器：
   - 构建命令：`npm install`
   - 启动命令：`npm start`
   - 端口：读取环境变量 `PORT`（本应用已支持）
   - 建议设置环境变量 `ADMIN_PASSWORD` 以固定管理员密码。
3. 注意：`data/` 与 `public/uploads/` 为本地文件存储，单实例部署可正常工作；多实例或需要长期持久化时，建议改为云数据库 + 对象存储。

## 技术栈

- **后端**：Node.js + Express + Multer，数据以 JSON 文件持久化在 `data/`
- **前端**：原生 HTML/CSS/JS + Leaflet 1.9.4（已本地化，无需 CDN）
- **地图素材**：Rockstar Games 官方 Leonida 地图，Web 优化版在 `public/assets/leonida-map.jpg`

## 目录结构

```
gta6-photo-map/
├── server.js                 后端服务与 API
├── public/
│   ├── index.html            页面结构
│   ├── style.css             样式
│   ├── app.js                前端逻辑
│   ├── assets/leonida-map.jpg  官方地图 Web 版
│   ├── assets/spots/         官方实机演示照片（5 张）
│   ├── uploads/              用户上传照片（.gitkeep 占位，实际文件不入库）
│   └── vendor/               本地 Leaflet
├── data/                     运行时数据（首次启动自动生成，不入库）
│   ├── users.json            用户数据（含密码哈希）
│   ├── spots.json            机位留言数据
│   ├── sessions.json         会话数据
│   └── admin-credentials.json  管理员随机密码
├── .gitignore                排除依赖、隐私数据与临时文件
└── start.bat                 Windows 一键启动脚本
```

## API 一览

| 方法 | 路径 | 说明 | 需登录 |
|---|---|---|---|
| POST | `/api/auth/register` | 注册 | 否 |
| POST | `/api/auth/login` | 登录 | 否 |
| POST | `/api/auth/logout` | 登出 | 否 |
| GET | `/api/auth/me` | 当前用户 | 否 |
| GET | `/api/spots` | 获取已审核通过的机位 | 否 |
| POST | `/api/spots` | 发布机位（进入待审核） | 是 |
| DELETE | `/api/spots/:id` | 删除自己的机位 | 是 |
| POST | `/api/spots/:id/like` | 点赞/取消点赞 | 是 |
| GET | `/api/my/spots` | 我的机位与审核进度 | 是 |
| GET | `/api/admin/stats` | 管理后台统计 | 管理员 |
| GET | `/api/admin/spots?status=` | 机位审核列表 | 管理员 |
| POST | `/api/admin/spots/:id/approve` | 审核通过 | 管理员 |
| POST | `/api/admin/spots/:id/reject` | 审核拒绝（可标记违规） | 管理员 |
| GET | `/api/admin/users` | 玩家账号列表 | 管理员 |
| POST | `/api/admin/users/:id/ban` | 封禁账号 | 管理员 |
| POST | `/api/admin/users/:id/unban` | 解封账号（清零违规） | 管理员 |

## 说明

- 地图图片版权归 Rockstar Games 所有，仅用于演示。
- 机位初始数据中的 5 条为官方区域示例（Vice City / Vice Beach / Grassrivers / Leonida Keys / Port Gellhorn），由系统账号发布，每条都配有官方实机截图。
- 注册/登录请求带 8 秒超时与明确的错误提示；若服务未启动，界面会提示运行 `npm start` 后刷新。
- 仓库不含任何真实用户数据：`data/*.json` 与用户上传照片均由 `.gitignore` 排除，新克隆者首次启动会自动生成干净的种子数据。
