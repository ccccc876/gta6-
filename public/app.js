/* GTA6 Leonida 机位地图 - 前端逻辑 */
(function () {
  'use strict';

  const state = {
    user: null,
    spots: [],
    map: null,
    markers: {},
    addMode: false,
    pendingCoords: null,
    activeSpotId: null,
    authMode: 'login',
    mapImage: '/assets/leonida-map-v4.jpg',
    mapVersion: 'v4',
    mapOverlay: null
  };

  const $ = (id) => document.getElementById(id);

  /* ---------------- 工具 ---------------- */
  function toast(msg, type) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show ' + (type || '');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.className = 'toast', 2600);
  }
  // WorkBuddy 分享链接形如 ?sharecode=xxx，其代理要求每个请求都带上该参数，
  // 否则返回“链接不完整”页面而非 API 响应。fetch 相对路径不会自动带上，
  // 因此这里统一注入；本地 localhost / 自有域名下没有该参数，行为不变。
  function withSharecode(url) {
    try {
      const sc = new URLSearchParams(location.search).get('sharecode');
      if (!sc) return url;
      return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + encodeURIComponent(sc);
    } catch (e) { return url; }
  }
  // 图片等静态资源同样要带 sharecode，否则分享链接下会被代理拦截成错误页
  window.WB_sc_url = withSharecode;
  async function api(url, options) {
    const opt = Object.assign({ credentials: 'same-origin' }, options || {});
    if (opt.body && !(opt.body instanceof FormData)) {
      opt.headers = Object.assign({ 'Content-Type': 'application/json' }, opt.headers || {});
      opt.body = JSON.stringify(opt.body);
    }
    // 8 秒超时，避免服务端不可用时按钮一直转圈、用户以为"点了没反应"
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    opt.signal = ctrl.signal;
    let res;
    try {
      res = await fetch(withSharecode(url), opt);
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('连接服务器超时，请确认服务已启动（npm start）后重试');
      throw new Error('无法连接服务器，请确认服务已启动（npm start）后刷新页面重试');
    } finally {
      clearTimeout(timer);
    }
    let data;
    try { data = await res.json(); } catch (e) {
      throw new Error('服务器返回了非预期内容，请确认访问的是完整分享链接（含 sharecode 参数）');
    }
    if (!res.ok) throw new Error(data.error || '请求失败');
    return data;
  }
  function fmtTime(ts) {
    const d = new Date(ts);
    const diff = Date.now() - ts;
    if (diff < 86400000) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  }

  /* ---------------- 地图 ---------------- */
  // 逻辑坐标固定用 3200×4377：两版底图宽高比几乎一致，机位以百分比存储，
  // 因此切换底图只需换图片 URL，不必改动任何坐标换算逻辑。
  const MAP_W = 3200, MAP_H = 4377;
  const MAP_BOUNDS = [[0, 0], [MAP_H, MAP_W]];

  async function initMap() {
    // 读取当前底图版本（失败则回退到默认 v4）
    try {
      const r = await api('/api/settings');
      if (r.map && r.map.file) {
        state.mapImage = r.map.file;
        state.mapVersion = r.mapVersion || 'v4';
      }
    } catch (e) { /* 使用默认 */ }

    const map = L.map('map', {
      crs: L.CRS.Simple,
      minZoom: -1,
      maxZoom: 5,
      zoomControl: true,
      attributionControl: false
    });
    state.mapOverlay = L.imageOverlay(withSharecode(state.mapImage), MAP_BOUNDS, {
      alt: 'GTA6 Leonida 官方地图',
      interactive: true
    }).addTo(map);
    map.fitBounds(MAP_BOUNDS);
    map.setMaxBounds([[MAP_H * -0.15, MAP_W * -0.15], [MAP_H * 1.15, MAP_W * 1.15]]);

    map.on('click', (e) => {
      if (!state.addMode) return;
      const x = Math.max(0, Math.min(100, e.latlng.lng / MAP_W * 100));
      const y = Math.max(0, Math.min(100, e.latlng.lat / MAP_H * 100));
      state.pendingCoords = { x, y };
      $('coordPreview').textContent = `已选择坐标：X ${x.toFixed(1)}% · Y ${y.toFixed(1)}%（第 ${String.fromCharCode(65 + Math.floor(y / 100 * 13))} 行 / ${Math.floor(x / 100 * 9) + 1} 列附近）`;
      state.addMode = false;
      $('addModeBanner').style.display = 'none';
      $('addModal').style.display = 'flex';
    });

    state.map = map;
  }

  // 切换底图版本：替换 imageOverlay 的图片地址，坐标体系不变
  function applyMapImage(file) {
    if (!state.mapOverlay || !state.map) return;
    state.mapOverlay.setUrl(withSharecode(file));
    state.mapImage = file;
  }

  function latlngFor(x, y) {
    return [(y / 100) * MAP_H, (x / 100) * MAP_W];
  }

  function renderMarkers() {
    Object.values(state.markers).forEach(m => state.map.removeLayer(m));
    state.markers = {};
    state.spots.forEach(spot => {
      const isSeed = spot.userId === 'system';
      const icon = L.divIcon({
        className: '',
        html: `<div class="spot-marker ${isSeed ? 'seed' : ''}"><span>📷</span></div>`,
        iconSize: [38, 38],
        iconAnchor: [19, 38],
        popupAnchor: [0, -34]
      });
      const marker = L.marker(latlngFor(spot.x, spot.y), { icon }).addTo(state.map);
      marker.bindTooltip(spot.title, { direction: 'top', offset: [0, -30], opacity: .95 });
      marker.on('click', () => openDetail(spot.id));
      state.markers[spot.id] = marker;
    });
  }

  /* ---------------- 机位列表 ---------------- */
  function renderList() {
    const q = ($('searchInput').value || '').trim().toLowerCase();
    const region = $('regionFilter').value;
    let list = state.spots.filter(s => {
      if (region && s.region !== region) return false;
      if (!q) return true;
      return (s.title + s.desc + s.region + (s.tags || []).join('')).toLowerCase().includes(q);
    });

    $('spotCount').textContent = `${list.length} 个机位`;
    if (list.length === 0) {
      $('spotList').innerHTML = '<div class="empty-state">没有找到匹配的机位<br>试试其他关键词</div>';
      return;
    }
    $('spotList').innerHTML = list.map(s => `
      <div class="spot-card ${state.activeSpotId === s.id ? 'active' : ''}" data-id="${s.id}">
        <div class="spot-likes">❤️ ${s.likes.length}</div>
        <div class="spot-card-head">
          <div class="spot-thumb">${s.image ? `<img src="${withSharecode(s.image)}" alt="">` : '📷'}</div>
          <div class="spot-meta">
            <div class="spot-title">${escapeHtml(s.title)}</div>
            <div class="spot-region">${escapeHtml(s.region)}</div>
            <div class="spot-author">by ${escapeHtml(s.author)} · ${fmtTime(s.createdAt)}</div>
          </div>
        </div>
        <div class="spot-desc-preview">${escapeHtml(s.desc)}</div>
        <div class="spot-tags">${(s.tags || []).slice(0, 3).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div>
      </div>
    `).join('');

    $('spotList').querySelectorAll('.spot-card').forEach(card => {
      card.addEventListener('click', () => {
        state.activeSpotId = card.dataset.id;
        renderList();
        openDetail(card.dataset.id);
        const s = state.spots.find(x => x.id === card.dataset.id);
        if (s && state.map) state.map.flyTo(latlngFor(s.x, s.y), Math.max(state.map.getZoom(), 1), { duration: .6 });
      });
    });
  }

  function renderRegionFilter() {
    const regions = [...new Set(state.spots.map(s => s.region))].sort();
    const sel = $('regionFilter');
    const cur = sel.value;
    sel.innerHTML = '<option value="">全部区域</option>' + regions.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
    sel.value = cur;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------------- 详情 ---------------- */
  function openDetail(id) {
    const s = state.spots.find(x => x.id === id);
    if (!s) return;
    const liked = state.user && s.likes.includes(state.user.id);
    $('detailContent').innerHTML = `
      ${s.image ? `<img class="detail-image" src="${withSharecode(s.image)}" alt="${escapeHtml(s.title)}">` : ''}
      <div class="detail-body">
        <div class="detail-region">📍 ${escapeHtml(s.region)}</div>
        <h2 class="detail-title">${escapeHtml(s.title)}</h2>
        <div class="detail-author"><span class="avatar"></span>${escapeHtml(s.author)} · ${fmtTime(s.createdAt)}</div>
        <div class="detail-desc">${escapeHtml(s.desc)}</div>
        ${s.tip ? `<div class="detail-tip">💡 ${escapeHtml(s.tip)}</div>` : ''}
        <div class="detail-tags">${(s.tags || []).map(t => `<span class="tag"># ${escapeHtml(t)}</span>`).join('')}</div>
        <div class="detail-footer">
          <button class="like-btn ${liked ? 'liked' : ''}" id="btnLike">${liked ? '❤️' : '🤍'} <span>${s.likes.length}</span> 点赞</button>
          ${state.user && state.user.id === s.userId ? `<button class="delete-btn" id="btnDelete">删除此机位</button>` : ''}
        </div>
      </div>`;
    $('detailModal').style.display = 'flex';

    $('btnLike').addEventListener('click', async () => {
      if (!state.user) { toast('请先登录再点赞', 'err'); openAuth('login'); closeModal('detailModal'); return; }
      try {
        const r = await api(`/api/spots/${id}/like`, { method: 'POST' });
        s.likes = Array.isArray(r.likes) ? r.likes : s.likes;
        const btn = $('btnLike');
        btn.className = 'like-btn ' + (r.liked ? 'liked' : '');
        btn.innerHTML = `${r.liked ? '❤️' : '🤍'} <span>${r.likes.length}</span> 点赞`;
        renderList();
      } catch (e) { toast(e.message, 'err'); }
    });
    const del = $('btnDelete');
    if (del) del.addEventListener('click', async () => {
      if (!await askConfirm('确定删除这个机位吗？此操作不可撤销。')) return;
      try {
        await api(`/api/spots/${id}`, { method: 'DELETE' });
        toast('已删除', 'ok');
        closeModal('detailModal');
        await loadSpots();
      } catch (e) { toast(e.message, 'err'); }
    });
  }

  /* ---------------- 数据加载 ---------------- */
  async function loadSpots() {
    try {
      const r = await api('/api/spots');
      state.spots = r.spots || [];
      renderRegionFilter();
      renderList();
      renderMarkers();
    } catch (e) { toast(e.message, 'err'); }
  }

  /* ---------------- 认证 UI ---------------- */
  function applyAuthUI() {
    if (state.user) {
      $('authArea').style.display = 'none';
      $('userArea').style.display = 'flex';
      $('userChip').textContent = state.user.username;
      const badge = $('browseBadge');
      badge.classList.add('authed');
      badge.innerHTML = '<span class="dot"></span> 已登录';
      $('btnAddSpot').disabled = false;
      $('addHint').style.display = 'none';
      $('btnAdmin').style.display = state.user.role === 'admin' ? 'inline-block' : 'none';
    } else {
      $('authArea').style.display = 'flex';
      $('userArea').style.display = 'none';
      const badge = $('browseBadge');
      badge.classList.remove('authed');
      badge.innerHTML = '<span class="dot"></span> 浏览模式';
      $('btnAddSpot').disabled = false; // 点击会引导登录
      $('addHint').style.display = 'block';
      $('btnAdmin').style.display = 'none';
    }
  }

  function openAuth(mode) {
    state.authMode = mode || 'login';
    $('authError').textContent = '';
    $('authForm').reset();
    switchAuthTab(state.authMode);
    $('authModal').style.display = 'flex';
    setTimeout(() => $('authUsername').focus(), 50);
  }
  function switchAuthTab(mode) {
    state.authMode = mode;
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === mode));
    $('authSubmit').textContent = mode === 'login' ? '登录' : '注册';
    $('authFoot').innerHTML = mode === 'login'
      ? '还没有账号？<a href="#" id="switchToRegister">立即注册</a>'
      : '已有账号？<a href="#" id="switchToLogin">去登录</a>';
    $('switchToRegister')?.addEventListener('click', e => { e.preventDefault(); switchAuthTab('register'); });
    $('switchToLogin')?.addEventListener('click', e => { e.preventDefault(); switchAuthTab('login'); });
  }

  function closeModal(id) { $(id).style.display = 'none'; }

  // 用自定义弹窗替代原生 confirm —— 原生 confirm 在 iframe 沙箱预览中会被拦截，
  // 导致点击删除后流程直接中断（表现为“删不掉”）。返回 Promise<boolean>。
  function askConfirm(message, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      const modal = $('confirmModal');
      const okBtn = $('btnConfirmOk');
      const cancelBtn = $('btnConfirmCancel');
      const msgEl = $('confirmMessage');
      if (!modal || !okBtn || !cancelBtn) { resolve(false); return; }
      msgEl.textContent = message || '';
      okBtn.textContent = opts.okText || '确定';
      cancelBtn.textContent = opts.cancelText || '取消';
      if (opts.danger === false) { okBtn.classList.remove('btn-danger'); okBtn.classList.add('btn-ok'); }
      else { okBtn.classList.add('btn-danger'); okBtn.classList.remove('btn-ok'); }
      modal.style.display = 'flex';
      let done = false;
      const finish = val => {
        if (done) return;
        done = true;
        modal.style.display = 'none';
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        resolve(val);
      };
      okBtn.onclick = () => finish(true);
      cancelBtn.onclick = () => finish(false);
    });
  }

  /* ---------------- 我的机位 · 审核进度 ---------------- */
  const STATUS = {
    pending: { text: '审核中', cls: 'pending', icon: '⏳' },
    approved: { text: '已通过', cls: 'approved', icon: '✅' },
    rejected: { text: '已拒绝', cls: 'rejected', icon: '❌' }
  };
  function flowHTML(status) {
    const s1 = '<span class="flow-step done">● 已提交</span>';
    let s2, s3;
    if (status === 'pending') {
      s2 = '<span class="flow-step active">● 审核中</span>';
      s3 = '<span class="flow-step">○ 完成</span>';
    } else if (status === 'approved') {
      s2 = '<span class="flow-step done">● 审核通过</span>';
      s3 = '<span class="flow-step done">● 已展示</span>';
    } else {
      s2 = '<span class="flow-step reject">● 审核未通过</span>';
      s3 = '<span class="flow-step">○ 完成</span>';
    }
    return `<div class="review-flow">${s1}<span class="flow-line"></span>${s2}<span class="flow-line"></span>${s3}</div>`;
  }

  async function openMySpots() {
    if (!state.user) { toast('请先登录', 'err'); openAuth('login'); return; }
    $('mySpotsModal').style.display = 'flex';
    $('mySpotList').innerHTML = '<div class="empty-state">加载中...</div>';
    try {
      const r = await api('/api/my/spots');
      const list = r.spots || [];
      const counts = {
        pending: list.filter(s => s.status === 'pending').length,
        approved: list.filter(s => s.status === 'approved').length,
        rejected: list.filter(s => s.status === 'rejected').length
      };
      $('myReviewStats').innerHTML = `
        <div class="review-stat"><div class="num">${list.length}</div><div class="label">总机位</div></div>
        <div class="review-stat pending"><div class="num">${counts.pending}</div><div class="label">审核中</div></div>
        <div class="review-stat approved"><div class="num">${counts.approved}</div><div class="label">已通过</div></div>
        <div class="review-stat rejected"><div class="num">${counts.rejected}</div><div class="label">已拒绝</div></div>`;
      if (list.length === 0) {
        $('mySpotList').innerHTML = '<div class="empty-state">你还没有发布机位<br>在地图上标记你的独家机位吧！</div>';
        return;
      }
      $('mySpotList').innerHTML = list.map(s => {
        const st = STATUS[s.status] || STATUS.pending;
        return `
          <div class="my-spot-item">
            <div class="my-spot-thumb">${s.image ? `<img src="${withSharecode(s.image)}" alt="">` : '📷'}</div>
            <div class="my-spot-info">
              <div class="my-spot-title">${escapeHtml(s.title)} <span class="status-badge ${st.cls}">${st.icon} ${st.text}</span></div>
              <div class="my-spot-region">📍 ${escapeHtml(s.region)}</div>
              <div class="my-spot-time">提交于 ${new Date(s.createdAt).toLocaleString('zh-CN')}</div>
              ${flowHTML(s.status)}
              ${s.status === 'rejected' && s.rejectReason ? `<div class="reject-reason">拒绝原因：${escapeHtml(s.rejectReason)}${s.reviewedBy ? `（审核员：${escapeHtml(s.reviewedBy)}）` : ''}</div>` : ''}
              ${s.status === 'approved' && s.reviewedAt ? `<div class="my-spot-time">审核通过于 ${new Date(s.reviewedAt).toLocaleString('zh-CN')}</div>` : ''}
            </div>
          </div>`;
      }).join('');
    } catch (e) { $('mySpotList').innerHTML = `<div class="empty-state">${escapeHtml(e.message)}</div>`; }
  }

  /* ---------------- 管理员后台 ---------------- */
  let adminStatus = 'pending';
  let rejectTargetId = null;
  let banTargetId = null;

  async function openAdmin() {
    if (!state.user || state.user.role !== 'admin') { toast('需要管理员权限', 'err'); return; }
    $('adminModal').style.display = 'flex';
    await loadAdminStats();
    await loadAdminSpots();
  }

  async function loadAdminStats() {
    try {
      const s = await api('/api/admin/stats');
      $('adminStats').innerHTML = `
        <div class="admin-stat warn"><div class="n">${s.pending}</div><div class="l">待审核</div></div>
        <div class="admin-stat"><div class="n">${s.players}</div><div class="l">玩家</div></div>
        <div class="admin-stat"><div class="n">${s.approved}</div><div class="l">已通过</div></div>
        <div class="admin-stat"><div class="n">${s.banned}</div><div class="l">已封禁</div></div>`;
    } catch (e) { /* 忽略 */ }
  }

  async function loadAdminSpots() {
    $('adminSpotList').innerHTML = '<div class="empty-state">加载中...</div>';
    try {
      const r = await api('/api/admin/spots?status=' + encodeURIComponent(adminStatus));
      const list = r.spots || [];
      if (list.length === 0) {
        $('adminSpotList').innerHTML = '<div class="empty-state">该分类下暂无机位</div>';
        return;
      }
      $('adminSpotList').innerHTML = list.map(s => {
        const st = STATUS[s.status] || STATUS.pending;
        return `
          <div class="admin-spot-card">
            <div class="admin-spot-img">${s.image ? `<img src="${withSharecode(s.image)}" alt="">` : '📷'}</div>
            <div class="admin-spot-body">
              <div class="admin-spot-title">${escapeHtml(s.title)} <span class="status-badge ${st.cls}">${st.text}</span></div>
              <div class="admin-spot-meta">by ${escapeHtml(s.author)} · ${escapeHtml(s.region)} · ${new Date(s.createdAt).toLocaleString('zh-CN')}</div>
              <div class="admin-spot-desc">${escapeHtml(s.desc)}</div>
              ${s.tip ? `<div class="admin-spot-meta">💡 ${escapeHtml(s.tip)}</div>` : ''}
              ${s.status === 'rejected' && s.rejectReason ? `<div class="reject-reason">${escapeHtml(s.rejectReason)}</div>` : ''}
            </div>
            <div class="admin-spot-actions">
              ${s.status === 'pending' ? `
                <button class="btn btn-ok btn-sm" data-approve="${s.id}">通过</button>
                <button class="btn btn-danger btn-sm" data-reject="${s.id}">拒绝</button>` : ''}
              ${s.status === 'approved' ? `<button class="btn btn-ghost btn-sm" data-revoke="${s.id}">撤销</button>` : ''}
              ${s.status === 'rejected' ? `<button class="btn btn-ghost btn-sm" data-approve="${s.id}">重新通过</button>` : ''}
              <button class="btn btn-ghost btn-sm" data-delete="${s.id}">删除</button>
            </div>
          </div>`;
      }).join('');

      // 绑定操作按钮
      $('adminSpotList').querySelectorAll('[data-approve]').forEach(b => b.addEventListener('click', async () => {
        try {
          await api(`/api/admin/spots/${b.dataset.approve}/approve`, { method: 'POST' });
          toast('已审核通过，机位已展示到地图', 'ok');
          await loadAdminStats(); await loadAdminSpots(); await loadSpots();
        } catch (e) { toast(e.message, 'err'); }
      }));
      $('adminSpotList').querySelectorAll('[data-reject]').forEach(b => b.addEventListener('click', () => {
        rejectTargetId = b.dataset.reject;
        const spot = (state.adminSpotsCache || []).find(x => x.id === rejectTargetId);
        $('rejectTargetTitle').textContent = spot ? `机位：${spot.title} · 作者：${spot.author}` : '请确认拒绝该机位';
        $('rejectReason').value = '';
        $('rejectViolation').checked = false;
        $('rejectError').textContent = '';
        $('rejectModal').style.display = 'flex';
      }));
      $('adminSpotList').querySelectorAll('[data-delete]').forEach(b => b.addEventListener('click', async () => {
        if (!await askConfirm('确定删除这个机位吗？此操作不可撤销。')) return;
        try {
          await api(`/api/spots/${b.dataset.delete}`, { method: 'DELETE' });
          toast('已删除', 'ok');
          await loadAdminStats(); await loadAdminSpots(); await loadSpots();
        } catch (e) { toast(e.message, 'err'); }
      }));
      state.adminSpotsCache = list;
    } catch (e) { $('adminSpotList').innerHTML = `<div class="empty-state">${escapeHtml(e.message)}</div>`; }
  }

  async function loadAdminUsers() {
    $('adminUserList').innerHTML = '<div class="empty-state">加载中...</div>';
    try {
      const r = await api('/api/admin/users');
      const list = r.users || [];
      if (list.length === 0) { $('adminUserList').innerHTML = '<div class="empty-state">暂无注册玩家</div>'; return; }
      $('adminUserList').innerHTML = list.map(u => `
        <div class="admin-user-card">
          <div class="admin-user-avatar">${escapeHtml(u.username.charAt(0).toUpperCase())}</div>
          <div class="admin-user-info">
            <div class="admin-user-name">${escapeHtml(u.username)}${u.banned ? '<span class="ban-badge">已封禁</span>' : ''}</div>
            <div class="admin-user-meta">
              注册于 ${new Date(u.createdAt).toLocaleDateString('zh-CN')} ·
              机位 ${u.totalSpots}（待审 ${u.pendingSpots} / 拒绝 ${u.rejectedSpots}） ·
              违规 <span class="violation-dot">${u.violations}</span>/3
              ${u.banReason ? ` · 封禁原因：${escapeHtml(u.banReason)}` : ''}
            </div>
          </div>
          <div class="admin-user-actions">
            ${u.banned
              ? `<button class="btn btn-ghost btn-sm" data-unban="${u.id}">解封</button>`
              : `<button class="btn btn-danger btn-sm" data-ban="${u.id}" data-name="${escapeHtml(u.username)}">封禁</button>`}
          </div>
        </div>`).join('');

      $('adminUserList').querySelectorAll('[data-ban]').forEach(b => b.addEventListener('click', () => {
        banTargetId = b.dataset.ban;
        $('banTargetTitle').textContent = `玩家：${b.dataset.name}`;
        $('banReason').value = '';
        $('banError').textContent = '';
        $('banModal').style.display = 'flex';
      }));
      $('adminUserList').querySelectorAll('[data-unban]').forEach(b => b.addEventListener('click', async () => {
        try {
          await api(`/api/admin/users/${b.dataset.unban}/unban`, { method: 'POST' });
          toast('已解封，违规计数已清零', 'ok');
          await loadAdminStats(); await loadAdminUsers();
        } catch (e) { toast(e.message, 'err'); }
      }));
    } catch (e) { $('adminUserList').innerHTML = `<div class="empty-state">${escapeHtml(e.message)}</div>`; }
  }

  /* ---------------- 地图设置（底图版本切换） ---------------- */
  const MAP_VERSION_META = {
    v1: { name: '经典版', res: '3200 × 4377', desc: '原来的地图底图，文件小、加载快', file: '/assets/leonida-map-v1.jpg' },
    v2: { name: '官方高清版', res: '5775 × 7900', desc: 'Rockstar 官方原图，带地名标注，放大更清晰', file: '/assets/leonida-map-v2.jpg' },
    v3: { name: '超清地形版', res: '8704 × 11264', desc: 'GTADB 超清地形图，地形与路网细节丰富', file: '/assets/leonida-map-v3.jpg' },
    v4: { name: '超清卫星版', res: '8704 × 11264', desc: 'GTADB 超清卫星影像，真实俯视建筑细节，放大最清晰（推荐）', file: '/assets/leonida-map-v4.jpg' }
  };
  async function loadMapSettings() {
    const box = $('mapVersionList');
    if (!box) return;
    box.innerHTML = '<div class="empty-state">加载中...</div>';
    try {
      const r = await api('/api/settings');
      const current = r.mapVersion;
      state.mapVersion = current;
      box.innerHTML = Object.keys(MAP_VERSION_META).map(v => {
        const m = MAP_VERSION_META[v];
        const active = v === current;
        return `<div class="map-version-card ${active ? 'active' : ''}">
          <img class="map-version-thumb" src="${withSharecode(m.file)}" alt="">
          <div class="map-version-info">
            <div class="map-version-name">${m.name} ${active ? '<span class="map-version-badge">使用中</span>' : ''}</div>
            <div class="map-version-desc">${m.desc}</div>
            <div class="map-version-res">分辨率 ${m.res}</div>
          </div>
          ${active ? '' : `<button class="btn btn-ghost btn-sm" data-mapver="${v}">切换</button>`}
        </div>`;
      }).join('');
      box.querySelectorAll('[data-mapver]').forEach(b => b.addEventListener('click', () => switchMapVersion(b.dataset.mapver)));
    } catch (e) { box.innerHTML = `<div class="empty-state">${escapeHtml(e.message)}</div>`; }
  }
  async function switchMapVersion(version) {
    if (!await askConfirm(`确定切换到底图「${MAP_VERSION_META[version]?.name || version}」吗？所有访客看到的地图会立即更新。`, { danger: false, okText: '切换', cancelText: '取消' })) return;
    try {
      const r = await api('/api/admin/settings/map-version', { method: 'POST', body: { version } });
      applyMapImage(r.map.file);
      state.mapVersion = version;
      toast(`已切换到${MAP_VERSION_META[version].name}`, 'ok');
      await loadMapSettings();
    } catch (e) { $('mapSettingsError').textContent = e.message; toast(e.message, 'err'); }
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    $('btnLogin').addEventListener('click', () => openAuth('login'));
    $('btnRegister').addEventListener('click', () => openAuth('register'));
    $('btnMySpots').addEventListener('click', openMySpots);
    $('btnAdmin').addEventListener('click', openAdmin);

    // 管理员后台 tab 切换
    document.querySelectorAll('.admin-tab').forEach(t => t.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach(x => x.classList.toggle('active', x === t));
      const tab = t.dataset.adminTab;
      $('adminPanelSpots').style.display = tab === 'spots' ? 'block' : 'none';
      $('adminPanelUsers').style.display = tab === 'users' ? 'block' : 'none';
      $('adminPanelMap').style.display = tab === 'map' ? 'block' : 'none';
      if (tab === 'spots') loadAdminSpots();
      else if (tab === 'users') loadAdminUsers();
      else if (tab === 'map') loadMapSettings();
    }));
    document.querySelectorAll('.filter-btn').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(x => x.classList.toggle('active', x === b));
      adminStatus = b.dataset.status;
      loadAdminSpots();
    }));

    // 确认拒绝
    $('btnConfirmReject').addEventListener('click', async () => {
      if (!rejectTargetId) return;
      const btn = $('btnConfirmReject');
      btn.disabled = true;
      $('rejectError').textContent = '';
      try {
        const r = await api(`/api/admin/spots/${rejectTargetId}/reject`, {
          method: 'POST',
          body: { reason: $('rejectReason').value, markViolation: $('rejectViolation').checked }
        });
        closeModal('rejectModal');
        toast(r.bannedUser ? `已拒绝，且 ${r.bannedUser} 因累计违规已被自动封禁` : '已拒绝该机位', 'ok');
        await loadAdminStats(); await loadAdminSpots(); await loadSpots();
      } catch (e) { $('rejectError').textContent = e.message; }
      finally { btn.disabled = false; }
    });

    // 确认封禁
    $('btnConfirmBan').addEventListener('click', async () => {
      if (!banTargetId) return;
      const btn = $('btnConfirmBan');
      btn.disabled = true;
      $('banError').textContent = '';
      try {
        await api(`/api/admin/users/${banTargetId}/ban`, {
          method: 'POST', body: { reason: $('banReason').value }
        });
        closeModal('banModal');
        toast('账号已封禁', 'ok');
        await loadAdminStats(); await loadAdminUsers();
      } catch (e) { $('banError').textContent = e.message; }
      finally { btn.disabled = false; }
    });
    $('btnLogout').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      applyAuthUI();
      renderList();
      toast('已登出', 'ok');
    });

    document.querySelectorAll('.auth-tab').forEach(t => t.addEventListener('click', () => switchAuthTab(t.dataset.tab)));
    // 初始 HTML 中的"立即注册"链接在首次 switchAuthTab 前没有绑定，这里补上
    $('switchToRegister')?.addEventListener('click', e => { e.preventDefault(); switchAuthTab('register'); });

    $('authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('authSubmit');
      const isLogin = state.authMode === 'login';
      const originalText = isLogin ? '登录' : '注册';
      btn.disabled = true;
      btn.textContent = isLogin ? '登录中...' : '注册中...';
      $('authError').textContent = '';
      try {
        const r = await api(isLogin ? '/api/auth/login' : '/api/auth/register', {
          method: 'POST',
          body: { username: $('authUsername').value, password: $('authPassword').value }
        });
        state.user = r.user;
        applyAuthUI();
        closeModal('authModal');
        renderList();
        toast(isLogin ? '登录成功' : '注册成功，欢迎加入！', 'ok');
      } catch (err) {
        $('authError').textContent = err.message;
      } finally { btn.disabled = false; btn.textContent = originalText; }
    });

    $('btnAddSpot').addEventListener('click', () => {
      if (!state.user) { toast('请先登录后再添加机位', 'err'); openAuth('login'); return; }
      state.addMode = true;
      $('addModeBanner').style.display = 'flex';
      $('map').style.cursor = 'crosshair';
      toast('请在地图上点击选择一个位置');
    });
    $('btnCancelAdd').addEventListener('click', () => {
      state.addMode = false;
      $('addModeBanner').style.display = 'none';
      $('map').style.cursor = '';
    });

    // 图片上传预览
    $('uploadBox').addEventListener('click', () => $('spotImage').click());
    $('spotImage').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (f.size > 5 * 1024 * 1024) { toast('图片不能超过 5MB', 'err'); e.target.value = ''; return; }
      const reader = new FileReader();
      reader.onload = ev => {
        $('uploadPreview').src = ev.target.result;
        $('uploadPreview').style.display = 'block';
        $('uploadPlaceholder').style.display = 'none';
      };
      reader.readAsDataURL(f);
    });

    $('addForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.pendingCoords) { toast('请先在地图上选择坐标', 'err'); return; }
      const btn = $('addSubmit');
      btn.disabled = true;
      $('addError').textContent = '';
      try {
        const fd = new FormData();
        fd.append('x', state.pendingCoords.x);
        fd.append('y', state.pendingCoords.y);
        fd.append('region', $('spotRegion').value);
        fd.append('title', $('spotTitle').value);
        fd.append('desc', $('spotDesc').value);
        fd.append('tip', $('spotTip').value);
        fd.append('tags', JSON.stringify($('spotTags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean)));
        const img = $('spotImage').files[0];
        if (img) fd.append('image', img);

        const r = await api('/api/spots', { method: 'POST', body: fd });
        toast('机位已提交，等待管理员审核通过后展示', 'ok');
        closeModal('addModal');
        $('addForm').reset();
        $('uploadPreview').style.display = 'none';
        $('uploadPlaceholder').style.display = 'flex';
        state.pendingCoords = null;
        await loadSpots();
        // 询问是否查看审核进度
        setTimeout(async () => {
          if (await askConfirm('机位已提交审核！是否现在查看「我的机位」审核进度？', { okText: '去查看', cancelText: '稍后', danger: false })) openMySpots();
        }, 400);
      } catch (err) {
        $('addError').textContent = err.message;
      } finally { btn.disabled = false; }
    });

    // 关闭按钮
    document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.close)));
    document.querySelectorAll('.modal-backdrop').forEach(bd => {
      bd.addEventListener('click', (e) => { if (e.target === bd) bd.style.display = 'none'; });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') document.querySelectorAll('.modal-backdrop').forEach(b => b.style.display = 'none');
    });

    $('searchInput').addEventListener('input', renderList);
    $('regionFilter').addEventListener('change', renderList);
  }

  /* ---------------- 启动 ---------------- */
  async function init() {
    await initMap();
    bindEvents();
    try {
      const r = await api('/api/auth/me');
      state.user = r.user;
    } catch (e) { /* 未登录 */ }
    applyAuthUI();
    await loadSpots();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
