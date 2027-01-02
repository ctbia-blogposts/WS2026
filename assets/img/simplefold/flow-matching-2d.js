/* Interactive 2D flow matching figure.
   The velocity field is the exact optimum for a toy dataset (two moons, written as a
   mixture of small Gaussians) with standard normal noise. No network is trained. */
(function () {
  "use strict";
  const root = document.getElementById("fm-flow2d");
  if (!root) return;
  const $ = (part) => root.querySelector("[data-fm='" + part + "']");
  const W = 720, H = 520, S = 100;               // pixels, and pixels per unit
  const px = (x) => W / 2 + S * x, py = (y) => H / 2 - S * y;

  // Seeded random numbers, so that every reader sees the same cloud.
  let seed = 7;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  const randn = () =>
    Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

  // Toy data: two moons centred on the origin.
  const SD = 0.1, centres = [];
  for (let i = 0; i < 16; i++) {
    const a = (Math.PI * i) / 15;
    centres.push([1.5 * (Math.cos(a) - 0.5), 1.5 * (Math.sin(a) - 0.25)]);
    centres.push([1.5 * (0.5 - Math.cos(a)), 1.5 * (0.25 - Math.sin(a))]);
  }

  // Average of x1 - x0 over all straight lines that pass through (x, y) at time t.
  function velocity(x, y, t) {
    const variance = t * t * SD * SD + (1 - t) * (1 - t);
    const gain = (t * SD * SD - (1 - t)) / variance;
    const logw = centres.map(
      (c) => -((x - t * c[0]) ** 2 + (y - t * c[1]) ** 2) / (2 * variance));
    const top = Math.max.apply(null, logw);
    let sum = 0, vx = 0, vy = 0;
    centres.forEach((c, k) => {
      const w = Math.exp(logw[k] - top);
      sum += w;
      vx += w * (c[0] + gain * (x - t * c[0]));
      vy += w * (c[1] + gain * (y - t * c[1]));
    });
    return [vx / sum, vy / sum];
  }

  // All positions visited with n equal steps.
  function trajectory(start, n) {
    const path = [start];
    for (let i = 0; i < n; i++) {
      const p = path[i], v = velocity(p[0], p[1], i / n);
      path.push([p[0] + v[0] / n, p[1] + v[1] / n]);
    }
    return path;
  }
  // Within a step the point moves in a straight line.
  function position(path, t) {
    const n = path.length - 1, i = Math.min(Math.floor(t * n + 1e-9), n - 1), f = t * n - i;
    return [0, 1].map((d) => path[i][d] + f * (path[i + 1][d] - path[i][d]));
  }

  const dot = (p, r) =>
    "M" + (px(p[0]) - r).toFixed(1) + " " + py(p[1]).toFixed(1) +
    "a" + r + " " + r + " 0 1 0 " + 2 * r + " 0a" + r + " " + r + " 0 1 0 " + -2 * r + " 0";
  const line = (pts) =>
    "M" + pts.map((p) => px(p[0]).toFixed(1) + " " + py(p[1]).toFixed(1)).join("L");

  const data = Array.from({ length: 220 }, () => {
    const c = centres[Math.floor(rand() * centres.length)];
    return [c[0] + SD * randn(), c[1] + SD * randn()];
  });
  $("data").setAttribute("d", data.map((p) => {
    const x = px(p[0]), y = py(p[1]);
    return "M" + (x - 3).toFixed(1) + " " + (y - 3).toFixed(1) + "l6 6m0 -6l-6 6";
  }).join(""));

  const cloudStarts = Array.from({ length: 260 }, () => [randn(), randn()]);
  let start = [-0.9, 1.5], steps = 20, time = 0, cloud = [], hero = [], frame = 0;

  function arrows(t) {
    let d = "";
    for (let gx = -3.4; gx <= 3.41; gx += 0.4) {
      for (let gy = -2.4; gy <= 2.41; gy += 0.4) {
        const v = velocity(gx, gy, Math.min(t, 0.99)), speed = Math.hypot(v[0], v[1]);
        if (speed < 1e-6) continue;
        const len = S * Math.min(0.09 * speed, 0.3), ux = v[0] / speed, uy = -v[1] / speed;
        const x = px(gx) - (ux * len) / 2, y = py(gy) - (uy * len) / 2;
        const ex = x + ux * len, ey = y + uy * len, h = Math.min(6, len * 0.4);
        d += "M" + x.toFixed(1) + " " + y.toFixed(1) + "L" + ex.toFixed(1) + " " + ey.toFixed(1) +
          "M" + (ex - h * (ux - 0.6 * uy)).toFixed(1) + " " + (ey - h * (uy + 0.6 * ux)).toFixed(1) +
          "L" + ex.toFixed(1) + " " + ey.toFixed(1) +
          "L" + (ex - h * (ux + 0.6 * uy)).toFixed(1) + " " + (ey - h * (uy - 0.6 * ux)).toFixed(1);
      }
    }
    return d;
  }

  function draw() {
    const now = position(hero, time), done = Math.min(Math.floor(time * steps + 1e-9), steps);
    const visited = hero.slice(0, done + 1);
    $("field").setAttribute("d", arrows(time));
    $("cloud").setAttribute("d", cloud.map((c) => dot(position(c, time), 3)).join(""));
    $("trail").setAttribute("d", line(visited.concat([now])));
    $("stops").setAttribute("d", visited.map((p) => dot(p, 3.5)).join(""));
    $("hero").setAttribute("d", dot(now, 8));
    $("time").value = Math.round(time * 1000);
    $("readout").textContent = "t = " + time.toFixed(2) + ", step " + done + " of " + steps;
  }
  function rebuild() {
    cloud = cloudStarts.map((p) => trajectory(p, steps));
    hero = trajectory(start, steps);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    $("play").textContent = "Play";
  }
  function play() {
    if (time >= 1) time = 0;
    let last = null;
    const duration = steps === 1 ? 2500 : 6000;
    $("play").textContent = "Pause";
    const tick = (stamp) => {
      if (last !== null) time = Math.min(1, time + (stamp - last) / duration);
      last = stamp;
      draw();
      if (time < 1) frame = requestAnimationFrame(tick);
      else stop();
    };
    frame = requestAnimationFrame(tick);
  }
  function restart(newStart) {
    stop();
    start = newStart;
    hero = trajectory(start, steps);
    time = 0;
    play();
  }

  $("play").addEventListener("click", () => (frame ? stop() : play()));
  $("time").addEventListener("input", (e) => { stop(); time = e.target.value / 1000; draw(); });
  $("steps").addEventListener("change", (e) => {
    stop(); steps = Number(e.target.value); time = 0; rebuild(); draw();
  });
  $("new").addEventListener("click", () => restart([randn(), randn()]));
  $("plot").addEventListener("click", (e) => {
    const box = $("plot").getBoundingClientRect();
    restart([((e.clientX - box.left) / box.width * W - W / 2) / S,
             (H / 2 - (e.clientY - box.top) / box.height * H) / S]);
  });

  rebuild();
  draw();
})();
