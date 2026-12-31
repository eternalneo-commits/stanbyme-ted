(function () {
  "use strict";

  var STORE_KEY = "stanbyme_ted_state_v1";

  var state = {
    catalog: [],
    updatedAt: "",
    activeView: "home",
    selectedTopic: "all",
    selectedLevel: "all",
    sortBy: "newest",
    search: "",
    currentTalk: null,
    currentDetail: null,
    activeSegIdx: -1,
    subMode: "both", // both | en | ko | off
    loopSegIdx: -1,
    abA: null,
    abB: null,
    shadowMode: false,
    shadowMult: 1.3,
    shadowPaused: false,
    shadowTimer: null,
    shadowCountdownTimer: null,
    syncTimer: null,
    lastShadowSegIdx: -1,
    studioTab: "script",
    libTab: "bookmarks",
    quizIndex: 0,
    quizQuestions: [],
    quizScore: 0,
    aiSummaryCache: {},
    user: loadUserState(),
  };

  function defaultUserState() {
    return {
      completed: {},   // { [slug]: timestamp }
      history: [],     // [{ slug, title, speaker, thumbnail, lastMs, at }]
      bookmarks: [],   // [{ id, slug, title, startMs, en, ko, at }]
      vocab: [],       // [{ word, en, ko, slug, title, mastered, at }]
      streakDays: 0,
      lastStudyDate: "",
      fontIdx: 1,      // 0=sm, 1=md, 2=lg, 3=xl
      syncOffsetMs: 0, // manual fine-tune offset for BT/TV audio delay
    };
  }

  function loadUserState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultUserState();
      var parsed = JSON.parse(raw);
      return Object.assign(defaultUserState(), parsed);
    } catch (e) {
      return defaultUserState();
    }
  }

  function saveUserState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.user));
    } catch (e) { /* ignore quota errors */ }
  }

  function touchStudyStreak() {
    var today = new Date().toISOString().slice(0, 10);
    if (state.user.lastStudyDate === today) return;
    var yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (state.user.lastStudyDate === yesterday) {
      state.user.streakDays = (state.user.streakDays || 0) + 1;
    } else {
      state.user.streakDays = 1;
    }
    state.user.lastStudyDate = today;
    saveUserState();
  }

  // ===== Helpers =====
  var FONT_CLASSES = ["font-sm", "font-md", "font-lg", "font-xl"];
  function applyFontScale() {
    document.body.classList.remove("font-sm", "font-md", "font-lg", "font-xl");
    var idx = Math.max(0, Math.min(FONT_CLASSES.length - 1, state.user.fontIdx || 1));
    document.body.classList.add(FONT_CLASSES[idx]);
  }

  function fmtDur(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function fmtMs(ms) {
    return fmtDur((ms || 0) / 1000);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  var toastTimer = null;
  function showToast(msg) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add("hidden");
    }, 2400);
  }

  function speakEnglish(text) {
    if (!("speechSynthesis" in window)) {
      showToast("이 기기에서 발음 읽기를 지원하지 않습니다.");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      u.rate = 0.92;
      window.speechSynthesis.speak(u);
    } catch (e) {
      showToast("발음 재생 중 오류가 발생했습니다.");
    }
  }

  function exitApp() {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "STANBYME_EXIT" }, "*");
      }
    } catch (e) {}
    if (window.webOSSystem && typeof window.webOSSystem.platformBack === "function") {
      window.webOSSystem.platformBack();
    } else if (window.PalmSystem && typeof window.PalmSystem.platformBack === "function") {
      window.PalmSystem.platformBack();
    } else {
      showToast("LG 스탠바이미 앱에서 종료됩니다.");
    }
  }

  // ===== Views Navigation =====
  function switchView(viewName) {
    clearShadowTimers();
    var video = document.getElementById("ted-video");
    if (viewName !== "study" && video) {
      video.pause();
    }
    state.activeView = viewName;
    var views = document.querySelectorAll(".view");
    for (var i = 0; i < views.length; i++) {
      views[i].classList.remove("active");
    }
    var target = document.getElementById("view-" + viewName);
    if (target) target.classList.add("active");

    var navBtns = document.querySelectorAll(".nav-btn");
    for (var j = 0; j < navBtns.length; j++) {
      var active = navBtns[j].getAttribute("data-view") === viewName;
      navBtns[j].classList.toggle("active", active);
    }

    if (viewName === "home") renderHome();
    if (viewName === "catalog") renderCatalog();
    if (viewName === "library") renderLibrary();
    var main = document.querySelector(".main-content");
    if (main) main.scrollTop = 0;
  }

  // ===== Data Loading =====
  function loadCatalog() {
    return fetch("data/catalog.json?t=" + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (data) {
        state.catalog = Array.isArray(data.talks) ? data.talks : [];
        state.updatedAt = data.updatedAt || "";
        var badge = document.getElementById("sync-badge");
        if (badge) {
          var d = state.updatedAt ? state.updatedAt.slice(0, 10) : "오늘";
          badge.textContent = "한·영 검증 " + state.catalog.length + "편 · " + d;
        }
        renderHome();
      })
      .catch(function () {
        showToast("강연 목록을 불러오지 못했습니다.");
      });
  }

  // ===== Card Rendering =====
  function renderTalkCard(talk) {
    var isDone = Boolean(state.user.completed[talk.slug]);
    var badgeHtml = isDone
      ? '<span class="card-badge-tl done">✓ 학습 완료</span>'
      : '<span class="card-badge-tl">EN + KO</span>';
    var topicsHtml = (talk.topicsKo || []).slice(0, 2).map(function (t) {
      return '<span class="tag-chip">' + escapeHtml(t) + "</span>";
    }).join("");
    return (
      '<article class="talk-card" data-slug="' + escapeHtml(talk.slug) + '">' +
        '<div class="card-thumb">' +
          '<img src="' + escapeHtml(talk.thumbnail) + '" alt="' + escapeHtml(talk.title) + '" loading="lazy" />' +
          badgeHtml +
          '<span class="card-badge-br">' + fmtDur(talk.duration) + "</span>" +
        "</div>" +
        '<div class="card-body">' +
          '<h3 class="card-title">' + escapeHtml(talk.title) + "</h3>" +
          '<div class="card-speaker">' + escapeHtml(talk.speaker) + "</div>" +
          '<div class="card-tags">' +
            '<span class="tag-chip level">' + escapeHtml(talk.level || "중급") + "</span>" +
            topicsHtml +
          "</div>" +
        "</div>" +
      "</article>"
    );
  }

  function bindCardClicks(container) {
    var cards = container.querySelectorAll(".talk-card");
    for (var i = 0; i < cards.length; i++) {
      cards[i].addEventListener("click", function () {
        openTalk(this.getAttribute("data-slug"));
      });
    }
  }

  // ===== Home View =====
  function renderHome() {
    var hero = document.getElementById("hero-card");
    var stats = document.getElementById("stats-row");
    var latestGrid = document.getElementById("home-latest-grid");
    var shortGrid = document.getElementById("home-short-grid");
    if (!state.catalog.length) return;

    // Pick daily featured talk deterministically by today's date
    var dayIdx = Math.floor(Date.now() / 86400000) % state.catalog.length;
    var featured = state.catalog[dayIdx];

    hero.innerHTML =
      '<div>' +
        '<div class="hero-tag">● 오늘의 한/영 추천 강연</div>' +
        '<h1 class="hero-title">' + escapeHtml(featured.title) + "</h1>" +
        '<div class="hero-speaker">' + escapeHtml(featured.speaker) + " · " + fmtDur(featured.duration) + " · " + (featured.segmentCount || 0) + "문장</div>" +
        '<p class="hero-desc">' + escapeHtml(featured.description || "") + "</p>" +
        '<div class="hero-actions">' +
          '<button class="primary-btn" id="hero-start-btn">▶ 학습 스튜디오 시작</button>' +
          '<button class="ghost-btn" id="hero-summary-btn">✨ AI 요약 먼저 보기</button>' +
        "</div>" +
      "</div>" +
      '<div class="hero-thumb-wrap" id="hero-thumb-click">' +
        '<img src="' + escapeHtml(featured.thumbnail) + '" alt="' + escapeHtml(featured.title) + '" />' +
        '<div class="hero-play-overlay"><div class="hero-play-circle">▶</div></div>' +
      "</div>";

    document.getElementById("hero-start-btn").onclick = function () {
      openTalk(featured.slug, 0, "script");
    };
    document.getElementById("hero-thumb-click").onclick = function () {
      openTalk(featured.slug, 0, "script");
    };
    document.getElementById("hero-summary-btn").onclick = function () {
      openTalk(featured.slug, 0, "summary");
    };

    var completedCount = Object.keys(state.user.completed).length;
    stats.innerHTML =
      '<div class="stat-card"><div class="stat-label">연속 학습</div><div class="stat-value">' + (state.user.streakDays || 0) + '<span>일</span></div></div>' +
      '<div class="stat-card"><div class="stat-label">완료 강연</div><div class="stat-value">' + completedCount + "<span>편</span></div></div>" +
      '<div class="stat-card"><div class="stat-label">나의 단어장</div><div class="stat-value">' + state.user.vocab.length + "<span>단어</span></div></div>" +
      '<div class="stat-card"><div class="stat-label">한/영 검증 DB</div><div class="stat-value">' + state.catalog.length + "<span>강연</span></div></div>";

    var latest = state.catalog.slice(0, 6);
    latestGrid.innerHTML = latest.map(renderTalkCard).join("");
    bindCardClicks(latestGrid);

    var shortTalks = state.catalog.filter(function (t) {
      return (t.duration || 0) <= 600;
    }).sort(function (a, b) {
      return (a.duration || 0) - (b.duration || 0);
    }).slice(0, 6);
    shortGrid.innerHTML = shortTalks.map(renderTalkCard).join("");
    bindCardClicks(shortGrid);
  }

  // ===== Catalog View =====
  function renderCatalog() {
    var topicCounts = {};
    state.catalog.forEach(function (t) {
      (t.topicsKo || []).forEach(function (tk) {
        topicCounts[tk] = (topicCounts[tk] || 0) + 1;
      });
    });
    var topics = Object.keys(topicCounts).sort(function (a, b) {
      return topicCounts[b] - topicCounts[a];
    }).slice(0, 12);

    var pillsEl = document.getElementById("topic-pills");
    pillsEl.innerHTML = ['<button class="topic-pill ' + (state.selectedTopic === "all" ? "active" : "") + '" data-topic="all">전체</button>']
      .concat(topics.map(function (tp) {
        var cls = state.selectedTopic === tp ? "topic-pill active" : "topic-pill";
        return '<button class="' + cls + '" data-topic="' + escapeHtml(tp) + '">' + escapeHtml(tp) + "</button>";
      })).join("");

    var pBtns = pillsEl.querySelectorAll(".topic-pill");
    for (var i = 0; i < pBtns.length; i++) {
      pBtns[i].addEventListener("click", function () {
        state.selectedTopic = this.getAttribute("data-topic");
        renderCatalog();
      });
    }

    var q = state.search.trim().toLowerCase();
    var filtered = state.catalog.filter(function (t) {
      if (state.selectedTopic !== "all" && (t.topicsKo || []).indexOf(state.selectedTopic) === -1) return false;
      if (state.selectedLevel !== "all" && t.level !== state.selectedLevel) return false;
      if (q) {
        var hay = (t.title + " " + t.speaker + " " + (t.description || "") + " " + (t.topicsKo || []).join(" ")).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    filtered.sort(function (a, b) {
      if (state.sortBy === "popular") return (b.viewedCount || 0) - (a.viewedCount || 0);
      if (state.sortBy === "shortest") return (a.duration || 0) - (b.duration || 0);
      return String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""));
    });

    document.getElementById("catalog-meta").textContent =
      "한글/영어 자막이 모두 확인된 강연 " + filtered.length + "편 표시 중";

    var grid = document.getElementById("catalog-grid");
    if (!filtered.length) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">조건에 맞는 강연이 없습니다. 검색어나 필터를 변경해 보세요.</div>';
      return;
    }
    grid.innerHTML = filtered.map(renderTalkCard).join("");
    bindCardClicks(grid);
  }

  // ===== Open Talk & Study Player =====
  function openTalk(slug, startMs, initialStudioTab) {
    var meta = state.catalog.find(function (t) { return t.slug === slug; });
    if (!meta) return;

    state.currentTalk = meta;
    state.currentDetail = null;
    state.activeSegIdx = -1;
    state.loopSegIdx = -1;
    state.abA = null;
    state.abB = null;
    state.shadowPaused = false;
    state.lastShadowSegIdx = -1;
    clearShadowTimers();
    updateControlStates();

    document.getElementById("study-title").textContent = meta.title;
    document.getElementById("study-speaker").textContent = meta.speaker;
    document.getElementById("study-duration").textContent = fmtDur(meta.duration);
    document.getElementById("link-ted-origin").href = meta.tedUrl;
    document.getElementById("fallback-embed-link").href = meta.tedUrl;
    updateCompleteBtn();

    switchView("study");
    switchStudioTab(initialStudioTab || "script");

    var video = document.getElementById("ted-video");
    var loading = document.getElementById("video-loading");
    var fallback = document.getElementById("video-fallback");
    fallback.classList.add("hidden");
    loading.classList.remove("hidden");

    if (meta.mp4Url) {
      video.src = meta.mp4Url;
      video.playbackRate = Number(document.getElementById("speed-select").value) || 1;
      video.load();
    } else {
      loading.classList.add("hidden");
      fallback.classList.remove("hidden");
    }

    // Record history & streak
    touchStudyStreak();
    recordHistory(meta, startMs || 0);

    fetch("data/transcripts/" + encodeURIComponent(slug) + ".json?t=" + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (detail) {
        if (!state.currentTalk || state.currentTalk.slug !== slug) return;
        state.currentDetail = detail;
        renderScriptList();
        renderSummaryPanel();
        renderVocabPanel();
        prepareQuiz();
        if (startMs && startMs > 0) {
          seekToMs(startMs, false);
        } else if (detail.segments && detail.segments.length) {
          updateCaptionDisplay(-1);
        }
      })
      .catch(function () {
        showToast("스크립트 데이터를 불러오지 못했습니다.");
      });
  }

  function recordHistory(meta, lastMs) {
    state.user.history = state.user.history.filter(function (h) { return h.slug !== meta.slug; });
    state.user.history.unshift({
      slug: meta.slug,
      title: meta.title,
      speaker: meta.speaker,
      thumbnail: meta.thumbnail,
      lastMs: lastMs || 0,
      at: new Date().toISOString(),
    });
    if (state.user.history.length > 30) state.user.history.length = 30;
    saveUserState();
  }

  function updateCompleteBtn() {
    var btn = document.getElementById("btn-complete-talk");
    if (!state.currentTalk) return;
    var done = Boolean(state.user.completed[state.currentTalk.slug]);
    btn.classList.toggle("done", done);
    btn.textContent = done ? "✓ 학습 완료됨" : "✓ 완료 표시";
  }

  function seekToMs(ms, autoPlay) {
    var video = document.getElementById("ted-video");
    clearShadowTimers();
    state.shadowPaused = false;
    video.currentTime = Math.max(0, ms / 1000);
    if (autoPlay !== false) {
      video.play().catch(function () {});
    }
  }

  function findSegmentIndexByMs(ms) {
    var segs = (state.currentDetail && state.currentDetail.segments) || [];
    for (var i = 0; i < segs.length; i++) {
      if (ms >= segs[i].startMs && ms < segs[i].endMs) return i;
    }
    if (segs.length && ms >= segs[segs.length - 1].startMs) return segs.length - 1;
    return -1;
  }

  function updateCaptionDisplay(idx) {
    var segs = (state.currentDetail && state.currentDetail.segments) || [];
    if (idx < 0) {
      document.getElementById("caption-en").textContent = "TED Intro…";
      document.getElementById("caption-ko").textContent = "인트로 재생 후 강연 자막이 자동으로 맞춰집니다.";
      return;
    }
    var seg = segs[idx];
    if (!seg) return;
    document.getElementById("caption-en").textContent = seg.en || "";
    document.getElementById("caption-ko").textContent = seg.ko || "";
  }

  function updateSyncReadout() {
    var el = document.getElementById("sync-offset-val");
    if (!el) return;
    var sec = (state.user.syncOffsetMs || 0) / 1000;
    el.textContent = (sec > 0 ? "+" : "") + sec.toFixed(1) + "s";
  }

  function highlightActiveSegment(idx) {
    if (idx === state.activeSegIdx) return;
    state.activeSegIdx = idx;
    updateCaptionDisplay(idx);

    var prev = document.querySelector(".seg-item.active");
    if (prev) prev.classList.remove("active");

    var cur = document.querySelector('.seg-item[data-idx="' + idx + '"]');
    if (cur) {
      cur.classList.add("active");
      if (state.studioTab === "script") {
        cur.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
  }

  // ===== Shadowing Mode =====
  function clearShadowTimers() {
    clearTimeout(state.shadowTimer);
    clearInterval(state.shadowCountdownTimer);
    state.shadowTimer = null;
    state.shadowCountdownTimer = null;
    var banner = document.getElementById("shadow-banner");
    if (banner) banner.classList.add("hidden");
  }

  function triggerShadowPause(seg, nextIdx) {
    var video = document.getElementById("ted-video");
    video.pause();
    state.shadowPaused = true;
    state.lastShadowSegIdx = state.activeSegIdx;

    var segDurSec = Math.max(1.5, Math.min(8, (seg.endMs - seg.startMs) / 1000));
    var waitMs = Math.round(segDurSec * state.shadowMult * 1000);
    var startTime = Date.now();

    var banner = document.getElementById("shadow-banner");
    var timerText = document.getElementById("shadow-timer-text");
    var fill = document.getElementById("shadow-progress-fill");
    banner.classList.remove("hidden");
    fill.style.width = "0%";

    state.shadowCountdownTimer = setInterval(function () {
      var elapsed = Date.now() - startTime;
      var remain = Math.max(0, (waitMs - elapsed) / 1000);
      timerText.textContent = remain.toFixed(1) + "초";
      fill.style.width = Math.min(100, (elapsed / waitMs) * 100) + "%";
    }, 80);

    state.shadowTimer = setTimeout(function () {
      advanceShadowTo(nextIdx);
    }, waitMs);
  }

  function advanceShadowTo(nextIdx) {
    clearShadowTimers();
    state.shadowPaused = false;
    var segs = (state.currentDetail && state.currentDetail.segments) || [];
    if (nextIdx >= 0 && nextIdx < segs.length) {
      seekToMs(segs[nextIdx].startMs, true);
    } else {
      showToast("섀도잉이 강연 끝까지 완료되었습니다!");
    }
  }

  function updateControlStates() {
    var loopBtn = document.getElementById("btn-loop-seg");
    var abBtn = document.getElementById("btn-ab-loop");
    var shBtn = document.getElementById("btn-shadow-mode");
    var shSet = document.getElementById("shadow-settings");

    loopBtn.classList.toggle("active", state.loopSegIdx >= 0);
    loopBtn.textContent = state.loopSegIdx >= 0 ? "🔁 반복 중" : "🔁 문장 반복";

    if (state.abA !== null && state.abB === null) {
      abBtn.classList.add("active");
      abBtn.textContent = "A=" + fmtMs(state.abA) + " · B설정";
    } else if (state.abA !== null && state.abB !== null) {
      abBtn.classList.add("active");
      abBtn.textContent = "A-B 해제";
    } else {
      abBtn.classList.remove("active");
      abBtn.textContent = "A-B 반복";
    }

    shBtn.classList.toggle("active", state.shadowMode);
    shBtn.textContent = state.shadowMode ? "🎙 섀도잉 ON" : "🎙 섀도잉";
    shSet.classList.toggle("hidden", !state.shadowMode);
  }

  // ===== Studio Tabs =====
  function switchStudioTab(tab) {
    state.studioTab = tab;
    var tabs = document.querySelectorAll(".studio-tab");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle("active", tabs[i].getAttribute("data-studio") === tab);
    }
    var panels = document.querySelectorAll(".studio-panel");
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.remove("active");
    }
    var target = document.getElementById("studio-" + tab);
    if (target) target.classList.add("active");
  }

  function makeTappableWords(text) {
    return escapeHtml(text).replace(/\b([A-Za-z][A-Za-z'-]{2,})\b/g, function (m) {
      return '<span class="word-tap" data-word="' + m.toLowerCase() + '">' + m + "</span>";
    });
  }

  function isBookmarked(slug, startMs) {
    return state.user.bookmarks.some(function (b) {
      return b.slug === slug && b.startMs === startMs;
    });
  }

  function renderScriptList() {
    var list = document.getElementById("script-list");
    var segs = (state.currentDetail && state.currentDetail.segments) || [];
    var slug = state.currentTalk.slug;

    list.innerHTML = segs.map(function (seg, idx) {
      var saved = isBookmarked(slug, seg.startMs);
      return (
        '<div class="seg-item' + (idx === state.activeSegIdx ? " active" : "") + '" data-idx="' + idx + '">' +
          '<div class="seg-head">' +
            '<span class="seg-time">' + fmtMs(seg.startMs) + "</span>" +
            '<div class="seg-actions">' +
              '<button class="seg-act-btn btn-seg-loop" data-idx="' + idx + '" title="이 문장 반복">🔁</button>' +
              '<button class="seg-act-btn btn-seg-star' + (saved ? " saved" : "") + '" data-idx="' + idx + '" title="문장 북마크">★</button>' +
            "</div>" +
          "</div>" +
          '<div class="seg-en">' + makeTappableWords(seg.en) + "</div>" +
          '<div class="seg-ko">' + escapeHtml(seg.ko) + "</div>" +
        "</div>"
      );
    }).join("");

    list.onclick = function (e) {
      var starBtn = e.target.closest(".btn-seg-star");
      if (starBtn) {
        e.stopPropagation();
        toggleBookmark(Number(starBtn.getAttribute("data-idx")), starBtn);
        return;
      }
      var loopBtn = e.target.closest(".btn-seg-loop");
      if (loopBtn) {
        e.stopPropagation();
        var li = Number(loopBtn.getAttribute("data-idx"));
        state.loopSegIdx = state.loopSegIdx === li ? -1 : li;
        updateControlStates();
        if (state.loopSegIdx >= 0) {
          seekToMs(segs[li].startMs, true);
          showToast("선택 문장을 반복 재생합니다.");
        }
        return;
      }
      var wordSpan = e.target.closest(".word-tap");
      if (wordSpan) {
        e.stopPropagation();
        var segEl = wordSpan.closest(".seg-item");
        var si = Number(segEl.getAttribute("data-idx"));
        saveVocabWord(wordSpan.getAttribute("data-word"), segs[si].en, segs[si].ko);
        return;
      }
      var item = e.target.closest(".seg-item");
      if (item) {
        var idx = Number(item.getAttribute("data-idx"));
        seekToMs(segs[idx].startMs, true);
      }
    };
  }

  function toggleBookmark(idx, btnEl) {
    var seg = state.currentDetail.segments[idx];
    var slug = state.currentTalk.slug;
    var existing = state.user.bookmarks.findIndex(function (b) {
      return b.slug === slug && b.startMs === seg.startMs;
    });
    if (existing >= 0) {
      state.user.bookmarks.splice(existing, 1);
      btnEl.classList.remove("saved");
      showToast("저장한 문장에서 제거했습니다.");
    } else {
      state.user.bookmarks.unshift({
        id: slug + "_" + seg.startMs,
        slug: slug,
        title: state.currentTalk.title,
        startMs: seg.startMs,
        en: seg.en,
        ko: seg.ko,
        at: new Date().toISOString(),
      });
      btnEl.classList.add("saved");
      showToast("문장을 내 학습함에 저장했습니다!");
    }
    saveUserState();
  }

  function saveVocabWord(word, en, ko) {
    var w = String(word || "").toLowerCase().trim();
    if (!w) return;
    var exists = state.user.vocab.some(function (v) { return v.word === w; });
    if (exists) {
      speakEnglish(w);
      showToast("'" + w + "' — 이미 단어장에 저장되어 있습니다.");
      return;
    }
    state.user.vocab.unshift({
      word: w,
      en: en || "",
      ko: ko || "",
      slug: state.currentTalk ? state.currentTalk.slug : "",
      title: state.currentTalk ? state.currentTalk.title : "",
      mastered: false,
      at: new Date().toISOString(),
    });
    saveUserState();
    speakEnglish(w);
    showToast("'" + w + "' 단어장에 저장되었습니다!");
  }

  // ===== AI Summary Panel =====
  function renderSummaryPanel() {
    var box = document.getElementById("summary-container");
    var d = state.currentDetail;
    if (!d) return;
    var sum = d.summary || {};
    var ai = state.aiSummaryCache[d.slug];

    var points = (ai && ai.keyPoints && ai.keyPoints.length ? ai.keyPoints : sum.keyPoints) || [];
    var pointsHtml = points.length
      ? '<ul class="summary-list">' + points.map(function (p) { return "<li>" + escapeHtml(p) + "</li>"; }).join("") + "</ul>"
      : '<p style="color:var(--text-muted)">핵심 문장 3선과 아래 요약을 참고해 학습해 보세요.</p>';

    var hlHtml = (sum.highlights || []).map(function (hl) {
      return (
        '<div class="highlight-card" data-jump="' + hl.startMs + '">' +
          '<div class="hl-label">' + escapeHtml(hl.label) + " · " + fmtMs(hl.startMs) + "</div>" +
          '<div style="font-size:14px;color:#fff;margin-bottom:3px;">' + escapeHtml(hl.en) + "</div>" +
          '<div style="font-size:13px;color:var(--text-sub);">' + escapeHtml(hl.ko) + "</div>" +
        "</div>"
      );
    }).join("");

    var kwHtml = (sum.keywords || []).map(function (k) {
      return '<span class="tag-chip">' + escapeHtml(k) + "</span>";
    }).join("");

    box.innerHTML =
      '<div class="summary-box">' +
        '<h3><span>✨ AI 강연 요약</span><button id="btn-gen-ai" class="ghost-mini">' + (ai ? "다시 생성" : "AI 심층 요약") + "</button></h3>" +
        "<p>" + escapeHtml((ai && ai.oneLine) || sum.overviewKo || "") + "</p>" +
        (sum.overviewEn ? '<p style="margin-top:8px;color:var(--text-muted);font-size:13px;">' + escapeHtml(sum.overviewEn) + "</p>" : "") +
        (ai && ai.studyTip ? '<p style="margin-top:10px;color:#86efac;font-size:13px;">💡 ' + escapeHtml(ai.studyTip) + "</p>" : "") +
      "</div>" +
      '<div class="summary-box"><h3>핵심 포인트</h3>' + pointsHtml + "</div>" +
      '<div class="summary-box"><h3>핵심 명문장 (누르면 이동)</h3>' + hlHtml + "</div>" +
      '<div class="summary-box"><h3>핵심 키워드</h3><div class="card-tags">' + kwHtml + "</div></div>";

    var jumps = box.querySelectorAll(".highlight-card");
    for (var i = 0; i < jumps.length; i++) {
      jumps[i].addEventListener("click", function () {
        seekToMs(Number(this.getAttribute("data-jump")), true);
      });
    }

    document.getElementById("btn-gen-ai").onclick = function () {
      requestAiSummary(this);
    };
  }

  function requestAiSummary(btn) {
    var d = state.currentDetail;
    if (!d) return;
    btn.disabled = true;
    btn.textContent = "분석 중…";

    var sample = (d.segments || []).slice(0, 35).map(function (s) {
      return s.en + " / " + s.ko;
    }).join("\n");

    fetch("/api/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: d.title,
        speaker: d.speaker,
        transcriptSample: sample,
        fallbackSummary: d.summary,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        state.aiSummaryCache[d.slug] = res;
        renderSummaryPanel();
        showToast(res.mode === "gemini" ? "Gemini AI 요약이 생성되었습니다!" : "핵심 학습 요약을 정리했습니다!");
      })
      .catch(function () {
        btn.disabled = false;
        btn.textContent = "AI 심층 요약";
        showToast("요약 생성 중 오류가 발생했습니다.");
      });
  }

  // ===== Vocab Panel =====
  function renderVocabPanel() {
    var el = document.getElementById("vocab-list");
    var vocab = (state.currentDetail && state.currentDetail.vocab) || [];
    if (!vocab.length) {
      el.innerHTML = '<div class="empty-state">추출된 핵심 단어가 없습니다.</div>';
      return;
    }
    el.innerHTML = vocab.map(function (v, idx) {
      var saved = state.user.vocab.some(function (uv) { return uv.word === v.word; });
      return (
        '<div class="vocab-card">' +
          '<div class="vocab-top">' +
            '<span class="vocab-word">' + escapeHtml(v.word) + "</span>" +
            '<div class="vocab-btns">' +
              '<button class="seg-act-btn btn-tts" data-word="' + escapeHtml(v.word) + '" title="발음 듣기">🔊</button>' +
              '<button class="ghost-mini btn-save-v" data-idx="' + idx + '">' + (saved ? "저장됨" : "+ 저장") + "</button>" +
            "</div>" +
          "</div>" +
          '<div class="vocab-ex-en">' + escapeHtml(v.en) + "</div>" +
          '<div class="vocab-ex-ko">' + escapeHtml(v.ko) + "</div>" +
        "</div>"
      );
    }).join("");

    el.onclick = function (e) {
      var tts = e.target.closest(".btn-tts");
      if (tts) {
        speakEnglish(tts.getAttribute("data-word"));
        return;
      }
      var sv = e.target.closest(".btn-save-v");
      if (sv) {
        var item = vocab[Number(sv.getAttribute("data-idx"))];
        saveVocabWord(item.word, item.en, item.ko);
        sv.textContent = "저장됨";
      }
    };
  }

  // ===== Quiz Panel =====
  function prepareQuiz() {
    var d = state.currentDetail;
    state.quizQuestions = [];
    state.quizIndex = 0;
    state.quizScore = 0;
    if (!d || !d.vocab || d.vocab.length < 4) {
      renderQuizPanel();
      return;
    }
    var pool = d.vocab.map(function (v) { return v.word; });
    state.quizQuestions = d.vocab.slice(0, 6).map(function (v) {
      var rx = new RegExp("\\b" + v.word + "\\b", "i");
      if (!rx.test(v.en)) return null;
      var distractors = pool.filter(function (w) { return w !== v.word; })
        .sort(function () { return Math.random() - 0.5; }).slice(0, 3);
      var opts = distractors.concat([v.word]).sort(function () { return Math.random() - 0.5; });
      return {
        answer: v.word,
        promptEn: v.en.replace(rx, "______"),
        ko: v.ko,
        options: opts,
        startMs: v.startMs,
      };
    }).filter(Boolean);
    renderQuizPanel();
  }

  function renderQuizPanel() {
    var box = document.getElementById("quiz-container");
    var qs = state.quizQuestions;
    if (!qs.length) {
      box.innerHTML = '<div class="empty-state">퀴즈를 생성할 문장이 부족합니다.</div>';
      return;
    }
    if (state.quizIndex >= qs.length) {
      box.innerHTML =
        '<div class="quiz-card" style="text-align:center;">' +
          "<h3>🎉 복습 퀴즈 완료!</h3>" +
          '<p style="font-size:28px;font-weight:800;margin:14px 0;">' + state.quizScore + " / " + qs.length + "</p>" +
          '<button class="primary-btn" id="btn-retry-quiz">다시 풀기</button>' +
        "</div>";
      document.getElementById("btn-retry-quiz").onclick = function () { prepareQuiz(); };
      return;
    }
    var q = qs[state.quizIndex];
    box.innerHTML =
      '<div class="quiz-card">' +
        '<div style="font-size:13px;color:var(--text-muted);">문제 ' + (state.quizIndex + 1) + " / " + qs.length + "</div>" +
        '<div class="quiz-sentence">' + escapeHtml(q.promptEn).replace("______", '<span class="quiz-blank">?</span>') + "</div>" +
        '<div style="font-size:13px;color:var(--text-sub);margin-bottom:8px;">' + escapeHtml(q.ko) + "</div>" +
        '<div class="quiz-options">' +
          q.options.map(function (opt) {
            return '<button class="quiz-opt-btn" data-opt="' + escapeHtml(opt) + '">' + escapeHtml(opt) + "</button>";
          }).join("") +
        "</div>" +
      "</div>";

    var btns = box.querySelectorAll(".quiz-opt-btn");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function () {
        var picked = this.getAttribute("data-opt");
        var correct = picked === q.answer;
        if (correct) {
          state.quizScore++;
          this.classList.add("correct");
          speakEnglish(q.answer);
        } else {
          this.classList.add("wrong");
          for (var j = 0; j < btns.length; j++) {
            if (btns[j].getAttribute("data-opt") === q.answer) btns[j].classList.add("correct");
          }
        }
        setTimeout(function () {
          state.quizIndex++;
          renderQuizPanel();
        }, 900);
      });
    }
  }

  // ===== My Library =====
  function renderLibrary() {
    var body = document.getElementById("library-body");
    if (state.libTab === "bookmarks") {
      if (!state.user.bookmarks.length) {
        body.innerHTML = '<div class="empty-state">아직 저장한 문장이 없습니다. 스크립트에서 ★를 눌러 저장해 보세요.</div>';
        return;
      }
      body.innerHTML = '<div class="library-list">' + state.user.bookmarks.map(function (b, idx) {
        return (
          '<div class="vocab-card">' +
            '<div class="vocab-top"><span class="seg-time">' + escapeHtml(b.title) + " · " + fmtMs(b.startMs) + "</span>" +
              '<div class="vocab-btns">' +
                '<button class="ghost-mini btn-bm-go" data-idx="' + idx + '">이동</button>' +
                '<button class="ghost-mini btn-bm-del" data-idx="' + idx + '">삭제</button>' +
              "</div>" +
            "</div>" +
            '<div class="seg-en">' + escapeHtml(b.en) + "</div>" +
            '<div class="seg-ko">' + escapeHtml(b.ko) + "</div>" +
          "</div>"
        );
      }).join("") + "</div>";
      body.onclick = function (e) {
        var go = e.target.closest(".btn-bm-go");
        if (go) {
          var bm = state.user.bookmarks[Number(go.getAttribute("data-idx"))];
          openTalk(bm.slug, bm.startMs, "script");
          return;
        }
        var del = e.target.closest(".btn-bm-del");
        if (del) {
          state.user.bookmarks.splice(Number(del.getAttribute("data-idx")), 1);
          saveUserState();
          renderLibrary();
        }
      };
    } else if (state.libTab === "vocab") {
      if (!state.user.vocab.length) {
        body.innerHTML = '<div class="empty-state">저장한 단어가 없습니다. 스크립트의 영단어를 누르면 자동으로 저장됩니다.</div>';
        return;
      }
      body.innerHTML = '<div class="library-list">' + state.user.vocab.map(function (v, idx) {
        return (
          '<div class="vocab-card">' +
            '<div class="vocab-top"><span class="vocab-word">' + escapeHtml(v.word) + "</span>" +
              '<div class="vocab-btns">' +
                '<button class="seg-act-btn btn-v-tts" data-word="' + escapeHtml(v.word) + '">🔊</button>' +
                '<button class="ghost-mini btn-v-del" data-idx="' + idx + '">삭제</button>' +
              "</div>" +
            "</div>" +
            '<div class="vocab-ex-en">' + escapeHtml(v.en) + "</div>" +
            '<div class="vocab-ex-ko">' + escapeHtml(v.ko) + "</div>" +
          "</div>"
        );
      }).join("") + "</div>";
      body.onclick = function (e) {
        var tts = e.target.closest(".btn-v-tts");
        if (tts) { speakEnglish(tts.getAttribute("data-word")); return; }
        var del = e.target.closest(".btn-v-del");
        if (del) {
          state.user.vocab.splice(Number(del.getAttribute("data-idx")), 1);
          saveUserState();
          renderLibrary();
        }
      };
    } else {
      if (!state.user.history.length) {
        body.innerHTML = '<div class="empty-state">시청 기록이 없습니다. 오늘의 추천 강연부터 시작해 보세요!</div>';
        return;
      }
      body.innerHTML = '<div class="talk-grid">' + state.user.history.map(function (h) {
        var talk = state.catalog.find(function (t) { return t.slug === h.slug; }) || h;
        return renderTalkCard(talk);
      }).join("") + "</div>";
      bindCardClicks(body);
    }
  }

  // ===== Wire Up Events =====
  function initEvents() {
    applyFontScale();

    // Header navigation
    document.getElementById("brand-home").onclick = function () { switchView("home"); };
    var navBtns = document.querySelectorAll(".nav-btn");
    for (var i = 0; i < navBtns.length; i++) {
      navBtns[i].addEventListener("click", function () {
        switchView(this.getAttribute("data-view"));
      });
    }

    var linkBtns = document.querySelectorAll("[data-goto]");
    for (var g = 0; g < linkBtns.length; g++) {
      linkBtns[g].addEventListener("click", function () {
        var lv = this.getAttribute("data-filter-level");
        if (lv) {
          state.selectedLevel = lv;
          document.getElementById("level-filter").value = lv;
        }
        switchView(this.getAttribute("data-goto"));
      });
    }

    document.getElementById("font-dec").onclick = function () {
      state.user.fontIdx = Math.max(0, (state.user.fontIdx || 1) - 1);
      saveUserState();
      applyFontScale();
    };
    document.getElementById("font-inc").onclick = function () {
      state.user.fontIdx = Math.min(FONT_CLASSES.length - 1, (state.user.fontIdx || 1) + 1);
      saveUserState();
      applyFontScale();
    };
    document.getElementById("btn-exit").onclick = exitApp;

    // Catalog controls
    var searchInput = document.getElementById("search-input");
    var searchClear = document.getElementById("search-clear");
    searchInput.addEventListener("input", function () {
      state.search = this.value;
      searchClear.classList.toggle("hidden", !this.value);
      renderCatalog();
    });
    searchClear.onclick = function () {
      searchInput.value = "";
      state.search = "";
      searchClear.classList.add("hidden");
      renderCatalog();
    };
    document.getElementById("level-filter").addEventListener("change", function () {
      state.selectedLevel = this.value;
      renderCatalog();
    });
    document.getElementById("sort-select").addEventListener("change", function () {
      state.sortBy = this.value;
      renderCatalog();
    });

    // Study topbar
    document.getElementById("study-back").onclick = function () { switchView("catalog"); };
    document.getElementById("btn-complete-talk").onclick = function () {
      if (!state.currentTalk) return;
      var s = state.currentTalk.slug;
      if (state.user.completed[s]) {
        delete state.user.completed[s];
        showToast("완료 표시를 해제했습니다.");
      } else {
        state.user.completed[s] = new Date().toISOString();
        touchStudyStreak();
        showToast("강연 학습 완료! 수고하셨습니다 🎉");
      }
      saveUserState();
      updateCompleteBtn();
    };

    // Video events
    var video = document.getElementById("ted-video");
    var btnPlay = document.getElementById("btn-play");

    video.addEventListener("canplay", function () {
      document.getElementById("video-loading").classList.add("hidden");
    });
    video.addEventListener("error", function () {
      document.getElementById("video-loading").classList.add("hidden");
      document.getElementById("video-fallback").classList.remove("hidden");
    });
    function stopSyncLoop() {
      if (state.syncTimer) {
        clearInterval(state.syncTimer);
        state.syncTimer = null;
      }
    }

    function syncTick() {
      if (!state.currentDetail || state.shadowPaused) return;
      var rawMs = video.currentTime * 1000;
      var ms = rawMs - (state.user.syncOffsetMs || 0);
      var segs = state.currentDetail.segments || [];

      // A-B Loop
      if (state.abA !== null && state.abB !== null && rawMs >= state.abB) {
        video.currentTime = state.abA / 1000;
        return;
      }

      // Single sentence loop
      if (state.loopSegIdx >= 0 && segs[state.loopSegIdx]) {
        var ls = segs[state.loopSegIdx];
        if (ms >= ls.endMs - 80) {
          video.currentTime = Math.max(0, (ls.startMs + (state.user.syncOffsetMs || 0)) / 1000);
          return;
        }
      }

      var idx = findSegmentIndexByMs(ms);
      if (idx >= 0) {
        // Shadowing Mode: auto-pause at end of sentence
        if (
          state.shadowMode &&
          !video.paused &&
          state.activeSegIdx >= 0 &&
          state.activeSegIdx !== state.lastShadowSegIdx &&
          idx > state.activeSegIdx
        ) {
          triggerShadowPause(segs[state.activeSegIdx], idx);
          return;
        }
        highlightActiveSegment(idx);
      } else if (state.activeSegIdx !== -1) {
        state.activeSegIdx = -1;
        var prev = document.querySelector(".seg-item.active");
        if (prev) prev.classList.remove("active");
        updateCaptionDisplay(-1);
      }
    }

    video.addEventListener("play", function () {
      btnPlay.textContent = "⏸ 일시정지";
      stopSyncLoop();
      state.syncTimer = setInterval(syncTick, 120);
      syncTick();
    });
    video.addEventListener("pause", function () {
      btnPlay.textContent = "▶ 재생";
      stopSyncLoop();
    });
    video.addEventListener("ended", stopSyncLoop);
    video.addEventListener("timeupdate", syncTick);
    video.addEventListener("seeked", syncTick);

    updateSyncReadout();
    document.getElementById("btn-sync-dec").onclick = function () {
      state.user.syncOffsetMs = Math.max(-5000, (state.user.syncOffsetMs || 0) - 500);
      saveUserState();
      updateSyncReadout();
      syncTick();
      showToast("자막 싱크 보정: " + document.getElementById("sync-offset-val").textContent);
    };
    document.getElementById("btn-sync-inc").onclick = function () {
      state.user.syncOffsetMs = Math.min(5000, (state.user.syncOffsetMs || 0) + 500);
      saveUserState();
      updateSyncReadout();
      syncTick();
      showToast("자막 싱크 보정: " + document.getElementById("sync-offset-val").textContent);
    };

    // Transport buttons
    btnPlay.onclick = function () {
      clearShadowTimers();
      state.shadowPaused = false;
      if (video.paused) video.play().catch(function () {});
      else video.pause();
    };
    document.getElementById("btn-back-5").onclick = function () {
      seekToMs(Math.max(0, (video.currentTime - 5) * 1000), true);
    };
    document.getElementById("btn-fwd-5").onclick = function () {
      seekToMs((video.currentTime + 5) * 1000, true);
    };
    document.getElementById("btn-prev-seg").onclick = function () {
      var segs = (state.currentDetail && state.currentDetail.segments) || [];
      if (!segs.length) return;
      var idx = Math.max(0, (state.activeSegIdx < 0 ? 0 : state.activeSegIdx) - 1);
      seekToMs(segs[idx].startMs, true);
    };
    document.getElementById("btn-next-seg").onclick = function () {
      var segs = (state.currentDetail && state.currentDetail.segments) || [];
      if (!segs.length) return;
      var idx = Math.min(segs.length - 1, (state.activeSegIdx < 0 ? 0 : state.activeSegIdx) + 1);
      seekToMs(segs[idx].startMs, true);
    };

    // Subtitle mode chips
    var subBtns = document.querySelectorAll("[data-sub]");
    var capBox = document.getElementById("caption-box");
    for (var s = 0; s < subBtns.length; s++) {
      subBtns[s].addEventListener("click", function () {
        var mode = this.getAttribute("data-sub");
        state.subMode = mode;
        for (var k = 0; k < subBtns.length; k++) subBtns[k].classList.remove("active");
        this.classList.add("active");
        capBox.classList.remove("sub-en", "sub-ko", "sub-off");
        if (mode !== "both") capBox.classList.add("sub-" + mode);
      });
    }

    document.getElementById("speed-select").addEventListener("change", function () {
      video.playbackRate = Number(this.value) || 1;
      showToast("재생 속도 " + this.value + "x");
    });

    document.getElementById("btn-loop-seg").onclick = function () {
      if (state.loopSegIdx >= 0) {
        state.loopSegIdx = -1;
      } else {
        state.loopSegIdx = Math.max(0, state.activeSegIdx);
        showToast("현재 문장 반복 ON");
      }
      updateControlStates();
    };

    document.getElementById("btn-ab-loop").onclick = function () {
      var ms = Math.round(video.currentTime * 1000);
      if (state.abA === null) {
        state.abA = ms;
        state.abB = null;
        showToast("A 지점 설정됨 (" + fmtMs(ms) + ")");
      } else if (state.abB === null) {
        if (ms <= state.abA + 500) {
          showToast("B 지점은 A보다 뒤여야 합니다.");
          return;
        }
        state.abB = ms;
        video.currentTime = state.abA / 1000;
        showToast("A-B 구간 반복 시작!");
      } else {
        state.abA = null;
        state.abB = null;
        showToast("A-B 구간 반복 해제");
      }
      updateControlStates();
    };

    document.getElementById("btn-shadow-mode").onclick = function () {
      state.shadowMode = !state.shadowMode;
      state.lastShadowSegIdx = -1;
      if (!state.shadowMode) {
        clearShadowTimers();
        state.shadowPaused = false;
      } else {
        showToast("섀도잉 모드 ON — 문장 끝에 자동 일시정지됩니다.");
      }
      updateControlStates();
    };

    var multBtns = document.querySelectorAll("[data-shadow-mult]");
    for (var m = 0; m < multBtns.length; m++) {
      multBtns[m].addEventListener("click", function () {
        state.shadowMult = Number(this.getAttribute("data-shadow-mult")) || 1.3;
        for (var k = 0; k < multBtns.length; k++) multBtns[k].classList.remove("active");
        this.classList.add("active");
      });
    }

    document.getElementById("btn-shadow-skip").onclick = function () {
      advanceShadowTo(state.activeSegIdx + 1);
    };

    // Studio tabs
    var stTabs = document.querySelectorAll(".studio-tab");
    for (var st = 0; st < stTabs.length; st++) {
      stTabs[st].addEventListener("click", function () {
        switchStudioTab(this.getAttribute("data-studio"));
      });
    }

    // Library tabs
    var libTabs = document.querySelectorAll(".lib-tab");
    for (var lt = 0; lt < libTabs.length; lt++) {
      libTabs[lt].addEventListener("click", function () {
        state.libTab = this.getAttribute("data-lib");
        for (var k = 0; k < libTabs.length; k++) libTabs[k].classList.remove("active");
        this.classList.add("active");
        renderLibrary();
      });
    }

    // Keyboard & webOS remote controls
    window.addEventListener("keydown", function (e) {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
      if (e.keyCode === 461 || e.keyCode === 27) {
        e.preventDefault();
        if (state.activeView === "study") switchView("catalog");
        else if (state.activeView !== "home") switchView("home");
        else exitApp();
      } else if (state.activeView === "study") {
        if (e.key === " ") { e.preventDefault(); btnPlay.click(); }
        if (e.key === "ArrowLeft") document.getElementById("btn-back-5").click();
        if (e.key === "ArrowRight") document.getElementById("btn-fwd-5").click();
        if (e.key === "r" || e.key === "R") document.getElementById("btn-loop-seg").click();
        if (e.key === "s" || e.key === "S") document.getElementById("btn-shadow-mode").click();
      }
    });
  }

  initEvents();
  loadCatalog();
})();
