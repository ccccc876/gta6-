/**
 * GTA6 Leonida 拍照机位留言地图 - 后端服务（含管理员审核系统）
 * Node.js + Express + Multer, JSON 文件持久化
 *
 * 公开 API:
 *  POST /api/auth/register   注册
 *  POST /api/auth/login      登录
 *  POST /api/auth/logout     登出
 *  GET  /api/auth/me         当前用户
 *  GET  /api/spots           已审核通过的机位（公开，浏览模式）
 *  POST /api/spots           新增机位（需登录，进入待审核，含图片上传）
 *  DELETE /api/spots/:id     删除自己的机位（需登录）
 *  POST /api/spots/:id/like  点赞（需登录）
 *  GET  /api/my/spots        我的机位及审核进度（需登录）
 *
 * 管理员 API（需 admin 角色）:
 *  GET  /api/admin/stats                 概览统计
 *  GET  /api/admin/spots?status=pending  机位审核列表
 *  POST /api/admin/spots/:id/approve     审核通过
 *  POST /api/admin/spots/:id/reject      审核拒绝（可标记违规，累计 3 次自动封禁）
 *  GET  /api/admin/users                 玩家账号列表
 *  POST /api/admin/users/:id/ban         封禁账号
 *  POST /api/admin/users/:id/unban       解封账号
 */
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
// 信任反向代理（WorkBuddy 分享链接等），让 req.secure 能正确识别 https
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SPOTS_FILE = path.join(DATA_DIR, 'spots.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const UPLOADS_DIR = path.join(ROOT, 'public', 'uploads');
const VIOLATION_LIMIT = 3; // 违规次数达到该值自动封禁

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

/* ---------------- 持久化工具 ---------------- */
function readJSON(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error('读取失败', file, e.message);
    return fallback;
  }
}
function writeJSON(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

let users = readJSON(USERS_FILE, []);
let spots = readJSON(SPOTS_FILE, []);
let sessions = readJSON(SESSIONS_FILE, {});
// 底图版本设置：默认使用超清卫星版 v4
const MAP_VERSIONS = {
  v1: { id: 'v1', name: '经典版', file: '/assets/leonida-map-v1.jpg', width: 3200, height: 4377, desc: '原 3200×4377 地图' },
  v2: { id: 'v2', name: '官方高清版', file: '/assets/leonida-map-v2.jpg', width: 5775, height: 7900, desc: 'Rockstar 官方 5775×7900 地图，放大更清晰' },
  v3: { id: 'v3', name: '超清地形版', file: '/assets/leonida-map-v3.jpg', width: 8704, height: 11264, desc: 'GTADB 超清地形图 8704×11264，地形与路网细节丰富' },
  v4: { id: 'v4', name: '超清卫星版', file: '/assets/leonida-map-v4.jpg', width: 8704, height: 11264, desc: 'GTADB 超清卫星影像 8704×11264，真实俯视建筑细节（推荐）' }
};
let settings = readJSON(SETTINGS_FILE, {});
if (!MAP_VERSIONS[settings.mapVersion]) settings.mapVersion = 'v4';

/* ---------------- 数据迁移（兼容旧数据） ---------------- */
const scrypt = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: scrypt(pw, salt) };
}

// 管理员种子账号：密码优先取环境变量 ADMIN_PASSWORD，否则首次启动随机生成
// 随机密码写入 data/admin-credentials.json（该文件不进版本库），并在控制台打印一次
const ADMIN_USERNAME = 'admin';
const ADMIN_CRED_FILE = path.join(DATA_DIR, 'admin-credentials.json');
let admin = users.find(u => u.username.toLowerCase() === ADMIN_USERNAME);
if (!admin) {
  let adminPassword = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!adminPassword) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = crypto.randomBytes(12);
    adminPassword = Array.from(bytes, b => chars[b % chars.length]).join('');
    generated = true;
  }
  const { salt, hash } = hashPassword(adminPassword);
  admin = {
    id: 'u-admin', username: ADMIN_USERNAME, salt, hash,
    role: 'admin', banned: false, violations: 0,
    createdAt: Date.now()
  };
  users.push(admin);
  if (generated) {
    writeJSON(ADMIN_CRED_FILE, { username: ADMIN_USERNAME, password: adminPassword, createdAt: Date.now() });
    console.log(`\n========================================`);
    console.log(`管理员账号已创建（首次启动）`);
    console.log(`  用户名: ${ADMIN_USERNAME}`);
    console.log(`  密码:   ${adminPassword}`);
    console.log(`  也可查看 data/admin-credentials.json`);
    console.log(`========================================\n`);
  } else {
    console.log('已创建管理员账号（密码来自环境变量 ADMIN_PASSWORD）');
  }
}

