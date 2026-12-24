/* Rei dos Canais — lógica comum às versões PC, TV e celular.
   Sem framework e sem build: cada página inclui este arquivo com <script src>. */
(function () {
  'use strict';

  var API = 'https://api.reidoscanais.love';
  var FAV_KEY = 'rei:favoritos:v1';
  var REC_KEY = 'rei:recentes:v1';
  var CACHE_KEY = 'rei:canais-cache:v1';
  var REC_MAX = 12;
  var EMBED_TIMEOUT_MS = 8000;

  /* ---------- Texto / busca sem acento ---------- */
  function norm(s) {
    return (s || '').toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]/g, '');
  }
  // Como norm(), mas preserva os espaços: "sao paulo" casa com "São Paulo".
  function normSearch(s) {
    return (s || '').toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  }
  // Todas as palavras do termo precisam aparecer no texto (sem acento/caixa).
  function matches(text, term) {
    var t = normSearch(term);
    if (!t) return true;
    var hay = normSearch(text);
    return t.split(' ').every(function (w) { return hay.indexOf(w) !== -1; });
  }
  function esc(s) {
    return (s == null ? '' : s).toString().replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------- localStorage tolerante a falhas ---------- */
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    getJSON: function (k, fallback) {
      try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; }
      catch (e) { return fallback; }
    },
    setJSON: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };

  /* ---------- Favoritos e recentes (canais) ---------- */
  function channelKey(ch) {
    if (!ch) return '';
    return ch.id != null ? 'id:' + ch.id : 'nome:' + norm(ch.name);
  }
  function getFavorites() { var v = store.getJSON(FAV_KEY, []); return Array.isArray(v) ? v : []; }
  function isFavorite(ch) { return getFavorites().indexOf(channelKey(ch)) !== -1; }
  function toggleFavorite(ch) {
    var key = channelKey(ch), favs = getFavorites(), i = favs.indexOf(key);
    if (i === -1) favs.push(key); else favs.splice(i, 1);
    store.setJSON(FAV_KEY, favs);
    return i === -1; // true = virou favorito
  }
  function getRecents() { var v = store.getJSON(REC_KEY, []); return Array.isArray(v) ? v : []; }
  function addRecent(ch) {
    var key = channelKey(ch);
    if (!key) return;
    var rec = getRecents().filter(function (k) { return k !== key; });
    rec.unshift(key);
    store.setJSON(REC_KEY, rec.slice(0, REC_MAX));
  }
  // Resolve as chaves salvas contra a lista atual de canais (dados sempre frescos).
  function resolveKeys(keys, channels) {
    var byKey = {};
    (channels || []).forEach(function (ch) { byKey[channelKey(ch)] = ch; });
    return keys.map(function (k) { return byKey[k]; }).filter(Boolean);
  }
  function favoriteChannels(channels) { return resolveKeys(getFavorites(), channels); }
  function recentChannels(channels) { return resolveKeys(getRecents(), channels); }

  /* ---------- Numeração dos canais ---------- */
  function assignNumbers(raw, fixedNumbers) {
    fixedNumbers = fixedNumbers || {};
    var sorted = (raw || []).slice().sort(function (a, b) {
      return (a.category || 'Outros').localeCompare(b.category || 'Outros') ||
             (a.name || '').localeCompare(b.name || '');
    });
    var used = {};
    sorted.forEach(function (ch) {
      var apiNum = parseInt(ch.number != null ? ch.number : ch.channel_number, 10);
      var n = fixedNumbers[norm(ch.name)] != null ? fixedNumbers[norm(ch.name)]
            : (apiNum > 0 ? apiNum : null);
      if (n && !used[n]) { ch.num = n; used[n] = true; }
    });
    var next = 1;
    sorted.forEach(function (ch) {
      if (ch.num) return;
      while (used[next]) next++;
      ch.num = next; used[next] = true;
    });
    return sorted.sort(function (a, b) { return a.num - b.num; });
  }

  /* ---------- API: retry 1x + erro classificado ---------- */
  function apiError(kind, message) {
    var e = new Error(message); e.kind = kind; return e;
  }
  function classify(err) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return apiError('offline', 'Sem conexão com a internet.');
    }
    return apiError('api', 'A API de canais não respondeu.');
  }
  function fetchOnce(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw apiError('api', 'A API respondeu com erro ' + res.status + '.');
      return res.json();
    });
  }
  // Tenta, e em caso de falha tenta mais uma vez antes de desistir.
  function fetchJSON(url) {
    return fetchOnce(url).catch(function (firstErr) {
      return new Promise(function (r) { setTimeout(r, 800); }).then(function () {
        return fetchOnce(url);
      }).catch(function (secondErr) {
        // Erro HTTP explícito mantém a mensagem; falha de rede é classificada.
        if (secondErr && secondErr.kind === 'api' && /erro \d/.test(secondErr.message)) throw secondErr;
        throw classify(secondErr || firstErr);
      });
    });
  }

  /* ---------- Canais com cache (mostra já, atualiza em segundo plano) ----------
     callbacks: onData(canais, {fromCache, savedAt}), onStale(erro, savedAt)
     Sem cache e com falha na API, a promessa rejeita (a página mostra o erro). */
  function loadChannels(callbacks, fixedNumbers) {
    callbacks = callbacks || {};
    var cache = store.getJSON(CACHE_KEY, null);
    var hasCache = !!(cache && Array.isArray(cache.data) && cache.data.length);
    if (hasCache && callbacks.onData) {
      callbacks.onData(assignNumbers(cache.data, fixedNumbers),
        { fromCache: true, savedAt: cache.savedAt });
    }
    return fetchJSON(API + '/channels').then(function (json) {
      var data = json.data || [];
      store.setJSON(CACHE_KEY, { savedAt: new Date().toISOString(), data: data });
      var channels = assignNumbers(data, fixedNumbers);
      if (callbacks.onData) callbacks.onData(channels, { fromCache: false });
      return channels;
    }).catch(function (err) {
      if (hasCache) {
        if (callbacks.onStale) callbacks.onStale(err, cache.savedAt);
        return assignNumbers(cache.data, fixedNumbers);
      }
      throw err;
    });
  }

  /* ---------- Esportes ao vivo (sem cache: sempre fresco) ---------- */
  function loadSports() {
    return fetchJSON(API + '/sports?status=live').then(function (json) { return json.data || []; });
  }

  /* ---------- Busca: local imediata (sem acento) + API, sem duplicar ---------- */
  function searchAll(term, channels, sports) {
    var localCh = (channels || []).filter(function (ch) {
      return matches(ch.name, term) || matches(ch.category, term) ||
             (ch.epg && ch.epg.current && matches(ch.epg.current.title, term));
    });
    var localEv = (sports || []).filter(function (ev) {
      return matches(ev.title, term) || matches(ev.competition, term);
    });
    return fetchJSON(API + '/search?q=' + encodeURIComponent(normSearch(term)))
      .then(function (json) {
        var data = json.data || {};
        var seenCh = {}, seenEv = {};
        localCh.forEach(function (c) { seenCh[channelKey(c)] = true; });
        localEv.forEach(function (e) { seenEv[norm(e.title)] = true; });
        (data.channels || []).forEach(function (c) {
          // Prefere o canal completo já carregado (com número e embeds).
          var full = (channels || []).filter(function (x) {
            return channelKey(x) === channelKey(c) || norm(x.name) === norm(c.name);
          })[0] || c;
          if (!seenCh[channelKey(full)] && matches(full.name, term)) {
            seenCh[channelKey(full)] = true; localCh.push(full);
          }
        });
        (data.events || []).forEach(function (e) {
          if (!seenEv[norm(e.title)] && (matches(e.title, term) || matches(e.competition, term))) {
            seenEv[norm(e.title)] = true; localEv.push(e);
          }
        });
        return { channels: localCh, events: localEv };
      })
      .catch(function () {
        // API de busca fora do ar: entrega o resultado local mesmo assim.
        return { channels: localCh, events: localEv };
      });
  }

  /* ---------- Player com troca automática de servidor ----------
     Se o iframe não carregar em ~8s (ou der erro), tenta o próximo servidor.
     opts: { container, embeds, startIdx, onServerChange(idx), onNotice(msg),
             onAllFail(retryFn) }
     Retorna { play(idx), stop(), getIdx() }. Botões manuais chamam play(idx). */
  function createPlayer(opts) {
    var embeds = opts.embeds || [];
    var idx = opts.startIdx || 0;
    var tried = {};
    var timer = null;
    var stopped = false;

    function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
    function label(i) {
      var e = embeds[i] || {};
      return (e.provider || 'Servidor ' + (i + 1)) + (e.quality ? ' (' + e.quality + ')' : '');
    }
    function failover() {
      clearTimer();
      if (stopped) return;
      tried[idx] = true;
      for (var step = 1; step <= embeds.length; step++) {
        var next = (idx + step) % embeds.length;
        if (!tried[next]) {
          if (opts.onNotice) {
            opts.onNotice(label(idx) + ' não respondeu, tentando ' + label(next) + '…');
          }
          play(next, true);
          return;
        }
      }
      if (opts.onAllFail) opts.onAllFail(function () { tried = {}; play(0); });
    }
    function play(i, keepTried) {
      stopped = false;
      idx = i;
      if (!keepTried) tried = {};
      clearTimer();
      if (opts.onServerChange) opts.onServerChange(idx);
      var e = embeds[idx];
      if (!e) { if (opts.onAllFail) opts.onAllFail(function () { play(0); }); return; }
      opts.container.innerHTML = '';
      var iframe = document.createElement('iframe');
      iframe.src = e.embed_url;
      iframe.setAttribute('allowfullscreen', '');
      iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
      iframe.addEventListener('load', clearTimer);
      iframe.addEventListener('error', failover);
      opts.container.appendChild(iframe);
      timer = setTimeout(failover, EMBED_TIMEOUT_MS);
    }
    return {
      play: function (i) { play(i, false); },
      stop: function () { stopped = true; clearTimer(); },
      getIdx: function () { return idx; },
      hasEmbeds: function () { return embeds.length > 0; }
    };
  }

  /* ---------- PWA ---------- */
  function registerPWA(base) {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register((base || '') + 'sw.js').catch(function () {});
    });
  }

  window.Rei = {
    API: API,
    norm: norm, normSearch: normSearch, matches: matches, esc: esc, store: store,
    channelKey: channelKey, isFavorite: isFavorite, toggleFavorite: toggleFavorite,
    addRecent: addRecent, favoriteChannels: favoriteChannels, recentChannels: recentChannels,
    assignNumbers: assignNumbers,
    fetchJSON: fetchJSON, loadChannels: loadChannels, loadSports: loadSports,
    searchAll: searchAll, createPlayer: createPlayer, registerPWA: registerPWA
  };
})();
