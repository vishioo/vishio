// Анимированный фон «eternal thunder»: трава качается от ветра, дерево дышит,
// за деревом бьют молнии, по воздуху летят лепестки.
// WebGL рисует картинку с искажениями, отдельный 2D-слой — молнии (как текстура) и лепестки.
(function () {
  const SCRIPT_URL = document.currentScript && document.currentScript.src ? document.currentScript.src : document.baseURI;
  const IMAGE_URL = new URL("./bg.jpg", SCRIPT_URL).href;
  const FOCUS_X = 0.58;           // какую часть картинки держать в кадре на узком экране (дерево)
  const HORIZON = 0.52;           // линия горизонта на картинке (0 — верх, 1 — низ)
  const MAX_DPR = 2;

  const root = document.querySelector(".bg");
  const glCanvas = document.getElementById("bg-gl");
  const fxCanvas = document.getElementById("bg-fx");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const gl = glCanvas.getContext("webgl", { antialias: false, premultipliedAlpha: false });
  if (!gl) return;                // без WebGL остаётся обычная картинка

  // ------------------------------------------------------------ шейдеры
  const VERT = `
    attribute vec2 a_pos;
    varying vec2 v_screen;
    void main() {
      v_screen = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }`;

  const FRAG = `
    precision highp float;
    varying vec2 v_screen;
    uniform sampler2D u_img;
    uniform sampler2D u_bolt;
    uniform vec2 u_res;
    uniform vec2 u_imgRes;
    uniform float u_time;
    uniform float u_flash;
    uniform vec2 u_flashPos;
    uniform vec2 u_mouse;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }

    // экран -> координаты картинки (режим cover, с фокусом на дереве)
    vec2 coverUV(vec2 s) {
      float rs = u_res.x / u_res.y, ri = u_imgRes.x / u_imgRes.y;
      vec2 scale = rs > ri ? vec2(1.0, ri / rs) : vec2(rs / ri, 1.0);
      vec2 offset = (1.0 - scale) * vec2(${FOCUS_X.toFixed(2)}, 0.5);
      vec2 uv = s * scale + offset;
      uv += u_mouse * 0.006 * scale;               // лёгкий параллакс за мышью
      return vec2(uv.x, 1.0 - uv.y);
    }

    void main() {
      vec2 uv = coverUV(v_screen);
      float t = u_time;

      // ветер по траве: сильнее у нижнего края, волнами слева направо
      float grass = smoothstep(${HORIZON.toFixed(2)} - 0.04, 1.0, uv.y);
      float gust = 0.55 + 0.45 * sin(t * 0.45 + uv.x * 2.2);
      float wave = sin(t * 1.6 - uv.x * 14.0 + uv.y * 5.0) * 0.6 + (noise(vec2(uv.x * 7.0 - t * 0.9, uv.y * 9.0)) - 0.5) * 1.6;
      vec2 off = vec2(wave * 0.0042 * gust * grass * grass, -abs(wave) * 0.0012 * grass);

      // дерево чуть колышется
      float tree = 1.0 - smoothstep(${HORIZON.toFixed(2)} - 0.12, ${HORIZON.toFixed(2)}, uv.y);
      off.x += sin(t * 0.7 + uv.y * 9.0 + uv.x * 5.0) * 0.0011 * tree * (0.6 - uv.y);

      vec3 col = texture2D(u_img, clamp(uv + off, 0.001, 0.999)).rgb;

      // маска неба: тёмные пиксели выше горизонта — молния видна только за деревом
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      float sky = (1.0 - smoothstep(0.035, 0.13, lum)) * (1.0 - smoothstep(${HORIZON.toFixed(2)} - 0.03, ${HORIZON.toFixed(2)} + 0.03, uv.y));

      vec4 bolt = texture2D(u_bolt, v_screen);
      col += bolt.rgb * bolt.a * sky * u_flash;

      // свечение неба вокруг вспышки и подсветка всей сцены
      vec2 d = (v_screen - u_flashPos) * vec2(u_res.x / u_res.y, 1.0);
      float glow = exp(-dot(d, d) * 2.2);
      col += vec3(0.42, 0.36, 0.62) * u_flash * glow * sky * 0.55;
      col *= 1.0 + u_flash * (0.28 + 0.35 * glow) * vec3(0.92, 0.9, 1.08);

      // виньетка и плёночное зерно
      vec2 v = v_screen - 0.5;
      col *= 1.0 - dot(v, v) * 0.55;
      col += (hash(v_screen * u_res + fract(t) * 91.0) - 0.5) * 0.018;
      gl_FragColor = vec4(col, 1.0);
    }`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "a_pos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const U = {};
  for (const name of ["u_img", "u_bolt", "u_res", "u_imgRes", "u_time", "u_flash", "u_flashPos", "u_mouse"]) {
    U[name] = gl.getUniformLocation(prog, name);
  }

  function makeTexture(unit) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  const imgTex = makeTexture(0);
  const boltTex = makeTexture(1);
  gl.uniform1i(U.u_img, 0);
  gl.uniform1i(U.u_bolt, 1);

  // ------------------------------------------------------------ молнии
  const boltCanvas = document.createElement("canvas");
  const bctx = boltCanvas.getContext("2d");

  function boltPath(x0, y0, x1, y1, spread, depth, out) {
    // деление отрезка пополам со смещением — ломаная молнии
    if (depth === 0) { out.push([x1, y1]); return; }
    const mx = (x0 + x1) / 2 + (Math.random() - 0.5) * spread;
    const my = (y0 + y1) / 2 + (Math.random() - 0.5) * spread * 0.25;
    boltPath(x0, y0, mx, my, spread / 2, depth - 1, out);
    boltPath(mx, my, x1, y1, spread / 2, depth - 1, out);
  }

  function strokeBolt(points, width, alpha) {
    bctx.beginPath();
    bctx.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points) bctx.lineTo(x, y);
    bctx.lineWidth = width;
    bctx.globalAlpha = alpha;
    bctx.stroke();
  }

  function drawBolt(xFrac) {
    const w = boltCanvas.width, h = boltCanvas.height;
    bctx.clearRect(0, 0, w, h);
    bctx.lineCap = "round";
    bctx.lineJoin = "round";
    const x0 = xFrac * w, y0 = -10;
    const x1 = x0 + (Math.random() - 0.5) * w * 0.25, y1 = h * (0.45 + Math.random() * 0.12);
    const main = [[x0, y0]];
    boltPath(x0, y0, x1, y1, h * 0.35, 7, main);

    const branches = [];
    for (let i = 0; i < 4; i++) {
      const start = main[Math.floor(main.length * (0.15 + Math.random() * 0.5))];
      const len = h * (0.08 + Math.random() * 0.16);
      const ang = Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const pts = [start];
      boltPath(start[0], start[1], start[0] + Math.cos(ang) * len, start[1] + Math.sin(ang) * len, len * 0.5, 5, pts);
      branches.push(pts);
    }
    // текстура: в каналах — цвет, переход в WebGL делает маскирование
    bctx.shadowColor = "rgba(190, 170, 255, 1)";
    bctx.strokeStyle = "rgba(200, 185, 255, 1)";
    bctx.shadowBlur = 40;
    strokeBolt(main, 10, 0.35);
    for (const b of branches) strokeBolt(b, 5, 0.22);
    bctx.shadowBlur = 12;
    bctx.strokeStyle = "rgba(255, 255, 255, 1)";
    strokeBolt(main, 2.2, 1);
    for (const b of branches) strokeBolt(b, 1.1, 0.75);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, boltTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, boltCanvas);
  }

  const storm = { next: 2.5, start: -10, pattern: [], pos: [0.5, 0.8], sheet: false };

  function scheduleStrike(now) {
    const sheet = Math.random() < 0.3;                         // иногда — далёкая зарница без разряда
    const x = 0.12 + Math.random() * 0.76;
    if (!sheet) drawBolt(x);
    storm.sheet = sheet;
    storm.start = now;
    storm.pos = [x, 0.85];
    // вспышки: [время от начала, яркость]
    storm.pattern = sheet
      ? [[0, 0], [0.08, 0.35], [0.25, 0.1], [0.4, 0.25], [1.1, 0]]
      : [[0, 0], [0.04, 1], [0.12, 0.25], [0.2, 0.85], [0.32, 0.15], [0.42, 0.55], [1.3, 0]];
    storm.next = now + 4 + Math.random() * 7;
  }

  function flashAt(now) {
    const p = storm.pattern;
    const dt = now - storm.start;
    if (!p.length || dt < 0 || dt > p[p.length - 1][0]) return 0;
    for (let i = 1; i < p.length; i++) {
      if (dt <= p[i][0]) {
        const k = (dt - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
        return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k;
      }
    }
    return 0;
  }

  // ------------------------------------------------------------ лепестки
  const fx = fxCanvas.getContext("2d");
  const petals = [];

  function resetPetal(p, anywhere) {
    p.x = anywhere ? Math.random() : -0.05 - Math.random() * 0.2;
    p.y = Math.random() * 0.8;
    p.vx = 0.012 + Math.random() * 0.02;
    p.vy = 0.006 + Math.random() * 0.012;
    p.size = 2 + Math.random() * 3.5;
    p.rot = Math.random() * Math.PI;
    p.spin = (Math.random() - 0.5) * 2;
    p.phase = Math.random() * 10;
    p.alpha = 0.35 + Math.random() * 0.45;
    return p;
  }

  function drawPetals(dt, t, flash) {
    const w = fxCanvas.width, h = fxCanvas.height, dpr = w / fxCanvas.clientWidth;
    fx.clearRect(0, 0, w, h);
    for (const p of petals) {
      p.x += (p.vx + Math.sin(t * 0.8 + p.phase) * 0.006) * dt;
      p.y += (p.vy + Math.cos(t * 1.1 + p.phase) * 0.004) * dt;
      p.rot += p.spin * dt;
      if (p.x > 1.05 || p.y > 1.05) resetPetal(p, false);
      fx.save();
      fx.translate(p.x * w, p.y * h);
      fx.rotate(p.rot);
      fx.globalAlpha = Math.min(1, p.alpha * (1 + flash * 0.8));
      fx.fillStyle = "#e4d8fb";
      fx.beginPath();
      fx.ellipse(0, 0, p.size * dpr, p.size * 0.45 * dpr * Math.abs(Math.cos(t * 2 + p.phase)) + 0.6 * dpr, 0, 0, Math.PI * 2);
      fx.fill();
      fx.restore();
    }
  }

  // ------------------------------------------------------------ цикл
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener("pointermove", (e) => {
    mouse.tx = (e.clientX / window.innerWidth - 0.5) * 2;
    mouse.ty = (e.clientY / window.innerHeight - 0.5) * -2;
  });

  function resize() {
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    glCanvas.width = w; glCanvas.height = h;
    fxCanvas.width = w; fxCanvas.height = h;
    boltCanvas.width = Math.max(1, Math.round(w / 2));
    boltCanvas.height = Math.max(1, Math.round(h / 2));
    gl.viewport(0, 0, w, h);
    gl.uniform2f(U.u_res, w, h);
    const count = Math.round(Math.min(46, (window.innerWidth * window.innerHeight) / 32000));
    petals.length = 0;
    for (let i = 0; i < count; i++) petals.push(resetPetal({}, true));
    drawBolt(0.5);
    storm.pattern = [];
  }

  let running = !reduceMotion;
  let last = performance.now() / 1000;
  let ready = false;

  function frame(nowMs) {
    if (!ready) return;
    const now = nowMs / 1000;
    const dt = Math.min(0.05, now - last);
    last = now;

    if (running && now > storm.next) scheduleStrike(now);
    const flash = running ? flashAt(now) : 0;
    mouse.x += (mouse.tx - mouse.x) * 0.04;
    mouse.y += (mouse.ty - mouse.y) * 0.04;

    gl.uniform1f(U.u_time, running ? now : 0);
    gl.uniform1f(U.u_flash, flash);
    gl.uniform2f(U.u_flashPos, storm.pos[0], storm.pos[1]);
    gl.uniform2f(U.u_mouse, mouse.x, mouse.y);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (running) drawPetals(dt, now, flash);
    if (running) requestAnimationFrame(frame);
  }

  function start() {
    last = performance.now() / 1000;
    requestAnimationFrame(frame);
  }

  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, imgTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.uniform2f(U.u_imgRes, img.naturalWidth, img.naturalHeight);
    resize();
    ready = true;
    root.classList.add("is-live");
    storm.next = performance.now() / 1000 + 1.5;
    start();
  };
  img.src = IMAGE_URL;

  window.addEventListener("resize", () => {
    if (!ready) return;
    resize();
    if (!running) start();                // перерисовать статичный кадр
  });

  // кнопка «Анимация фона» в шапке
  window.toggleBackground = function (on) {
    running = on;
    if (!on) fx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
    if (ready) start();
    return running;
  };
  window.backgroundRunning = () => running;
})();