// 为旧用户补齐字段
users.forEach(u => {
  if (!u.role) u.role = 'user';
  if (typeof u.banned !== 'boolean') u.banned = false;
  if (typeof u.violations !== 'number') u.violations = 0;
  if (!u.banReason) u.banReason = '';
  if (!u.bannedAt) u.bannedAt = null;
});

// 为旧机位补齐审核状态：已有数据一律视为已通过，新发布才需要审核
spots.forEach(s => {
  if (!s.status) s.status = 'approved';
  if (!s.reviewedAt) s.reviewedAt = s.createdAt || Date.now();
  if (!s.reviewedBy) s.reviewedBy = 'system';
  if (!s.rejectReason) s.rejectReason = '';
});
writeJSON(USERS_FILE, users);
writeJSON(SPOTS_FILE, spots);

/* ---------------- 种子数据（首次空库） ---------------- */
if (spots.length === 0) {
  const now = Date.now();
  spots = [
    {
      id: 'seed-1', userId: 'system', author: 'Leonida 官方向导',
      x: 62.5, y: 47.5, region: 'Vice City', title: '罪恶都市天际线日落机位',
      desc: '从 Vice City 东侧海滨大道向西拍摄，黄昏时 Neon 灯牌与海面晚霞同框，出片率极高。',
      tip: '黄金时段 18:00-19:30，使用低角度仰拍', tags: ['日落', '城市天际线', '经典机位'],
      image: '/assets/spots/vice-city-skyline.jpg', likes: [], createdAt: now - 86400000 * 3,
      status: 'approved', reviewedBy: 'system', reviewedAt: now - 86400000 * 3, rejectReason: ''
    },
    {
      id: 'seed-2', userId: 'system', author: 'Leonida 官方向导',
      x: 76.5, y: 44.5, region: 'Vice Beach', title: 'Vice Beach 粉蓝海岸线',
      desc: '标志性粉蓝配色海滩，正午阳光下的海水通透感最佳。沿着海岸线漫步，随手一拍就是明信片。',
      tip: '上午 10:00-12:00，顺光拍摄海水更蓝', tags: ['海滩', '粉蓝配色', '度假风'],
      image: '/assets/spots/vice-beach-coast.jpg', likes: [], createdAt: now - 86400000 * 2,
      status: 'approved', reviewedBy: 'system', reviewedAt: now - 86400000 * 2, rejectReason: ''
    },
    {
      id: 'seed-3', userId: 'system', author: 'Leonida 官方向导',
      x: 40.0, y: 69.0, region: 'Grassrivers', title: '草河沼泽空中栈道',
      desc: '驾驶水上飞机低空掠过 Grassrivers 沼泽，或用长焦压缩雾气与夕阳，营造佛罗里达湿地氛围感。',
      tip: '清晨薄雾时分，长焦镜头压缩空间', tags: ['自然', '沼泽', '氛围感'],
      image: '/assets/spots/grassrivers-swamp.jpg', likes: [], createdAt: now - 86400000,
      status: 'approved', reviewedBy: 'system', reviewedAt: now - 86400000, rejectReason: ''
    },
    {
      id: 'seed-4', userId: 'system', author: 'Leonida 官方向导',
      x: 20.0, y: 64.0, region: 'Leonida Keys', title: '群岛日落栈桥机位',
      desc: '木质栈桥延伸入海，日落时天空被染成橘粉色。站在栈桥尽头用广角低角度拍摄效果极佳。',
      tip: '日落前 30 分钟抵达，三脚架长曝光更出片', tags: ['群岛', '日落', '栈桥'],
      image: '/assets/spots/leonida-keys-pier.jpg', likes: [], createdAt: now - 43200000,
      status: 'approved', reviewedBy: 'system', reviewedAt: now - 43200000, rejectReason: ''
    },
    {
      id: 'seed-5', userId: 'system', author: 'Leonida 官方向导',
      x: 27.0, y: 36.0, region: 'Port Gellhorn', title: '盖尔霍恩港口工业风',
      desc: '老港口的集装箱与起重机充满粗犷工业感，黄昏时暖色光线打在锈蚀金属上层次丰富。',
      tip: '黄昏逆光剪影，或阴天拍冷调工业风', tags: ['工业风', '港口', '人像'],
      image: '/assets/spots/port-gellhorn.jpg', likes: [], createdAt: now - 21600000,
      status: 'approved', reviewedBy: 'system', reviewedAt: now - 21600000, rejectReason: ''
    }
  ];
  writeJSON(SPOTS_FILE, spots);
}

