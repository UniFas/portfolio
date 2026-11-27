/* JB Snail page: tabs, scroll nav, reveal, and a playable rebuild of the state machine.
   Rules from the design document: states, areas A/B/C, 30%/70% attack split, wait timers,
   8 s give-up, 23% flinch, death. Everything else (speeds, animation lengths, radii) is a placeholder. */
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- reveal ---------- */
  (function () {
    var els = document.querySelectorAll(".sec");
    if (!("IntersectionObserver" in window)) { Array.prototype.forEach.call(els, function (e) { e.classList.add("in"); }); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { threshold: 0.05 });
    Array.prototype.forEach.call(els, function (e) { io.observe(e); });
  })();

  /* ---------- nav highlight ---------- */
  (function () {
    var links = document.querySelectorAll(".jb-nav a");
    if (!("IntersectionObserver" in window)) return;
    var map = {};
    Array.prototype.forEach.call(links, function (a) { map[a.getAttribute("href").slice(1)] = a; });
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        Array.prototype.forEach.call(links, function (a) { a.classList.remove("on"); });
        if (map[e.target.id]) map[e.target.id].classList.add("on");
      });
    }, { rootMargin: "-30% 0px -60% 0px" });
    Object.keys(map).forEach(function (id) { var s = $(id); if (s) io.observe(s); });
  })();

  /* ---------- animated attack previews: people who ask for less motion get the still frame ---------- */
  if (reduce) Array.prototype.forEach.call(document.querySelectorAll("img[data-still]"), function (i) { i.src = i.getAttribute("data-still"); });

  /* ---------- attack tabs ---------- */
  (function () {
    var tabs = Array.prototype.slice.call(document.querySelectorAll(".tabs [role=tab]"));
    if (!tabs.length) return;
    function pick(t, focus) {
      tabs.forEach(function (x) {
        var on = x === t;
        x.setAttribute("aria-selected", on ? "true" : "false");
        x.tabIndex = on ? 0 : -1;
        var p = $(x.getAttribute("aria-controls")); if (p) p.hidden = !on;
      });
      if (focus) t.focus();
    }
    tabs.forEach(function (t, i) {
      t.addEventListener("click", function () { pick(t, false); });
      t.addEventListener("keydown", function (e) {
        var n = null;
        if (e.key === "ArrowRight") n = tabs[(i + 1) % tabs.length];
        else if (e.key === "ArrowLeft") n = tabs[(i + tabs.length - 1) % tabs.length];
        else if (e.key === "Home") n = tabs[0];
        else if (e.key === "End") n = tabs[tabs.length - 1];
        if (n) { e.preventDefault(); pick(n, true); }
      });
    });
  })();

  /* ---------- simulation ---------- */
  var arena = $("arena");
  if (!arena) return;
  var NS = "http://www.w3.org/2000/svg";
  var HOME = { x: 300, y: 300 };
  /* traced from the diagram: radii in a 600 box (area A is 30 m across, so 1 m is about 18.7 units); h = half-width of the blind wedge behind him */
  var ZONES = { A: { r: 280, h: 33 }, B: { r: 207, h: 38 }, C: { r: 140, h: 45 } };
  var M = 18.7;
  var CFG = { walk: 55, patrol: 24, turn: 2.6, flinch: 1.0, giveUp: 8, flinchAt: 23 };
  var WAIT = { WHIP: [6, 9], SWIPE: [5, 7], SMASH: [6, 8] };
  var DUR = { WHIP: 3.2, SWIPE: 2.0, SMASH: 2.8 };
  var NAMES = { PATROL: "NOT IN FIGHT", WALK: "WALK TOWARDS PLAYER", IDLE: "IDLE ALERT", WHIP: "WHIPLASH", SWIPE: "SWIPE", SMASH: "SMASH", FLINCH: "FLINCH", DEATH: "DEATH" };
  var CHIPS = [["PATROL", "Not in fight", ""], ["WALK", "Walk", ""], ["IDLE", "Idle alert", ""], ["WHIP", "Whiplash", "atk"], ["SWIPE", "Swipe", "atk"], ["SMASH", "Smash", "atk"], ["FLINCH", "Flinch", "any"], ["DEATH", "Death", "any"]];

  /* seeded random so tests can repeat a run */
  var seedv = (Date.now() ^ 0x9e3779b9) >>> 0;
  function rnd() { seedv |= 0; seedv = seedv + 0x6D2B79F5 | 0; var t = Math.imul(seedv ^ seedv >>> 15, 1 | seedv); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  function range(a, b) { return a + (b - a) * rnd(); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }

  var S;
  function fresh() {
    return { t: 0, x: HOME.x, y: HOME.y, face: -Math.PI / 2, st: "PATROL", sT: 0, hp: 100, cd: 0, out: 0,
             px: 548, py: 548, wp: null, atk: null, fx: [], flash: 0, shellRot: 0, crouch: 0, logs: [], liveAt: -9 };
  }

  /* ---------- geometry ---------- */
  function inZone(z, px, py) {
    var dx = px - S.x, dy = py - S.y, d = Math.sqrt(dx * dx + dy * dy);
    if (d > z.r) return false;
    if (d < 1) return true;
    var back = wrap(Math.atan2(dy, dx) - (S.face + Math.PI));
    return Math.abs(back) > z.h * Math.PI / 180;
  }
  function zonesOf() {
    return { A: inZone(ZONES.A, S.px, S.py), B: inZone(ZONES.B, S.px, S.py), C: inZone(ZONES.C, S.px, S.py) };
  }
  function zoneName(z) { return z.C ? "Area C" : z.B ? "Area B" : z.A ? "Area A" : "outside"; }
  function dist(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }
  function toPlayer() { return Math.atan2(S.py - S.y, S.px - S.x); }
  function turnTo(a, dt) {
    var d = wrap(a - S.face), m = CFG.turn * dt;
    S.face = wrap(S.face + clamp(d, -m, m));
    return Math.abs(wrap(a - S.face));
  }
  function moveFwd(sp, dt) {
    S.x = clamp(S.x + Math.cos(S.face) * sp * dt, 40, 560);
    S.y = clamp(S.y + Math.sin(S.face) * sp * dt, 40, 560);
  }

  /* ---------- log ---------- */
  function log(msg) {
    S.logs.unshift({ t: S.t, m: msg });
    if (S.logs.length > 8) S.logs.length = 8;
    logDirty = true;
  }
  var logDirty = true;
  function say(msg) { if (S.t - S.liveAt > 1.2) { S.liveAt = S.t; var l = $("live"); if (l) l.textContent = msg; } }
  function enter(st, why) {
    S.st = st; S.sT = 0;
    log(NAMES[st] + ": " + why);
    if (st === "WHIP" || st === "SWIPE" || st === "SMASH" || st === "FLINCH" || st === "DEATH" || st === "PATROL") say(NAMES[st] + ". " + why);
  }

  /* ---------- attacks ---------- */
  function startAttack(k, why) {
    var w = WAIT[k]; S.cd = range(w[0], w[1]);
    S.atk = { k: k, t: 0, done: {}, tx: 0, ty: 0, rx: 0, ry: 0, sx: 0, sy: 0 };
    enter(k, why + " Next attack allowed in " + S.cd.toFixed(1) + " s.");
  }
  function hit(r, cx, cy, msg, miss) {
    if (dist(S.px, S.py, cx, cy) <= r) { log(msg); S.flash = 0.45; return true; }
    if (miss) log(miss);
    return false;
  }
  function ring(x, y, r0, r1, d, cls) { S.fx.push({ x: x, y: y, r0: r0, r1: r1, t: 0, d: d, c: cls }); }

  function stepAttack(dt) {
    var a = S.atk, k = a.k, t0 = a.t; a.t += dt; var t = a.t;
    function at(x) { return t0 < x && t >= x; }
    var fx = S.x + Math.cos(S.face) * 38, fy = S.y + Math.sin(S.face) * 38;
    S.crouch = 0;
    if (k === "WHIP") {
      if (t < 1.3) S.crouch = 1;
      if (at(1.3)) {
        ring(fx, fy, 6, 60, .35, "fx-fill"); ring(fx, fy, 30, 120, .7, "fx-ring");
        if (!hit(60, fx, fy, "Whiplash: the Jawbreaker lands on the player. Knocked away.")) {
          hit(120, fx, fy, "Whiplash: the rumble reaches the player. Damage, knocked away.", "Whiplash: missed.");
        }
      }
      if (at(1.6)) { a.sx = S.x; a.sy = S.y; var ang = Math.atan2(S.y - S.py, S.x - S.px); a.rx = Math.cos(ang); a.ry = Math.sin(ang); hit(48, S.x, S.y, "Defensive roll: catches the player. Knocked down."); }
      if (t >= 1.6 && t < 2.4) { var p = (t - 1.6) / .8; S.x = clamp(a.sx + a.rx * 5 * M * p, 40, 560); S.y = clamp(a.sy + a.ry * 5 * M * p, 40, 560); S.shellRot += dt * 700; }
      if (t < 1.6 && t >= .7) S.shellRot += dt * 200;
      if (t < 1.3 && !a.tellFx) { a.tellFx = true; }
    } else if (k === "SWIPE") {
      if (t < .6) S.crouch = 1;
      if (t >= .6 && t < 1.6) { S.shellRot += dt * 900; S.crouch = 1; }
      if (at(1.0)) { ring(S.x, S.y, 20, 3 * M, .5, "fx-fill"); hit(3 * M, S.x, S.y, "Swipe: the Jawbreaker catches the player. Knocked away and down.", "Swipe: missed. The reach is 3 m."); }
    } else { /* SMASH */
      if (t < .8) { S.crouch = 1; var d0 = Math.min(dist(S.x, S.y, S.px, S.py), 210), ang0 = toPlayer(); a.tx = clamp(S.x + Math.cos(ang0) * d0, 30, 570); a.ty = clamp(S.y + Math.sin(ang0) * d0, 30, 570); }
      if (at(.8)) { a.sx = S.x; a.sy = S.y; }
      if (t >= .8 && t < 1.5) { var q = (t - .8) / .7; q = q * q * (3 - 2 * q); S.x = a.sx + (a.tx - a.sx) * q; S.y = a.sy + (a.ty - a.sy) * q; S.crouch = 1; S.shellRot += dt * 500; }
      if (at(1.5)) {
        S.x = a.tx; S.y = a.ty;
        ring(S.x, S.y, 6, 60, .3, "fx-fill"); ring(S.x, S.y, 30, 125, .8, "fx-ring");
        if (!hit(60, S.x, S.y, "Smash: lands on the player. Knocked down, massive damage.")) {
          hit(125, S.x, S.y, "Smash: the shockwave reaches the player. Knocked upward and away.", "Smash: missed.");
        }
      }
    }
    if (t >= DUR[k]) { S.atk = null; S.crouch = 0; enter("WALK", "Attack is over."); }
  }

  /* ---------- main step ---------- */
  function step(dt) {
    if (S.st === "DEATH") { fxStep(dt); return; }
    S.t += dt; S.sT += dt; S.cd = Math.max(0, S.cd - dt); S.flash = Math.max(0, S.flash - dt);
    fxStep(dt);
    var z = zonesOf();

    if (S.st === "FLINCH") { S.crouch = 0; if (S.sT >= CFG.flinch) enter("WALK", "Flinch is over. He is in the fight now."); return; }
    if (S.atk) { stepAttack(dt); return; }

    if (S.st === "PATROL") {
      if (!S.wp || dist(S.x, S.y, S.wp.x, S.wp.y) < 8) { S.wp = { x: HOME.x + range(-70, 70), y: HOME.y + range(-70, 70) }; }
      var off = turnTo(Math.atan2(S.wp.y - S.y, S.wp.x - S.x), dt);
      if (off < .6) moveFwd(CFG.patrol, dt);
      if (z.A) { S.out = 0; enter("WALK", "Player entered Area A. The fight starts."); }
      return;
    }

    /* in fight: always rotate towards the player */
    var off2 = turnTo(toPlayer(), dt);
    if (!z.A) {
      S.out += dt;
      if (S.out >= CFG.giveUp) { S.out = 0; enter("PATROL", "Player stayed out of Area A for 8 s. He gives up."); return; }
    } else { S.out = 0; }

    if (S.st === "WALK") {
      if (z.C) { enter("IDLE", "Player entered Area C."); return; }
      if (z.B && S.cd <= 0) { startAttack("SMASH", "Player is in Area B."); return; }
      if (off2 < .8) moveFwd(CFG.walk, dt);
    } else if (S.st === "IDLE") {
      if (!z.C) { enter("WALK", "Player exited Area C."); return; }
      if (S.cd <= 0) { var pick = rnd() < 0.3 ? "WHIP" : "SWIPE"; startAttack(pick, "Player is in Area C, rolled " + (pick === "WHIP" ? "30% Whiplash." : "70% Swipe.")); }
    }
  }
  function fxStep(dt) {
    for (var i = S.fx.length - 1; i >= 0; i--) { S.fx[i].t += dt; if (S.fx[i].t >= S.fx[i].d) S.fx.splice(i, 1); }
  }
  function damage() {
    if (S.st === "DEATH") return;
    S.hp = Math.max(0, S.hp - CFG.flinchAt); S.atk = null; S.crouch = 0;
    if (S.hp <= 0) { enter("DEATH", "Enemy has no more HP."); }
    else { S.out = 0; enter("FLINCH", "Enemy lost 23% HP (from any state)."); }
  }

  /* ---------- drawing ---------- */
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  var zoneEls = {}, zonesG = $("zones"), fxG = $("fx"), snailG = $("snail"), playerG = $("player");
  ["A", "B", "C"].forEach(function (k) { zoneEls[k] = el("path", { "class": "zone-" + k.toLowerCase() }, zonesG); });
  var rot = el("g", { id: "sn-rot" }, snailG), body = el("g", { id: "sn-body" }, rot);
  el("ellipse", { "class": "body", cx: 16, cy: 0, rx: 38, ry: 17 }, body);
  el("path", { d: "M46 -9 L60 -19 M46 9 L60 19", stroke: "#b8935a", "stroke-width": 3, fill: "none", "stroke-linecap": "round" }, body);
  el("circle", { "class": "eye", cx: 61, cy: -19, r: 4 }, body); el("circle", { "class": "eye", cx: 61, cy: 19, r: 4 }, body);
  var shell = el("g", { id: "sn-shell" }, body);
  el("circle", { "class": "shell", cx: -6, cy: 0, r: 27 }, shell);
  [[-14, -9, 5, ""], [0, 6, 4, "f2"], [-18, 10, 4, "f3"], [6, -12, 3, "f3"], [-4, -2, 3, "f2"], [-22, -2, 3, ""], [4, 16, 2.5, ""]].forEach(function (f) {
    el("circle", { "class": "fleck " + f[3], cx: f[0], cy: f[1], r: f[2] }, shell);
  });
  var label = el("text", { "class": "s-label", x: 0, y: -44 }, snailG);

  /* state chips */
  var chipEls = {}, chipBox = $("stateChips");
  CHIPS.forEach(function (c) { var s = document.createElement("span"); s.textContent = c[1]; if (c[2]) s.className = c[2]; chipBox.appendChild(s); chipEls[c[0]] = s; });

  function wedge(z) {
    var hh = z.h * Math.PI / 180, back = S.face + Math.PI, s = back + hh, e = back - hh + 2 * Math.PI, R = z.r;
    function p(a) { return (S.x + R * Math.cos(a)).toFixed(1) + " " + (S.y + R * Math.sin(a)).toFixed(1); }
    return "M" + S.x.toFixed(1) + " " + S.y.toFixed(1) + " L" + p(s) + " A" + R + " " + R + " 0 1 1 " + p(e) + " Z";
  }
  var lastFx = 0;
  function render() {
    var z = zonesOf();
    ["A", "B", "C"].forEach(function (k) {
      zoneEls[k].setAttribute("d", wedge(ZONES[k]));
      zoneEls[k].setAttribute("class", "zone-" + k.toLowerCase() + (z[k] ? " zone-on" : ""));
    });
    rot.setAttribute("transform", "translate(" + S.x.toFixed(1) + " " + S.y.toFixed(1) + ") rotate(" + (S.face * 180 / Math.PI).toFixed(1) + ")");
    body.setAttribute("transform", S.crouch ? "scale(.9 1.06)" : "");
    shell.setAttribute("transform", "rotate(" + (S.shellRot % 360).toFixed(0) + " -6 0)");
    label.setAttribute("x", S.x.toFixed(1)); label.setAttribute("y", (S.y - 46).toFixed(1));
    label.textContent = S.st === "DEATH" ? "defeated" : S.atk ? NAMES[S.st] + (S.atk.t < tellEnd(S.atk.k) ? " (tell)" : "") : "";
    playerG.setAttribute("transform", "translate(" + S.px.toFixed(1) + " " + S.py.toFixed(1) + ")");
    playerG.setAttribute("class", (playerG.classList.contains("drag") ? "drag " : "") + (S.flash > 0 ? "flash" : ""));

    /* fx */
    while (fxG.firstChild) fxG.removeChild(fxG.firstChild);
    if (S.atk && S.atk.t < tellEnd(S.atk.k)) {
      var a = S.atk, tx = S.x, ty = S.y, r = 3 * M;
      if (a.k === "WHIP") { tx = S.x + Math.cos(S.face) * 38; ty = S.y + Math.sin(S.face) * 38; r = 60; }
      if (a.k === "SMASH") { tx = a.tx; ty = a.ty; r = 60; }
      el("circle", { "class": "fx-tell", cx: tx, cy: ty, r: r }, fxG);
    }
    S.fx.forEach(function (f) {
      var p = f.t / f.d, rr = f.r0 + (f.r1 - f.r0) * p;
      el("circle", { "class": f.c, cx: f.x, cy: f.y, r: rr.toFixed(1), opacity: (1 - p).toFixed(2) }, fxG);
    });

    /* readouts */
    $("rState").textContent = NAMES[S.st];
    $("rZone").textContent = zoneName(z);
    var inFight = S.st !== "PATROL" && S.st !== "DEATH";
    var tm = "–";
    if (inFight && !z.A && S.out > 0) tm = "gives up in " + (CFG.giveUp - S.out).toFixed(1) + " s";
    else if (S.cd > 0 && S.st !== "DEATH") tm = "next attack in " + S.cd.toFixed(1) + " s";
    $("rTimer").textContent = tm;
    $("hpBar").style.width = S.hp + "%"; $("hpNum").textContent = S.hp + "%";
    $("bHit").disabled = S.st === "DEATH";
    Object.keys(chipEls).forEach(function (k) { chipEls[k].classList.toggle("on", k === S.st); });
    var dd = dist(S.px, S.py, S.x, S.y);
    playerG.setAttribute("aria-valuemin", "0"); playerG.setAttribute("aria-valuemax", "600"); playerG.setAttribute("aria-valuenow", Math.round(dd));
    playerG.setAttribute("aria-valuetext", "In " + zoneName(z) + ", " + Math.round(dd) + " units from JB Snail");
    if (logDirty) {
      var ol = $("log"); while (ol.firstChild) ol.removeChild(ol.firstChild);
      S.logs.forEach(function (l) { var li = document.createElement("li"), tt = document.createElement("time"); tt.textContent = l.t.toFixed(1) + "s"; li.appendChild(tt); li.appendChild(document.createTextNode(l.m)); ol.appendChild(li); });
      logDirty = false;
    }
  }
  function tellEnd(k) { return k === "WHIP" ? 1.3 : k === "SWIPE" ? .6 : .8; }

  /* ---------- player control ---------- */
  function svgPoint(e) {
    var pt = arena.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    var m = arena.getScreenCTM(); return m ? pt.matrixTransform(m.inverse()) : { x: S.px, y: S.py };
  }
  function setPlayer(x, y) { S.px = clamp(x, 14, 586); S.py = clamp(y, 14, 586); }
  var dragging = false;
  playerG.addEventListener("pointerdown", function (e) { dragging = true; playerG.classList.add("drag"); try { playerG.setPointerCapture(e.pointerId); } catch (x) {} e.preventDefault(); });
  playerG.addEventListener("pointermove", function (e) { if (!dragging) return; var p = svgPoint(e); setPlayer(p.x, p.y); });
  function endDrag() { dragging = false; playerG.classList.remove("drag"); }
  playerG.addEventListener("pointerup", endDrag); playerG.addEventListener("pointercancel", endDrag);
  /* a click or tap on the floor also moves the player there */
  arena.addEventListener("pointerdown", function (e) { if (e.target.closest && e.target.closest("#player")) return; var p = svgPoint(e); setPlayer(p.x, p.y); dragging = true; playerG.classList.add("drag"); try { arena.setPointerCapture(e.pointerId); } catch (x) {} });
  arena.addEventListener("pointermove", function (e) { if (dragging && e.target === arena || dragging && !(e.target.closest && e.target.closest("#player"))) { var p = svgPoint(e); setPlayer(p.x, p.y); } });
  arena.addEventListener("pointerup", endDrag);
  playerG.addEventListener("keydown", function (e) {
    var s = e.shiftKey ? 42 : 14, k = e.key, used = true;
    if (k === "ArrowLeft") setPlayer(S.px - s, S.py); else if (k === "ArrowRight") setPlayer(S.px + s, S.py);
    else if (k === "ArrowUp") setPlayer(S.px, S.py - s); else if (k === "ArrowDown") setPlayer(S.px, S.py + s); else used = false;
    if (used) e.preventDefault();
  });

  /* ---------- buttons + loop ---------- */
  var speed = 2, visible = true, manual = false;
  function reset() { S = fresh(); S.logs = []; log("Not in fight: he patrols until you enter Area A."); logDirty = true; var l = $("live"); if (l) l.textContent = ""; render(); }
  $("bHit").addEventListener("click", function () { damage(); render(); });
  $("bReset").addEventListener("click", reset);
  $("bSpeed").addEventListener("change", function (e) { speed = +e.target.value || 1; });
  speed = +$("bSpeed").value || 2;

  var last = 0;
  function frame(ts) {
    if (!last) last = ts;
    var dt = Math.min(.1, (ts - last) / 1000); last = ts;
    if (visible && !document.hidden && !manual) {
      var sim = dt * speed;
      while (sim > 1e-6) { var s = Math.min(.05, sim); step(s); sim -= s; }
      render();
    }
    requestAnimationFrame(frame);
  }
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }, { rootMargin: "100px" }).observe($("sim"));
  }
  reset();
  requestAnimationFrame(frame);

  /* handles for testing */
  window.JB = {
    state: function () { return S; },
    step: function (dt) { var r = dt; while (r > 1e-6) { var s = Math.min(.05, r); step(s); r -= s; } render(); },
    setPlayer: function (x, y) { setPlayer(x, y); render(); },
    hit: function () { damage(); render(); },
    reset: reset, zones: zonesOf, seed: function (n) { seedv = n >>> 0; },
    manual: function (v) { manual = !!v; }
  };
})();
