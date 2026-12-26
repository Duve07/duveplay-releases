(function () {
  'use strict';

  const STORAGE_KEYS = {
    SOURCES: 'duveplay_smarttv_sources_v1',
    FAVORITES: 'duveplay_smarttv_favorites_v1',
    LANG: 'duveplay_smarttv_lang_v1',
    ADULT_PIN: 'duveplay_smarttv_pin_v1'
  };

  const RELEASE_BASE = 'https://github.com/Duve07/duveplay-releases/releases/download/v2.8.0';

  const I18N = {
    fr: {
      nav_home: 'Accueil', nav_live: 'Direct TV', nav_fav: 'Favoris', nav_sources: 'Sources',
      nav_apps: 'Applications', nav_settings: 'Paramètres',
      add_source: 'Ajouter une source', hub_title: 'Playlists & Catalogues', all: 'Tout', live_tv: 'Chaînes TV en direct',
      vod: 'Films & Séries', no_sources_title: 'Aucune source installée',
      no_sources_desc: 'Compatible Samsung Tizen, Hisense VIDAA, LG webOS, Philips et PC. Ajoutez une playlist M3U, Xtream Codes, Stremio ou mHub.',
      channels_unit: 'éléments', open: 'Ouvrir', remove: 'Supprimer', refresh: 'Actualiser',
      language: 'Langue de l’interface', parental: 'Contrôle parental (18+)', active: 'Activé', inactive: 'Désactivé',
      all_countries: 'Tous les pays', sort_az: 'Tri A-Z', sort_default: 'Tri par défaut'
    },
    en: {
      nav_home: 'Home', nav_live: 'Live TV', nav_fav: 'Favorites', nav_sources: 'Sources',
      nav_apps: 'Apps', nav_settings: 'Settings',
      add_source: 'Add Source', hub_title: 'Playlists & Catalogs', all: 'All', live_tv: 'Live TV Channels',
      vod: 'Movies & Series', no_sources_title: 'No sources installed',
      no_sources_desc: 'Works on Samsung Tizen, Hisense VIDAA, LG webOS & PC browsers. Add an M3U, Xtream Codes, Stremio or mHub source.',
      channels_unit: 'items', open: 'Open', remove: 'Remove', refresh: 'Refresh',
      language: 'Interface Language', parental: 'Parental Control (18+)', active: 'Enabled', inactive: 'Disabled',
      all_countries: 'All countries', sort_az: 'Sort A-Z', sort_default: 'Default sort'
    }
  };

  const state = {
    tab: 'home',
    homeFilter: 'all',
    selectedSourceId: null,
    selectedCountry: 'ALL',
    sortAz: false,
    searchQuery: '',
    lang: localStorage.getItem(STORAGE_KEYS.LANG) || 'fr',
    adultLocked: Boolean(localStorage.getItem(STORAGE_KEYS.ADULT_PIN)),
    sources: loadJson(STORAGE_KEYS.SOURCES, []),
    favorites: loadJson(STORAGE_KEYS.FAVORITES, []),
    itemsBySource: {},
    hasProxy: false,
    player: {
      open: false,
      hls: null,
      list: [],
      index: 0,
      aspectIndex: 0,
      hudTimer: null,
      drawerOpen: false
    },
    modalMode: 'url'
  };

  function t(key) {
    return (I18N[state.lang] && I18N[state.lang][key]) || I18N.fr[key] || key;
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) { return fallback; }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEYS.SOURCES, JSON.stringify(state.sources));
    localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(state.favorites));
    localStorage.setItem(STORAGE_KEYS.LANG, state.lang);
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 3200);
  }

  async function detectProxy() {
    try {
      const r = await fetch('/api/proxy?url=invalid', { method: 'GET' });
      state.hasProxy = r.status === 400;
    } catch (_) {
      state.hasProxy = false;
    }
  }

  function wrapUrl(url) {
    if (!url || !/^https?:\/\//i.test(url)) return url;
    if (state.hasProxy) return `/api/proxy?url=${encodeURIComponent(url)}`;
    return url;
  }

  async function smartFetch(url, opts = {}) {
    try {
      const direct = await fetch(url, opts);
      if (direct.ok) return direct;
    } catch (_) {}
    if (state.hasProxy) {
      return await fetch(wrapUrl(url), opts);
    }
    throw new Error('CORS_OR_NETWORK');
  }

  async function smartFetchJson(url, method = 'GET', body = null) {
    const opts = { method, headers: { Accept: 'application/json' } };
    if (method === 'POST') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body || {});
    }
    const res = await smartFetch(url, opts);
    return await res.json();
  }

  function resolveRelUrl(base, entry) {
    if (/^https?:\/\//i.test(entry)) return entry.replace(/\/+$/, '');
    return new URL(entry, base.replace(/\/+$/, '') + '/').toString().replace(/\/+$/, '');
  }

  function locText(val, fallback) {
    if (typeof val === 'string') return val;
    if (val && typeof val === 'object') return val[state.lang] || val.fr || val.en || Object.values(val)[0] || fallback;
    return fallback;
  }

  function normalizeUrl(raw) {
    let url = (raw || '').trim();
    if (!url) return '';
    if (url.startsWith('stremio://')) url = 'https://' + url.slice('stremio://'.length);
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const blobMatch = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
    if (blobMatch) url = `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}`;
    return url;
  }

  function isAdultText(str) {
    return /\b(xxx|18\+|adult|porn|erotic|playboy|penthouse|dorcel|hustler|brazzers|xvideos|redtube)\b/i.test(str || '');
  }

  function inferCountry(name, group) {
    const s = `${group || ''} ${name || ''}`.toUpperCase();
    if (/\b(FR|FRANCE|FRENCH|TF1|M6|CANAL\+|BEIN.*FR|RMC)\b/.test(s)) return 'France';
    if (/\b(UK|GB|UNITED KINGDOM|BBC|ITV|SKY UK)\b/.test(s)) return 'UK';
    if (/\b(US|USA|UNITED STATES|CNN|ESPN|HBO|FOX)\b/.test(s)) return 'USA';
    if (/\b(ES|SPAIN|ESPANA|MOVISTAR)\b/.test(s)) return 'Spain';
    if (/\b(DE|GERMANY|DEUTSCH|ARD|ZDF|SKY DE)\b/.test(s)) return 'Germany';
    if (/\b(IT|ITALY|ITALIA|RAI|MEDIASET)\b/.test(s)) return 'Italy';
    if (/\b(AR|ARAB|MBC|AL JAZEERA|BEIN.*AR|ROTANA)\b/.test(s)) return 'Arabic';
    if (/\b(PT|PORTUGAL|BR|BRAZIL|GLOBO)\b/.test(s)) return 'Portugal / Brazil';
    if (/\b(AF|AFRICA|AFRIQUE|RTI|RTS|CRTV|2STV|NCI)\b/.test(s)) return 'Africa';
    return 'International';
  }

  function parseM3U(text, sourceId) {
    const lines = text.split(/\r?\n/);
    const items = [];
    let current = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
        const groupMatch = line.match(/group-title="([^"]*)"/i);
        const commaIdx = line.lastIndexOf(',');
        const name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : 'Channel';
        const group = groupMatch ? groupMatch[1].trim() : 'TV';
        current = {
          id: `${sourceId}_${items.length}`,
          sourceId,
          name,
          group,
          country: inferCountry(name, group),
          logo: logoMatch ? logoMatch[1].trim() : '',
          kind: /\b(movie|film|vod|series|série)\b/i.test(group) ? 'vod' : 'live',
          adult: isAdultText(name) || isAdultText(group),
          url: ''
        };
      } else if (!line.startsWith('#') && /^https?:\/\//i.test(line)) {
        if (current) {
          current.url = line;
          items.push(current);
          current = null;
        }
      }
    }
    return items;
  }

  function parseW3U(json, sourceId) {
    const list = json.stations || json.channels || json.groups?.flatMap(g => g.stations || []) || [];
    return list.filter(x => x && x.url).map((x, idx) => ({
      id: `${sourceId}_${idx}`,
      sourceId,
      name: x.name || `Channel ${idx + 1}`,
      group: x.group || 'TV',
      country: inferCountry(x.name, x.group),
      logo: x.image || x.logo || '',
      kind: 'live',
      adult: isAdultText(x.name),
      url: x.url
    }));
  }

  async function loadMhubV2Addon(base, sourceId, outItems) {
    const lang = state.lang || 'fr';
    const region = lang === 'en' ? 'GB' : 'FR';
    const m = await smartFetchJson(`${base}/mhub-addon.json?language=${lang}&region=${region}`);
    if (!m || typeof m !== 'object') return false;

    if (Array.isArray(m.addons)) {
      let okAny = false;
      for (const entry of m.addons) {
        const eu = typeof entry === 'string' ? entry : (entry && entry.url) || '';
        if (!eu) continue;
        try {
          const childBase = resolveRelUrl(base, eu);
          if (await loadMhubV2Addon(childBase, sourceId, outItems)) okAny = true;
        } catch (_) {}
      }
      return okAny;
    }

    if (m.specVersion !== 2) return false;
    const catalogs = Array.isArray(m.catalogs) ? m.catalogs : [];
    for (const cat of catalogs.slice(0, 4)) {
      try {
        const catType = cat.type || 'live';
        const catId = cat.id || 'channels';
        const data = await smartFetchJson(
          `${base}/catalog/${encodeURIComponent(catType)}/${encodeURIComponent(catId)}.json?language=${lang}&region=${region}`
        );
        const list = Array.isArray(data && data.items) ? data.items : [];
        for (const it of list) {
          const imgs = it.images || {};
          const group = (Array.isArray(it.tags) && it.tags[0]) || (Array.isArray(it.genres) && it.genres[0]) || locText(cat.name, catType);
          outItems.push({
            id: String(it.id || `${sourceId}_${outItems.length}`),
            sourceId,
            name: String(it.name || 'Sans titre'),
            group: String(group || 'TV'),
            country: inferCountry(it.name, group),
            logo: imgs.logo || imgs.poster || it.logo || '',
            kind: catType === 'live' ? 'live' : 'vod',
            mhubBase: base,
            mhubType: it.type || catType,
            mhubIds: it.ids || {},
            adult: isAdultText(it.name) || isAdultText(group),
            url: it.url || ''
          });
        }
      } catch (_) {}
    }
    return true;
  }

  async function loadMhubV1Addon(base, sourceId, outItems) {
    const lang = state.lang || 'fr';
    const region = lang === 'en' ? 'GB' : 'FR';
    for (const eng of ['mediahubmx', 'mediaurl']) {
      try {
        const m = await smartFetchJson(`${base}/${eng}.json`, 'POST', { language: lang, region });
        if (!m || !m.id) continue;
        const cats = Array.isArray(m.catalogs) && m.catalogs.length
          ? m.catalogs
          : [{ id: 'iptv', kind: 'iptv', name: m.name || 'Live TV' }];
        for (const cat of cats.slice(0, 4)) {
          try {
            const data = await smartFetchJson(`${base}/${eng}-catalog.json`, 'POST', {
              language: lang, region, adult: !state.adultLocked,
              kind: cat.kind || 'iptv', id: cat.id || 'iptv'
            });
            const list = Array.isArray(data && data.items) ? data.items : [];
            for (const it of list) {
              const group = it.group || locText(cat.name, 'TV');
              outItems.push({
                id: String(it.id || `${sourceId}_${outItems.length}`),
                sourceId,
                name: String(it.name || 'Sans titre'),
                group: String(group),
                country: inferCountry(it.name, group),
                logo: it.logo || it.poster || '',
                kind: (cat.kind === 'iptv' || !cat.kind) ? 'live' : 'vod',
                mhubV1Base: base,
                mhubV1Engine: eng,
                adult: isAdultText(it.name) || isAdultText(group),
                url: it.url || ''
              });
            }
          } catch (_) {}
        }
        return true;
      } catch (_) {}
    }
    return false;
  }

  async function loadSourceItems(source) {
    const url = source.url;
    const base = url.replace(/\/(mhub-addon|mediahubmx|mediaurl|manifest)\.json(\?.*)?$/i, '').replace(/\/+$/, '');
    try {
      // 1. GitHub directory tree support
      const treeMatch = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)$/i);
      if (treeMatch) {
        const apiUrl = `https://api.github.com/repos/${treeMatch[1]}/${treeMatch[2]}/contents/${treeMatch[4]}?ref=${treeMatch[3]}`;
        const res = await smartFetch(apiUrl);
        const files = await res.json();
        const m3uFiles = (Array.isArray(files) ? files : []).filter(f => /\.m3u8?$/i.test(f.name) && f.download_url).slice(0, 12);
        const all = [];
        for (const f of m3uFiles) {
          try {
            const r = await smartFetch(f.download_url);
            all.push(...parseM3U(await r.text(), source.id));
          } catch (_) {}
        }
        state.itemsBySource[source.id] = all;
        return all;
      }

      // 2. Direct M3U / M3U8 / Xtream get.php
      if (/(\.m3u8?(\?.*)?$|get\.php\?.*type=m3u)/i.test(url)) {
        const res = await smartFetch(url);
        const items = parseM3U(await res.text(), source.id);
        state.itemsBySource[source.id] = items;
        return items;
      }

      // 3. mHub v2 (/mhub-addon.json)
      try {
        const v2Items = [];
        if (await loadMhubV2Addon(base, source.id, v2Items) && v2Items.length) {
          source.type = 'mhub';
          state.itemsBySource[source.id] = v2Items;
          return v2Items;
        }
      } catch (_) {}

      // 4. mHub v1 (/mediahubmx.json or /mediaurl.json)
      try {
        const v1Items = [];
        if (await loadMhubV1Addon(base, source.id, v1Items) && v1Items.length) {
          source.type = 'mhub';
          state.itemsBySource[source.id] = v1Items;
          return v1Items;
        }
      } catch (_) {}

      // 5. Stremio (/manifest.json)
      try {
        const manifestUrl = /manifest\.json$/i.test(url) ? url : `${base}/manifest.json`;
        const manifest = await smartFetchJson(manifestUrl);
        if (manifest && Array.isArray(manifest.catalogs)) {
          source.type = 'stremio';
          const items = [];
          for (const cat of manifest.catalogs.slice(0, 6)) {
            try {
              const cj = await smartFetchJson(`${base}/catalog/${encodeURIComponent(cat.type)}/${encodeURIComponent(cat.id)}.json`);
              const metas = (cj && (cj.metas || cj.items)) || [];
              for (const m of metas) {
                items.push({
                  id: m.id || `${source.id}_${items.length}`,
                  sourceId: source.id,
                  name: m.name || m.title || 'Sans titre',
                  group: cat.name || cat.type || 'Catalogue',
                  country: 'International',
                  logo: m.poster || m.logo || '',
                  kind: (cat.type === 'tv' || cat.type === 'channel' || cat.type === 'iptv') ? 'live' : 'vod',
                  stremioType: cat.type,
                  stremioBase: base,
                  adult: isAdultText(m.name),
                  url: m.url || ''
                });
              }
            } catch (_) {}
          }
          state.itemsBySource[source.id] = items;
          return items;
        }
      } catch (_) {}

      // 6. Universal fallback: sniff M3U or W3U JSON
      const res = await smartFetch(url);
      const text = await res.text();
      if (text.trim().startsWith('#EXTM3U') || text.includes('#EXTINF:')) {
        const items = parseM3U(text, source.id);
        state.itemsBySource[source.id] = items;
        return items;
      }
      if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
        const json = JSON.parse(text);
        const items = parseW3U(json, source.id);
        state.itemsBySource[source.id] = items;
        return items;
      }
      return [];
    } catch (err) {
      console.error('loadSourceItems error', err);
      if (String(err.message) === 'CORS_OR_NETWORK' && !state.hasProxy) {
        showToast('Ce serveur bloque le navigateur (CORS). Déployez sur Cloudflare Pages avec /api/proxy.');
      }
      return [];
    }
  }

  async function resolvePlaybackUrl(item) {
    if (item.url) {
      // If mHub v2 resolver exists, resolve indirect links
      if (item.mhubBase && !/\.(m3u8|mp4|ts)(\?|$)/i.test(item.url)) {
        try {
          const r = await smartFetchJson(`${item.mhubBase}/resolve?url=${encodeURIComponent(item.url)}`);
          if (r && r.url) return r.url;
        } catch (_) {}
      }
      return item.url;
    }
    if (item.mhubBase && item.mhubType) {
      try {
        const r = await smartFetchJson(`${item.mhubBase}/source/${encodeURIComponent(item.mhubType)}/${encodeURIComponent(item.id)}.json?language=${state.lang || 'fr'}`);
        const playable = (r && Array.isArray(r.sources) ? r.sources : []).find(s => s.url && /^https?:\/\//i.test(s.url));
        if (playable) return playable.url;
      } catch (_) {}
    }
    if (item.stremioBase && item.stremioType) {
      try {
        const data = await smartFetchJson(`${item.stremioBase}/stream/${encodeURIComponent(item.stremioType)}/${encodeURIComponent(item.id)}.json`);
        const playable = (data.streams || []).find(s => s.url && /^https?:\/\//i.test(s.url));
        if (playable) return playable.url;
      } catch (_) {}
    }
    return '';
  }

  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
      el.textContent = t(el.dataset.i18n);
    });
  }

  function getAllItems() {
    let all = [];
    for (const s of state.sources) all = all.concat(state.itemsBySource[s.id] || []);
    if (state.adultLocked) all = all.filter(x => !x.adult);
    return all;
  }

  function render() {
    applyI18n();
    document.querySelectorAll('.rail-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === state.tab);
    });

    const titleEl = document.getElementById('page-title');
    const filterBar = document.getElementById('filter-bar');
    const content = document.getElementById('content-area');
    const searchEl = document.getElementById('search-input');

    filterBar.innerHTML = '';
    content.innerHTML = '';
    searchEl.style.display = (state.tab === 'live' || state.selectedSourceId) ? 'block' : 'none';

    if (state.tab === 'home') {
      if (state.selectedSourceId) {
        const src = state.sources.find(s => s.id === state.selectedSourceId);
        titleEl.textContent = src ? src.name : t('hub_title');
        renderChannelBrowser(state.itemsBySource[state.selectedSourceId] || [], true);
        return;
      }
      titleEl.textContent = t('hub_title');
      renderHomeHub(filterBar, content);
    } else if (state.tab === 'live') {
      titleEl.textContent = t('nav_live');
      renderChannelBrowser(getAllItems().filter(x => x.kind === 'live'), false);
    } else if (state.tab === 'favorites') {
      titleEl.textContent = t('nav_fav');
      renderFavorites(content);
    } else if (state.tab === 'sources') {
      titleEl.textContent = t('nav_sources');
      renderSourcesManager(content);
    } else if (state.tab === 'downloads') {
      titleEl.textContent = t('nav_apps');
      renderDownloads(content);
    } else if (state.tab === 'settings') {
      titleEl.textContent = t('nav_settings');
      renderSettings(content);
    }
  }

  function renderHomeHub(filterBar, content) {
    [
      { id: 'all', label: t('all') },
      { id: 'live', label: t('live_tv') },
      { id: 'vod', label: t('vod') }
    ].forEach(f => {
      const chip = document.createElement('button');
      chip.className = `chip focusable ${state.homeFilter === f.id ? 'active' : ''}`;
      chip.textContent = f.label;
      chip.tabIndex = 0;
      chip.onclick = () => { state.homeFilter = f.id; render(); };
      filterBar.appendChild(chip);
    });

    const visibleSources = state.sources.filter(s => {
      if (state.homeFilter === 'all') return true;
      const items = state.itemsBySource[s.id] || [];
      return !items.length || items.some(it => it.kind === state.homeFilter);
    });

    if (!visibleSources.length) {
      content.innerHTML = `
        <div class="empty-box">
          <h2>${t('no_sources_title')}</h2>
          <p>${t('no_sources_desc')}</p>
          <button class="btn btn-primary focusable" id="empty-add-btn" tabindex="0">＋ ${t('add_source')}</button>
        </div>`;
      const btn = document.getElementById('empty-add-btn');
      if (btn) btn.onclick = openSourceModal;
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'hub-grid';
    visibleSources.forEach(src => {
      const items = state.itemsBySource[src.id] || [];
      const card = document.createElement('button');
      card.className = 'hub-card focusable';
      card.tabIndex = 0;
      card.innerHTML = `
        <div class="hub-card-top">
          <span class="hub-badge">${(src.type || 'M3U').toUpperCase()}</span>
          <span class="hub-meta">${items.length} ${t('channels_unit')}</span>
        </div>
        <div class="hub-name">${escapeHtml(src.name)}</div>
        <div class="hub-meta">${t('open')} →</div>
      `;
      card.onclick = () => { state.selectedSourceId = src.id; state.selectedCountry = 'ALL'; render(); };
      grid.appendChild(card);
    });
    content.appendChild(grid);
  }

  function renderChannelBrowser(rawItems, showBackBtn) {
    const filterBar = document.getElementById('filter-bar');
    const content = document.getElementById('content-area');

    if (showBackBtn) {
      const back = document.createElement('button');
      back.className = 'btn focusable';
      back.textContent = '← Playlists';
      back.tabIndex = 0;
      back.onclick = () => { state.selectedSourceId = null; render(); };
      filterBar.appendChild(back);
    }

    let items = state.adultLocked ? rawItems.filter(x => !x.adult) : rawItems.slice();
    const countries = ['ALL', ...Array.from(new Set(items.map(i => i.country))).sort()];

    countries.slice(0, 10).forEach(c => {
      const chip = document.createElement('button');
      chip.className = `chip focusable ${state.selectedCountry === c ? 'active' : ''}`;
      chip.textContent = c === 'ALL' ? t('all_countries') : c;
      chip.tabIndex = 0;
      chip.onclick = () => { state.selectedCountry = c; render(); };
      filterBar.appendChild(chip);
    });

    const sortChip = document.createElement('button');
    sortChip.className = `chip focusable ${state.sortAz ? 'active' : ''}`;
    sortChip.textContent = state.sortAz ? t('sort_az') : t('sort_default');
    sortChip.tabIndex = 0;
    sortChip.onclick = () => { state.sortAz = !state.sortAz; render(); };
    filterBar.appendChild(sortChip);

    if (state.selectedCountry !== 'ALL') items = items.filter(i => i.country === state.selectedCountry);
    if (state.searchQuery.trim()) {
      const q = state.searchQuery.trim().toLowerCase();
      items = items.filter(i => i.name.toLowerCase().includes(q) || (i.group || '').toLowerCase().includes(q));
    }
    if (state.sortAz) items.sort((a, b) => a.name.localeCompare(b.name));

    if (!items.length) {
      content.innerHTML = `<div class="empty-box"><h2>0 ${t('channels_unit')}</h2><p>${t('no_sources_desc')}</p></div>`;
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'media-grid';
    items.slice(0, 160).forEach((item, idx) => {
      const card = document.createElement('button');
      card.className = 'channel-card focusable';
      card.tabIndex = 0;
      const initials = (item.name || 'TV').slice(0, 2).toUpperCase();
      card.innerHTML = `
        <div class="channel-logo">${item.logo ? `<img src="${escapeAttr(item.logo)}" alt="" onerror="this.remove()">` : initials}</div>
        <div class="channel-info">
          <div class="channel-name">${escapeHtml(item.name)}</div>
          <div class="channel-sub">${escapeHtml(item.country)} · ${escapeHtml(item.group)}</div>
        </div>`;
      card.onclick = () => openPlayer(items, idx);
      grid.appendChild(card);
    });
    content.appendChild(grid);
  }

  function renderFavorites(content) {
    if (!state.favorites.length) {
      content.innerHTML = `<div class="empty-box"><h2>${t('nav_fav')}</h2><p>Ajoutez vos chaînes préférées avec le bouton ♥ pendant la lecture.</p></div>`;
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'media-grid';
    state.favorites.forEach((item, idx) => {
      const card = document.createElement('button');
      card.className = 'channel-card focusable';
      card.tabIndex = 0;
      card.innerHTML = `
        <div class="channel-logo">${item.logo ? `<img src="${escapeAttr(item.logo)}" alt="" onerror="this.remove()">` : '♥'}</div>
        <div class="channel-info">
          <div class="channel-name">${escapeHtml(item.name)}</div>
          <div class="channel-sub">${escapeHtml(item.country || '')}</div>
        </div>`;
      card.onclick = () => openPlayer(state.favorites, idx);
      grid.appendChild(card);
    });
    content.appendChild(grid);
  }

  function renderSourcesManager(content) {
    if (!state.sources.length) {
      content.innerHTML = `<div class="empty-box"><h2>${t('no_sources_title')}</h2><p>${t('no_sources_desc')}</p></div>`;
      return;
    }
    const list = document.createElement('div');
    list.className = 'settings-list';
    state.sources.forEach(src => {
      const count = (state.itemsBySource[src.id] || []).length;
      const row = document.createElement('div');
      row.className = 'setting-row';
      row.innerHTML = `
        <div>
          <div class="setting-title">${escapeHtml(src.name)}</div>
          <div class="setting-desc">${(src.type || 'M3U').toUpperCase()} · ${count} ${t('channels_unit')}</div>
        </div>
        <div style="display:flex;gap:10px;">
          <button class="btn focusable btn-refresh" tabindex="0">${t('refresh')}</button>
          <button class="btn btn-danger focusable btn-del" tabindex="0">${t('remove')}</button>
        </div>`;
      row.querySelector('.btn-refresh').onclick = async () => {
        showToast('Actualisation...');
        await loadSourceItems(src);
        render();
        showToast('Source actualisée');
      };
      row.querySelector('.btn-del').onclick = () => {
        state.sources = state.sources.filter(s => s.id !== src.id);
        delete state.itemsBySource[src.id];
        saveState();
        render();
      };
      list.appendChild(row);
    });
    content.appendChild(list);
  }

  function renderDownloads(content) {
    const apps = [
      { name: 'Android Mobile / Android TV / Fire TV', desc: 'APK signé officiel v2.8.0 · Code Downloader : 3229316', url: `${RELEASE_BASE}/DuvePlay-v2.8-release.apk`, btn: 'Télécharger .APK' },
      { name: 'LG webOS Smart TV', desc: 'Package natif LG webOS 4 à 24 (webOS Dev Manager)', url: `${RELEASE_BASE}/DuvePlay-LG-webOS-TV.ipk`, btn: 'Télécharger .IPK' },
      { name: 'Windows PC (64-bit)', desc: 'Application bureau Windows (décompresser et lancer duveplay_flutter.exe)', url: `${RELEASE_BASE}/DuvePlay-Windows-x64.zip`, btn: 'Télécharger .ZIP' },
      { name: 'iPhone & iPad (iOS)', desc: 'Package .IPA (AltStore / SideStore / Sideloadly)', url: `${RELEASE_BASE}/DuvePlay-iOS-unsigned.ipa`, btn: 'Télécharger .IPA' }
    ];
    const list = document.createElement('div');
    list.className = 'settings-list';
    apps.forEach(a => {
      const row = document.createElement('div');
      row.className = 'setting-row';
      row.innerHTML = `
        <div>
          <div class="setting-title">${a.name}</div>
          <div class="setting-desc">${a.desc}</div>
        </div>
        <a class="btn btn-primary focusable" href="${a.url}" tabindex="0">${a.btn}</a>`;
      list.appendChild(row);
    });
    content.appendChild(list);
  }

  function renderSettings(content) {
    const list = document.createElement('div');
    list.className = 'settings-list';

    const langRow = document.createElement('div');
    langRow.className = 'setting-row';
    langRow.innerHTML = `
      <div>
        <div class="setting-title">${t('language')}</div>
        <div class="setting-desc">FR · EN</div>
      </div>
      <div class="chip-row" style="margin:0;">
        ${['fr', 'en'].map(code => `<button class="chip focusable ${state.lang === code ? 'active' : ''}" data-lang="${code}" tabindex="0">${code.toUpperCase()}</button>`).join('')}
      </div>`;
    langRow.querySelectorAll('[data-lang]').forEach(btn => {
      btn.onclick = () => { state.lang = btn.dataset.lang; saveState(); render(); };
    });
    list.appendChild(langRow);

    const pinRow = document.createElement('div');
    pinRow.className = 'setting-row';
    pinRow.innerHTML = `
      <div>
        <div class="setting-title">${t('parental')}</div>
        <div class="setting-desc">${state.adultLocked ? t('active') : t('inactive')}</div>
      </div>
      <button class="btn focusable" id="btn-toggle-pin" tabindex="0">${state.adultLocked ? 'Désactiver' : 'Activer (PIN 0000)'}</button>`;
    pinRow.querySelector('#btn-toggle-pin').onclick = () => {
      if (state.adultLocked) { localStorage.removeItem(STORAGE_KEYS.ADULT_PIN); state.adultLocked = false; }
      else { localStorage.setItem(STORAGE_KEYS.ADULT_PIN, '0000'); state.adultLocked = true; }
      render();
    };
    list.appendChild(pinRow);
    content.appendChild(list);
  }

  function openSourceModal() {
    document.getElementById('source-modal').classList.add('open');
    document.getElementById('input-source-url').focus();
  }
  function closeSourceModal() {
    document.getElementById('source-modal').classList.remove('open');
  }

  async function saveNewSource() {
    let url = '', name = '', type = 'm3u';
    if (state.modalMode === 'xtream') {
      const server = document.getElementById('input-xt-server').value.trim().replace(/\/+$/, '');
      const user = document.getElementById('input-xt-user').value.trim();
      const pass = document.getElementById('input-xt-pass').value.trim();
      if (!server || !user || !pass) return showToast('Remplissez serveur, utilisateur et mot de passe');
      url = `${server}/get.php?username=${encodeURIComponent(user)}&password=${encodeURIComponent(pass)}&type=m3u_plus&output=m3u8`;
      name = `Xtream · ${user}`;
      type = 'xtream';
    } else {
      url = normalizeUrl(document.getElementById('input-source-url').value);
      if (!url) return showToast('Collez une URL valide');
      name = document.getElementById('input-source-name').value.trim() || new URL(url).hostname;
      if (/manifest\.json$/i.test(url)) type = 'stremio';
    }
    const source = { id: 'src_' + Date.now(), name, url, type };
    closeSourceModal();
    showToast('Chargement de la source...');
    const items = await loadSourceItems(source);
    state.sources.push(source);
    saveState();
    render();
    showToast(`${name} : ${items.length} ${t('channels_unit')}`);
  }

  const ASPECT_MODES = [
    { label: 'Adapter', fit: 'contain' },
    { label: 'Remplir', fit: 'cover' },
    { label: 'Étirer 16:9', fit: 'fill' }
  ];

  async function openPlayer(list, index) {
    state.player.list = list;
    state.player.index = index;
    state.player.open = true;
    state.player.drawerOpen = false;
    document.getElementById('player-overlay').classList.add('open');
    document.getElementById('player-drawer').classList.remove('open');
    await playCurrentItem();
    showPlayerHud();
  }

  async function playCurrentItem() {
    const item = state.player.list[state.player.index];
    if (!item) return;

    document.getElementById('player-title').textContent = item.name;
    document.getElementById('player-live-pill').style.display = item.kind === 'live' ? 'inline-block' : 'none';
    updateFavButton(item);
    renderDrawer();

    const video = document.getElementById('tv-video');
    if (state.player.hls) { state.player.hls.destroy(); state.player.hls = null; }

    const rawUrl = await resolvePlaybackUrl(item);
    if (!rawUrl) return showToast('Aucun flux direct disponible');

    const playUrl = state.hasProxy ? wrapUrl(rawUrl) : rawUrl;
    if (window.Hls && window.Hls.isSupported() && (/\.m3u8(\?|$)/i.test(rawUrl) || item.kind === 'live')) {
      const hls = new window.Hls({ enableWorker: true, manifestLoadingMaxRetry: 4, levelLoadingMaxRetry: 4, fragLoadingMaxRetry: 6 });
      hls.loadSource(playUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else { hls.destroy(); video.src = playUrl; video.play().catch(() => {}); }
        }
      });
      state.player.hls = hls;
    } else {
      video.src = playUrl;
      video.play().catch(() => {});
    }
  }

  function closePlayer() {
    const video = document.getElementById('tv-video');
    if (state.player.hls) { state.player.hls.destroy(); state.player.hls = null; }
    video.pause();
    video.removeAttribute('src');
    video.load();
    state.player.open = false;
    document.getElementById('player-overlay').classList.remove('open');
  }

  function zap(delta) {
    if (!state.player.list.length) return;
    state.player.index = (state.player.index + delta + state.player.list.length) % state.player.list.length;
    playCurrentItem();
    showPlayerHud();
  }

  function showPlayerHud() {
    const hud = document.getElementById('player-hud');
    hud.classList.remove('hidden');
    clearTimeout(state.player.hudTimer);
    state.player.hudTimer = setTimeout(() => {
      if (state.player.open && !state.player.drawerOpen) hud.classList.add('hidden');
    }, 5500);
  }

  function updateFavButton(item) {
    const isFav = state.favorites.some(f => f.name === item.name && f.url === item.url);
    document.getElementById('btn-player-fav').textContent = isFav ? '♥ Dans les favoris' : '♡ Favori';
  }

  function renderDrawer() {
    const listEl = document.getElementById('drawer-list');
    listEl.innerHTML = '';
    state.player.list.slice(0, 120).forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.className = `drawer-item focusable ${idx === state.player.index ? 'current' : ''}`;
      btn.tabIndex = 0;
      btn.textContent = `${idx + 1}. ${item.name}`;
      btn.onclick = () => { state.player.index = idx; playCurrentItem(); };
      listEl.appendChild(btn);
    });
  }

  function moveFocus(dir) {
    const active = document.activeElement;
    const scope = state.player.open
      ? (state.player.drawerOpen ? document.getElementById('player-drawer') : document.getElementById('player-hud'))
      : (document.getElementById('source-modal').classList.contains('open') ? document.getElementById('source-modal') : document.getElementById('app'));
    const nodes = Array.from(scope.querySelectorAll('.focusable')).filter(el => el.offsetParent !== null);
    if (!nodes.length) return;
    if (!active || !nodes.includes(active)) { nodes[0].focus(); return; }

    const r1 = active.getBoundingClientRect();
    const cx1 = r1.left + r1.width / 2, cy1 = r1.top + r1.height / 2;
    let best = null, bestScore = Infinity;

    for (const el of nodes) {
      if (el === active) continue;
      const r2 = el.getBoundingClientRect();
      const dx = (r2.left + r2.width / 2) - cx1;
      const dy = (r2.top + r2.height / 2) - cy1;
      if (dir === 'ArrowRight' && dx <= 10) continue;
      if (dir === 'ArrowLeft' && dx >= -10) continue;
      if (dir === 'ArrowDown' && dy <= 10) continue;
      if (dir === 'ArrowUp' && dy >= -10) continue;
      const primary = (dir === 'ArrowLeft' || dir === 'ArrowRight') ? Math.abs(dx) : Math.abs(dy);
      const secondary = (dir === 'ArrowLeft' || dir === 'ArrowRight') ? Math.abs(dy) : Math.abs(dx);
      const score = primary + secondary * 2.4;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { best.focus(); best.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }

  // Universal Smart TV Remote Listener (Samsung Tizen 10009, LG webOS 461, Hisense VIDAA 8/27)
  document.addEventListener('keydown', (e) => {
    const code = e.keyCode;
    const key = e.key;
    const isBack = code === 10009 || code === 461 || key === 'Escape' || (key === 'Backspace' && document.activeElement.tagName !== 'INPUT');

    if (isBack) {
      e.preventDefault();
      if (state.player.open) {
        if (state.player.drawerOpen) {
          state.player.drawerOpen = false;
          document.getElementById('player-drawer').classList.remove('open');
        } else closePlayer();
      } else if (document.getElementById('source-modal').classList.contains('open')) {
        closeSourceModal();
      } else if (state.selectedSourceId) {
        state.selectedSourceId = null;
        render();
      }
      return;
    }

    if (state.player.open) {
      showPlayerHud();
      if (code === 427 || key === 'PageUp') { e.preventDefault(); zap(-1); return; }
      if (code === 428 || key === 'PageDown') { e.preventDefault(); zap(1); return; }
      if (code === 415 || code === 19 || key === 'MediaPlayPause') {
        e.preventDefault();
        const v = document.getElementById('tv-video');
        v.paused ? v.play() : v.pause();
        return;
      }
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) {
      if (document.activeElement.tagName === 'INPUT' && (key === 'ArrowLeft' || key === 'ArrowRight')) return;
      e.preventDefault();
      moveFocus(key);
    }
  });

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function escapeAttr(s) { return escapeHtml(s); }

  async function init() {
    await detectProxy();

    document.querySelectorAll('.rail-btn').forEach(btn => {
      btn.onclick = () => { state.tab = btn.dataset.tab; state.selectedSourceId = null; render(); };
    });

    document.getElementById('btn-fullscreen').onclick = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    };

    document.getElementById('btn-add-source').onclick = openSourceModal;
    document.getElementById('btn-cancel-source').onclick = closeSourceModal;
    document.getElementById('btn-save-source').onclick = saveNewSource;

    document.querySelectorAll('#source-mode-row .chip').forEach(chip => {
      chip.onclick = () => {
        state.modalMode = chip.dataset.mode;
        document.querySelectorAll('#source-mode-row .chip').forEach(c => c.classList.toggle('active', c === chip));
        document.getElementById('mode-url-fields').style.display = state.modalMode === 'url' ? 'block' : 'none';
        document.getElementById('mode-xtream-fields').style.display = state.modalMode === 'xtream' ? 'block' : 'none';
      };
    });

    document.getElementById('search-input').addEventListener('input', (e) => { state.searchQuery = e.target.value; render(); });
    document.getElementById('btn-player-back').onclick = closePlayer;
    document.getElementById('btn-player-prev').onclick = () => zap(-1);
    document.getElementById('btn-player-next').onclick = () => zap(1);
    document.getElementById('btn-player-play').onclick = () => {
      const v = document.getElementById('tv-video');
      if (v.paused) { v.play(); document.getElementById('btn-player-play').textContent = '⏸ Pause'; }
      else { v.pause(); document.getElementById('btn-player-play').textContent = '▶ Lecture'; }
      showPlayerHud();
    };
    document.getElementById('btn-player-aspect').onclick = () => {
      state.player.aspectIndex = (state.player.aspectIndex + 1) % ASPECT_MODES.length;
      const mode = ASPECT_MODES[state.player.aspectIndex];
      document.getElementById('tv-video').style.objectFit = mode.fit;
      document.getElementById('btn-player-aspect').textContent = `Format : ${mode.label}`;
      showPlayerHud();
    };
    document.getElementById('btn-player-mute').onclick = () => {
      const v = document.getElementById('tv-video');
      v.muted = !v.muted;
      document.getElementById('btn-player-mute').textContent = v.muted ? '🔇 Muet' : '🔊 Son';
      showPlayerHud();
    };
    document.getElementById('btn-player-fav').onclick = () => {
      const item = state.player.list[state.player.index];
      if (!item) return;
      const idx = state.favorites.findIndex(f => f.name === item.name && f.url === item.url);
      if (idx >= 0) state.favorites.splice(idx, 1);
      else state.favorites.push(item);
      saveState();
      updateFavButton(item);
    };
    document.getElementById('btn-player-drawer').onclick = () => {
      state.player.drawerOpen = !state.player.drawerOpen;
      document.getElementById('player-drawer').classList.toggle('open', state.player.drawerOpen);
    };
    document.getElementById('btn-close-drawer').onclick = () => {
      state.player.drawerOpen = false;
      document.getElementById('player-drawer').classList.remove('open');
    };
    document.getElementById('player-overlay').addEventListener('mousemove', showPlayerHud);

    render();
    Promise.all(state.sources.map(loadSourceItems)).then(() => render());
  }

  init();
})();