/* ---------------- 工具函数 ---------------- */
function verifyPassword(pw, salt, hash) {
  const h = scrypt(pw, salt);
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash));
}
function safeUser(u) {
  return {
    id: u.id, username: u.username, createdAt: u.createdAt,
    role: u.role || 'user', banned: !!u.banned, banReason: u.banReason || '',
    bannedAt: u.bannedAt || null, violations: u.violations || 0
  };
}
function getSessionUser(req) {
  const token = req.cookies?.gta6_session;
  if (!token || !sessions[token]) return null;
  const u = users.find(x => x.id === sessions[token].userId);
  return u || null;
}
function parseCookies(header = '') {
  const out = {};
  header.split(';').forEach(c => {
    const [k, v] = c.trim().split('=');
    if (k) out[k] = decodeURIComponent(v || '');
  });
  return out;
}
function requireAuth(req, res, next) {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: '请先登录后再操作' });
  if (user.banned) return res.status(403).json({ error: `账号已被封禁：${user.banReason || '违反社区规则'}` });
  req.user = user;
  next();
}
function requireAdmin(req, res, next) {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: '请先登录' });
  if (user.role !== 'admin') return res.status(403).json({ error: '需要管理员权限' });
  req.user = user;
  next();
}
function removeSpotImage(spot) {
  if (spot.image && spot.image.startsWith('/uploads/')) {
    const p = path.join(ROOT, 'public', spot.image);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

/* ---------------- 中间件 ---------------- */
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => { req.cookies = parseCookies(req.headers.cookie); next(); });
app.use(express.static(path.join(ROOT, 'public'), { maxAge: 0 }));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname) || '.jpg').toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype);
    if (!ok) return cb(new Error('仅支持 JPG / PNG / WEBP / GIF 图片'));
    cb(null, true);
  }
});

/* ---------------- 会话 Cookie 配置 ----------------
 * WorkBuddy 分享链接在跨站 iframe 中运行，浏览器对 SameSite=Lax 的 cookie
 * 不会随 iframe 发起的跨站请求发送，导致登录后每个 API 都被判定为未登录。
 * - https（线上/分享链接）：SameSite=None + Secure，跨站 iframe 可携带
 * - http（本地 localhost）：SameSite=Lax，避免 Secure cookie 在 http 下无法保存
 */
function sessionCookieOptions(req) {
  const secure = !!req.secure;
  return {
    httpOnly: true,
    sameSite: secure ? 'none' : 'lax',
    secure: secure,
    maxAge: 30 * 86400000
  };
}

