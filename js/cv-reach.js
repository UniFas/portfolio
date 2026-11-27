/* cv-reach.js: follower cards on the CV page.
   - A card is shown only when data-count is a positive number (nothing invented, nothing empty).
   - Numbers count up once when scrolled into view (instantly with reduced motion).
   - The YouTube card can refresh itself from /api/youtube-stats when that endpoint is set up;
     if it is missing or fails, the hand-written number stays. */
(function () {
  "use strict";
  var sec = document.getElementById("reach");
  if (!sec) return;
  var cards = Array.prototype.slice.call(sec.querySelectorAll(".reach-card[data-platform]"));
  var total = document.getElementById("reachTotal");
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function fmt(n) { return Number(n).toLocaleString("en"); }
  function num(card) { var n = parseInt(card.getAttribute("data-count"), 10); return n > 0 ? n : 0; }

  /* "as of" line */
  var asof = sec.getAttribute("data-asof");
  if (asof) {
    var d = new Date(asof + (asof.length === 7 ? "-01" : ""));
    if (!isNaN(d.getTime())) document.getElementById("reachAsOf").textContent =
      "Counts last updated " + d.toLocaleDateString("en-GB", { month: "long", year: "numeric" }) + ".";
  }

  /* links that were never filled in are removed instead of pointing nowhere */
  cards.forEach(function (c) {
    c.querySelectorAll("a[href*='EDIT_ME']").forEach(function (a) {
      if (a.classList.contains("rc-handle")) { var s = document.createElement("span"); s.className = "rc-handle"; s.textContent = "channel"; a.replaceWith(s); }
      else a.remove();
    });
  });

  function countUp(el, to) {
    if (reduce || !("requestAnimationFrame" in window)) { el.textContent = fmt(to); return; }
    var t0 = null, dur = 1100;
    function step(ts) {
      if (t0 === null) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(Math.round(to * e));
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function refresh() {
    var sum = 0, shown = 0;
    cards.forEach(function (c) {
      var n = num(c); c.hidden = n === 0;
      if (n) { sum += n; shown++; }
    });
    if (total) {
      total.hidden = shown < 2;
      total.setAttribute("data-count", sum);
    }
    sec.hidden = shown === 0;
  }
  refresh();

  var played = {};
  function play(card) {
    var key = card.getAttribute("data-platform") || "total";
    var n = card === total ? parseInt(total.getAttribute("data-count"), 10) : num(card);
    if (!n || played[key] === n) return;
    played[key] = n;
    countUp(card.querySelector(".rc-n"), n);
  }
  function watch() {
    var all = cards.concat(total ? [total] : []);
    all.forEach(function (c) { var n = c.querySelector(".rc-n"); if (n) n.textContent = "0"; });
    if (!("IntersectionObserver" in window)) { all.forEach(function (c) { play(c); }); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { play(e.target); io.unobserve(e.target); } });
    }, { threshold: 0.4 });
    all.forEach(function (c) { if (!c.hidden) io.observe(c); });
  }
  watch();

  /* optional live YouTube subscriber count */
  var yt = sec.querySelector("[data-live='youtube']");
  if (yt && "fetch" in window && location.protocol !== "file:") {
    var ctl = "AbortController" in window ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, 6000) : null;
    fetch("/api/youtube-stats", { headers: { accept: "application/json" }, signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) {
        var n = d && parseInt(d.subscribers, 10);
        if (!(n > 0)) return;
        yt.setAttribute("data-count", n);
        var badge = document.createElement("span"); badge.className = "rc-live"; badge.textContent = "live";
        yt.querySelector(".rc-num").appendChild(badge);
        refresh(); watch();
      })
      .catch(function () { /* keep the hand-written number */ })
      .then(function () { if (t) clearTimeout(t); });
  }
  window.CVReach = { refresh: refresh };
})();