/* ---------------- 认证 API ---------------- */
app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body || {};
  const name = (username || '').trim();
  const pw = password || '';
  if (name.length < 2 || name.length > 20) return res.status(400).json({ error: '用户名需 2-20 个字符' });
  if (pw.length < 6 || pw.length > 64) return res.status(400).json({ error: '密码需 6-64 个字符' });
  if (users.some(u => u.username.toLowerCase() === name.toLowerCase()))
    return res.status(409).json({ error: '该用户名已被注册' });

  const { salt, hash } = hashPassword(pw);
  const user = {
    id: 'u-' + crypto.randomUUID(), username: name, salt, hash,
    role: 'user', banned: false, violations: 0, banReason: '', bannedAt: null,
    createdAt: Date.now()
  };
  users.push(user);
  writeJSON(USERS_FILE, users);

  const token = crypto.randomBytes(32).toString('hex');
  sessions[token] = { userId: user.id, createdAt: Date.now() };
  writeJSON(SESSIONS_FILE, sessions);
  res.cookie('gta6_session', token, sessionCookieOptions(req));
  res.json({ user: safeUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const name = (username || '').trim();
  const user = users.find(u => u.username.toLowerCase() === name.toLowerCase());
  if (!user || !verifyPassword(password || '', user.salt, user.hash))
    return res.status(401).json({ error: '用户名或密码错误' });
  if (user.banned)
    return res.status(403).json({ error: `账号已被封禁：${user.banReason || '违反社区规则'}` });

  const token = crypto.randomBytes(32).toString('hex');
  sessions[token] = { userId: user.id, createdAt: Date.now() };
  writeJSON(SESSIONS_FILE, sessions);
  res.cookie('gta6_session', token, sessionCookieOptions(req));
  res.json({ user: safeUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies?.gta6_session;
  if (token && sessions[token]) { delete sessions[token]; writeJSON(SESSIONS_FILE, sessions); }
  const co = sessionCookieOptions(req);
  res.clearCookie('gta6_session', { sameSite: co.sameSite, secure: co.secure, httpOnly: true });
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const user = getSessionUser(req);
  res.json({ user: user ? safeUser(user) : null });
});

// 公开：当前底图版本配置（所有访客加载地图时读取）
app.get('/api/settings', (req, res) => {
  res.json({ mapVersion: settings.mapVersion, map: MAP_VERSIONS[settings.mapVersion] });
});

/* ---------------- 机位 API ---------------- */
// 公开列表：只返回审核通过的机位
app.get('/api/spots', (req, res) => {
  const list = spots.filter(s => s.status === 'approved').sort((a, b) => b.createdAt - a.createdAt);
  res.json({ spots: list });
});

// 我的机位（含审核进度）
app.get('/api/my/spots', requireAuth, (req, res) => {
  const list = spots.filter(s => s.userId === req.user.id).sort((a, b) => b.createdAt - a.createdAt);
  res.json({ spots: list });
});

app.post('/api/spots', requireAuth, (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: '图片不能超过 5MB' });
      return res.status(400).json({ error: err.message || '图片上传失败' });
    }
    try {
      const { x, y, region, title, desc, tip, tags } = req.body || {};
      const px = Number(x), py = Number(y);
      if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || px > 100 || py < 0 || py > 100)
        return res.status(400).json({ error: '地图坐标无效' });
      const t = (title || '').trim();
      if (t.length < 2 || t.length > 60) return res.status(400).json({ error: '标题需 2-60 个字符' });
      const d = (desc || '').trim();
      if (d.length < 5 || d.length > 1000) return res.status(400).json({ error: '指引内容需 5-1000 个字符' });

      let tagArr = [];
      try { tagArr = Array.isArray(tags) ? tags : JSON.parse(tags || '[]'); } catch (e) { tagArr = []; }
      tagArr = tagArr.map(s => String(s).trim()).filter(Boolean).slice(0, 5);

      const spot = {
        id: 's-' + crypto.randomUUID(), userId: req.user.id, author: req.user.username,
        x: px, y: py, region: (region || '未知区域').trim().slice(0, 40),
        title: t, desc: d, tip: (tip || '').trim().slice(0, 120), tags: tagArr,
        image: req.file ? '/uploads/' + req.file.filename : '',
        likes: [], createdAt: Date.now(),
        status: 'pending', reviewedAt: null, reviewedBy: null, rejectReason: ''
      };
      spots.push(spot);
      writeJSON(SPOTS_FILE, spots);
      res.status(201).json({ spot });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: '服务器内部错误' });
    }
  });
});

app.delete('/api/spots/:id', requireAuth, (req, res) => {
  const idx = spots.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: '留言不存在' });
  const isAdmin = req.user.role === 'admin';
  if (spots[idx].userId !== req.user.id && !isAdmin)
    return res.status(403).json({ error: '只能删除自己的机位' });
  const [removed] = spots.splice(idx, 1);
  removeSpotImage(removed);
  writeJSON(SPOTS_FILE, spots);
  res.json({ ok: true });
});

app.post('/api/spots/:id/like', requireAuth, (req, res) => {
  const spot = spots.find(s => s.id === req.params.id);
  if (!spot) return res.status(404).json({ error: '留言不存在' });
  if (spot.status !== 'approved') return res.status(400).json({ error: '该机位尚未通过审核' });
  const i = spot.likes.indexOf(req.user.id);
  if (i >= 0) spot.likes.splice(i, 1); else spot.likes.push(req.user.id);
  writeJSON(SPOTS_FILE, spots);
  res.json({ likes: spot.likes.length, liked: i < 0 });
});

/* ---------------- 管理员 API ---------------- */

// 管理员：切换底图版本（v1 经典 / v2 官方高清 / v3 超清地形 / v4 超清卫星）
app.post('/api/admin/settings/map-version', requireAdmin, (req, res) => {
  const version = (req.body?.version || '').trim();
  if (!MAP_VERSIONS[version]) return res.status(400).json({ error: '未知的底图版本' });
  settings.mapVersion = version;
  writeJSON(SETTINGS_FILE, settings);
  res.json({ ok: true, mapVersion: version, map: MAP_VERSIONS[version] });
});
app.get('/api/admin/stats', requireAdmin, (req, res) => {
  res.json({
    players: users.filter(u => u.role === 'user').length,
    pending: spots.filter(s => s.status === 'pending').length,
    approved: spots.filter(s => s.status === 'approved').length,
    rejected: spots.filter(s => s.status === 'rejected').length,
    banned: users.filter(u => u.banned).length
  });
});

app.get('/api/admin/spots', requireAdmin, (req, res) => {
  const status = (req.query.status || '').trim();
  const list = spots
    .filter(s => !status || s.status === status)
    .sort((a, b) => {
      // 待审核优先，其次按时间倒序
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (b.status === 'pending' && a.status !== 'pending') return 1;
      return b.createdAt - a.createdAt;
    });
  res.json({ spots: list });
});

app.post('/api/admin/spots/:id/approve', requireAdmin, (req, res) => {
  const spot = spots.find(s => s.id === req.params.id);
  if (!spot) return res.status(404).json({ error: '机位不存在' });
  if (spot.status === 'approved') return res.status(400).json({ error: '该机位已通过审核' });
  spot.status = 'approved';
  spot.reviewedAt = Date.now();
  spot.reviewedBy = req.user.username;
  spot.rejectReason = '';
  writeJSON(SPOTS_FILE, spots);
  res.json({ ok: true, spot });
});

app.post('/api/admin/spots/:id/reject', requireAdmin, (req, res) => {
  const spot = spots.find(s => s.id === req.params.id);
  if (!spot) return res.status(404).json({ error: '机位不存在' });
  const reason = (req.body?.reason || '').trim().slice(0, 200);
  const markViolation = !!req.body?.markViolation;
  spot.status = 'rejected';
  spot.reviewedAt = Date.now();
  spot.reviewedBy = req.user.username;
  spot.rejectReason = reason || '内容不符合社区规范';

  let bannedUser = null;
  if (markViolation && spot.userId !== 'system') {
    const owner = users.find(u => u.id === spot.userId);
    if (owner) {
      owner.violations = (owner.violations || 0) + 1;
      if (owner.violations >= VIOLATION_LIMIT) {
        owner.banned = true;
        owner.banReason = `累计 ${owner.violations} 次违规上传`;
        owner.bannedAt = Date.now();
        // 吊销该用户所有会话
        Object.keys(sessions).forEach(t => { if (sessions[t].userId === owner.id) delete sessions[t]; });
        bannedUser = owner.username;
      }
    }
  }
  writeJSON(SPOTS_FILE, spots);
  writeJSON(USERS_FILE, users);
  writeJSON(SESSIONS_FILE, sessions);
  res.json({ ok: true, spot, bannedUser });
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
  const list = users
    .filter(u => u.role !== 'admin')
    .map(u => {
      const mine = spots.filter(s => s.userId === u.id);
      return {
        ...safeUser(u),
        totalSpots: mine.length,
        pendingSpots: mine.filter(s => s.status === 'pending').length,
        rejectedSpots: mine.filter(s => s.status === 'rejected').length
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
  res.json({ users: list });
});

app.post('/api/admin/users/:id/ban', requireAdmin, (req, res) => {
  const user = users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (user.role === 'admin') return res.status(400).json({ error: '不能封禁管理员' });
  const reason = (req.body?.reason || '').trim().slice(0, 200) || '管理员手动封禁';
  user.banned = true;
  user.banReason = reason;
  user.bannedAt = Date.now();
  Object.keys(sessions).forEach(t => { if (sessions[t].userId === user.id) delete sessions[t]; });
  writeJSON(USERS_FILE, users);
  writeJSON(SESSIONS_FILE, sessions);
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/unban', requireAdmin, (req, res) => {
  const user = users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  user.banned = false;
  user.banReason = '';
  user.bannedAt = null;
  user.violations = 0;
  writeJSON(USERS_FILE, users);
  res.json({ ok: true });
});

/* ---------------- 启动 ---------------- */
const thirtyDays = 30 * 86400000;
Object.keys(sessions).forEach(t => {
  if (Date.now() - sessions[t].createdAt > thirtyDays) delete sessions[t];
});
writeJSON(SESSIONS_FILE, sessions);

app.listen(PORT, () => {
  console.log(`GTA6 拍照地图服务已启动: http://localhost:${PORT}`);
});
