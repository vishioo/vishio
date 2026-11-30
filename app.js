// Логика сайта: вкладки, портфолио с исходниками, загрузка файлов, режим владельца.
(function () {
  "use strict";

  // ------------------------------------------------------------ адреса
  const API_BASE = (() => {
    const base = window.__API_BASE__;
    if (base && !base.startsWith("__")) return base.replace(/\/$/, "");
    if (["localhost", "127.0.0.1"].includes(location.hostname) && location.port !== "5000") return "http://localhost:5000";
    return "";
  })();

  // "works/..." лежит рядом с сайтом, "api/..." — на сервере
  function resolve(url) {
    if (!url.startsWith("api/")) return url.startsWith("./") ? url : `./${url}`;
    return API_BASE ? `${API_BASE}/${url}` : url;
  }

  // ------------------------------------------------------------ состояние
  const state = {
    token: "",            // токен владельца живёт только в памяти вкладки
    works: [],
    picked: [],
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === false || value == null) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat()) {
      if (child != null) node.append(child.nodeType ? child : document.createTextNode(child));
    }
    return node;
  }

  function svg(path, size = 16) {
    const wrap = document.createElement("span");
    wrap.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    return wrap.firstChild;
  }

  const ICON = {
    chev: '<path d="m6 9 6 6 6-6"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    download: '<path d="M12 4v12m0 0-5-5m5 5 5-5"/><path d="M4 20h16"/>',
    expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
    file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  };

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
    return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
  }

  function formatDate(iso) {
    return new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  let toastTimer = 0;
  function toast(text) {
    const node = $("#toast");
    node.textContent = text;
    node.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove("is-on"), 2400);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = el("textarea", { style: "position:fixed;opacity:0" });
      area.value = text;
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  }

  // ------------------------------------------------------------ запросы
  function authHeaders() {
    return state.token ? { Authorization: `Bearer ${state.token}` } : {};
  }

  async function api(path, options = {}) {
    const res = await fetch(resolve(path), {
      ...options,
      headers: { ...authHeaders(), ...(options.json ? { "Content-Type": "application/json" } : {}), ...options.headers },
      body: options.json ? JSON.stringify(options.json) : options.body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
    return data;
  }

  // XHR нужен ради прогресса загрузки
  function upload(path, formData, bar) {
    return new Promise((resolvePromise, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", resolve(path));
      for (const [k, v] of Object.entries(authHeaders())) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) bar.style.width = `${(e.loaded / e.total) * 100}%`;
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch { /* пустой ответ */ }
        if (xhr.status >= 200 && xhr.status < 300) resolvePromise(data);
        else reject(new Error(data.error || `Ошибка ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error("Сервер недоступен"));
      xhr.send(formData);
    });
  }

  function withToken(url) {
    return state.token ? `${url}${url.includes("?") ? "&" : "?"}t=${state.token}` : url;
  }

  // ------------------------------------------------------------ вкладки
  function go(view) {
    for (const tab of $$(".tab")) tab.classList.toggle("is-active", tab.dataset.go === view);
    for (const section of $$(".view")) section.classList.toggle("is-active", section.id === `view-${view}`);
    document.body.classList.toggle("on-home", view === "home");
    window.scrollTo({ top: 0, behavior: "instant" });
    if (view === "files") loadUploads();
  }

  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-go]");
    if (target) go(target.dataset.go);
  });

  // ------------------------------------------------------------ портфолио
  const LANGS = { py: "python", js: "javascript", mjs: "javascript", ts: "typescript", html: "xml", htm: "xml",
    css: "css", json: "json", md: "markdown", c: "c", cpp: "cpp", h: "cpp", cs: "csharp", java: "java",
    go: "go", rs: "rust", lua: "lua", sh: "bash", yml: "yaml", yaml: "yaml", xml: "xml", svg: "xml", glsl: "glsl" };

  const extOf = (name) => (name.split(".").pop() || "").toLowerCase();
  const isImage = (name) => ["png", "jpg", "jpeg", "gif", "webp"].includes(extOf(name));

  const codeCache = new Map();
  async function fetchText(url) {
    if (!codeCache.has(url)) {
      codeCache.set(url, fetch(resolve(url)).then((r) => {
        if (!r.ok) throw new Error(`Файл не найден (${r.status})`);
        return r.text();
      }));
    }
    try {
      return await codeCache.get(url);
    } catch (err) {
      codeCache.delete(url);
      throw err;
    }
  }

  function renderWorks() {
    const grid = $("#works");
    grid.replaceChildren();
    $("#works-count").textContent = String(state.works.length);
    $("#works-word").textContent = plural(state.works.length, "работа", "работы", "работ");
    if (!state.works.length) {
      grid.append(el("p", { class: "empty", text: "Работ пока нет." }));
      return;
    }
    for (const work of state.works) grid.append(workCard(work));
  }

  function workMedia(work) {
    const box = el("div", { class: "work__media" });
    box.append(el("span", { class: "work__badge", text: work.kind === "site" ? "Сайт" : "Анимация" }));

    if (work.kind === "site") {
      // виджет: HTML работы в песочнице, без доступа к нашему сайту
      const frame = el("iframe", { title: work.title, sandbox: "allow-scripts", loading: "lazy", "data-testid": `frame-work-${work.id}` });
      fetchText(work.media).then((html) => { frame.srcdoc = html; }).catch(() => { frame.srcdoc = "<p>Не удалось загрузить сайт</p>"; });
      box.append(frame);
      box.append(el("a", { class: "icon-btn work__expand", href: resolve(work.media), title: "Открыть исходный HTML", target: "_blank", rel: "noopener" }, svg(ICON.expand)));
      return box;
    }

    // На GitHub Pages показываем GIF напрямую: без отложенной подмены
    // постера через IntersectionObserver, которая могла оставлять чёрный блок.
    const img = el("img", {
      src: resolve(work.media),
      alt: work.title,
      loading: "lazy",
      decoding: "async",
      "data-testid": `img-work-${work.id}`,
    });
    if (work.poster) {
      img.addEventListener("error", () => {
        if (img.dataset.fallbackUsed) return;
        img.dataset.fallbackUsed = "1";
        img.src = resolve(work.poster);
      });
    }
    box.append(img);
    box.append(el("a", { class: "icon-btn work__expand", href: resolve(work.media), target: "_blank", rel: "noopener", title: "Открыть GIF целиком" }, svg(ICON.expand)));
    return box;
  }

  function workCard(work) {
    const card = el("article", { class: "work panel", "data-testid": `card-work-${work.id}` });
    card.append(workMedia(work));

    const body = el("div", { class: "work__body" },
      el("h3", { class: "work__title", text: work.title }),
      work.description ? el("p", { class: "work__desc", text: work.description }) : null,
      work.tags && work.tags.length ? el("div", { class: "tags" }, work.tags.map((t) => el("span", { class: "tag", text: t }))) : null,
    );
    card.append(body);

    if (state.token) {
      card.append(el("div", { class: "work__actions" },
        el("button", { class: "btn btn--danger btn--small", "data-testid": `button-delete-${work.id}`, onclick: () => deleteWork(work) }, svg(ICON.trash, 14), "Удалить"),
      ));
    }

    const files = [...(work.files || [])];
    if (work.kind === "site" && !files.some((f) => f.url === work.media)) {
      files.unshift({ name: decodeURIComponent(work.media.split("/").pop()), url: work.media, text: true });
    }
    if (files.length) card.append(codeBlock(files, work.id));
    return card;
  }

  function codeBlock(files, id) {
    const block = el("div", { class: "code" });
    const view = el("div", { class: "code__view" });
    const tabs = el("div", { class: "code__files" });
    const copyBtn = el("button", { class: "btn btn--ghost btn--small", title: "Скопировать код" }, svg(ICON.copy, 14), "Копировать");
    const downloadLink = el("a", { class: "btn btn--ghost btn--small", title: "Скачать файл" }, svg(ICON.download, 14), "Скачать");
    let current = null;
    let loaded = false;

    async function show(file) {
      current = file;
      for (const t of $$(".file-tab", tabs)) t.classList.toggle("is-active", t.dataset.name === file.name);
      downloadLink.href = resolve(file.url);
      downloadLink.setAttribute("download", file.name);
      copyBtn.hidden = !file.text;

      if (!file.text) {
        view.replaceChildren(el("div", { class: "code__binary" },
          el("p", { text: `${file.name} — не текстовый файл, его можно скачать.` }),
          isImage(file.name) ? el("img", { src: resolve(file.url), alt: file.name, loading: "lazy" }) : null,
        ));
        return;
      }

      view.replaceChildren(el("div", { class: "code__binary", text: "Загружаю код…" }));
      try {
        const text = await fetchText(file.url);
        if (current !== file) return;
        const code = el("code", { class: `language-${LANGS[extOf(file.name)] || "plaintext"}` });
        code.textContent = text;
        if (window.hljs && text.length < 400000) window.hljs.highlightElement(code);
        view.replaceChildren(el("pre", {}, code));
      } catch (err) {
        view.replaceChildren(el("div", { class: "code__binary", text: err.message }));
      }
    }

    for (const file of files) {
      tabs.append(el("button", { class: "file-tab", "data-name": file.name, onclick: () => show(file) }, file.name));
    }

    copyBtn.addEventListener("click", async () => {
      if (!current || !current.text) return;
      await copyText(await fetchText(current.url));
      toast("Код скопирован");
    });

    const toggle = el("button", { class: "code__toggle", "aria-expanded": "false", "data-testid": `button-code-${id}` },
      el("span", {}, svg(ICON.file, 14), ` Исходный код · ${files.length} ${plural(files.length, "файл", "файла", "файлов")}`),
      svg(ICON.chev, 16),
    );
    toggle.lastChild.classList.add("chev");
    toggle.addEventListener("click", () => {
      const open = block.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(open));
      if (open && !loaded) {             // код загружаем только при первом раскрытии
        loaded = true;
        show(files.find((f) => f.text) || files[0]);
      }
    });

    block.append(toggle, el("div", { class: "code__panel" },
      el("div", { class: "code__bar" }, tabs, el("div", { class: "code__tools" }, copyBtn, downloadLink)),
      view,
    ));
    return block;
  }

  function plural(n, one, few, many) {
    const mod10 = n % 10, mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  // GitHub Pages — статический хостинг: API-сервера здесь нет, поэтому
  // портфолио собирается прямо из файлов репозитория.
  const STATIC_WORKS = [
    { id: "banknote-ultra", kind: "animation", title: "Банкнота ULTRA", description: "Сцена на 52 секунды из символов: купюра проявляется световой волной, камера наезжает на портрет, купюра переворачивается, начинается дождь из купюр.", tags: ["Python", "pygame", "numpy"], media: "banknote.gif", poster: "banknote_poster.jpg", files: [{ name: "banknote_ultra.py.txt", url: "banknote_ultra.py.txt", text: true }, { name: "dollar.png", url: "dollar.png" }] },
    { id: "red-eye", kind: "animation", title: "Красный глаз", description: "Глаз из символов со свечением и искрами. Следит за курсором, по клику пульсирует зрачок.", tags: ["Python", "pygame", "numpy"], media: "eye.gif", poster: "eye_poster.jpg", files: [{ name: "eye.py.txt", url: "eye.py.txt", text: true }] },
    { id: "tokyo", kind: "animation", title: "Токио", description: "Анимация из символов с неоновым настроением.", tags: ["Python", "ASCII", "animation"], media: "tokyo.gif", poster: "tokyo_poster.jpg", files: [{ name: "tokyo.py.txt", url: "tokyo.py.txt", text: true }] },
    { id: "flower", kind: "animation", title: "Цветок", description: "Анимированная композиция из символов.", tags: ["Python", "ASCII", "animation"], media: "flower.gif", poster: "flower_poster.jpg", files: [{ name: "flower.py.txt", url: "flower.py.txt", text: true }] },
  ];

  async function loadWorks() {
    const grid = $("#works");
    grid.replaceChildren(...Array.from({ length: 4 }, () => el("div", { class: "skeleton" })));
    if (!API_BASE) {
      state.works = STATIC_WORKS;
      renderWorks();
      return;
    }
    try {
      state.works = await api("api/works");
      renderWorks();
    } catch (err) {
      state.works = STATIC_WORKS;
      renderWorks();
    }
  }

  async function deleteWork(work) {
    const ok = await confirmDialog(`Удалить работу «${work.title}»?`);
    if (!ok) return;
    try {
      await api(`api/works/${encodeURIComponent(work.id)}`, { method: "DELETE" });
      state.works = state.works.filter((w) => w.id !== work.id);
      renderWorks();
      toast("Работа удалена");
    } catch (err) {
      toast(err.message);
    }
  }

  // ------------------------------------------------------------ диалоги
  for (const btn of $$("[data-close]")) btn.addEventListener("click", () => btn.closest("dialog").close());

  function confirmDialog(text) {
    return new Promise((done) => {
      const dialog = el("dialog", { class: "modal" },
        el("div", { class: "modal__body" },
          el("h3", { text }),
          el("div", { class: "modal__actions" },
            el("button", { class: "btn btn--ghost", onclick: () => dialog.close("no") }, "Отмена"),
            el("button", { class: "btn btn--danger", "data-testid": "button-confirm", onclick: () => dialog.close("yes") }, "Удалить"),
          ),
        ),
      );
      dialog.addEventListener("close", () => { done(dialog.returnValue === "yes"); dialog.remove(); });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  // ------------------------------------------------------------ владелец
  function setAdmin(token) {
    state.token = token;
    const on = Boolean(token);
    $("#admin-bar").hidden = !on;
    $("#btn-add-work").hidden = !on;
    $("#inbox-admin").hidden = !on;
    $("#btn-owner").hidden = on;
    document.body.classList.toggle("is-admin", on);
    renderWorks();
    if (on) loadInbox();
  }

  $("#btn-owner").addEventListener("click", () => {
    $("#login-error").textContent = "";
    $("#login-form").reset();
    $("#login-modal").showModal();
  });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = e.target.password.value;
    try {
      const { token } = await api("api/admin/login", { method: "POST", json: { password } });
      $("#login-modal").close();
      setAdmin(token);
      toast("Ты вошёл как владелец");
    } catch (err) {
      $("#login-error").textContent = err.message;
    }
  });

  $("#btn-logout").addEventListener("click", async () => {
    await api("api/admin/logout", { method: "POST" }).catch(() => {});
    setAdmin("");
    toast("Ты вышел");
  });

  $("#btn-password").addEventListener("click", () => {
    $("#password-error").textContent = "";
    $("#password-form").reset();
    $("#password-modal").showModal();
  });

  $("#password-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      const { token } = await api("api/admin/password", { method: "POST", json: { current: form.current.value, next: form.next.value } });
      state.token = token;
      $("#password-modal").close();
      toast("Пароль изменён");
    } catch (err) {
      $("#password-error").textContent = err.message;
    }
  });

  // --- добавление работы
  const workForm = $("#work-form");

  function syncKind() {
    const site = workForm.kind.value === "site";
    $("#media-label").textContent = site ? "Сайт: один HTML-файл (CSS и JS внутри)" : "Превью: GIF-файл анимации";
    workForm.media.accept = site ? ".html,.htm,text/html" : ".gif,image/gif";
    workForm.media.value = "";
  }
  for (const radio of $$('input[name="kind"]', workForm)) radio.addEventListener("change", syncKind);

  $("#btn-add-work").addEventListener("click", () => {
    workForm.reset();
    syncKind();
    $("#work-error").textContent = "";
    $("#work-progress").hidden = true;
    $("#work-modal").showModal();
  });

  workForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const media = workForm.media.files[0];
    const site = workForm.kind.value === "site";
    if (media && !(site ? /\.html?$/i : /\.gif$/i).test(media.name)) {
      $("#work-error").textContent = site ? "Для сайта нужен .html файл" : "Для анимации нужен .gif файл";
      return;
    }
    const bar = $("#work-progress .progress__bar");
    const submit = $('[type="submit"]', workForm);
    $("#work-error").textContent = "";
    $("#work-progress").hidden = false;
    bar.style.width = "0%";
    submit.disabled = true;
    try {
      const work = await upload("api/works", new FormData(workForm), bar);
      state.works.unshift(work);
      renderWorks();
      $("#work-modal").close();
      toast("Работа опубликована");
    } catch (err) {
      $("#work-error").textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });

  // ------------------------------------------------------------ файлы посетителей
  const drop = $("#drop");
  const input = $("#upload-input");
  const MAX_FILES = 10, MAX_SIZE = 50 * 1024 * 1024;

  function addFiles(list) {
    for (const file of list) {
      if (state.picked.length >= MAX_FILES) { toast("Не больше 10 файлов"); break; }
      if (file.size > MAX_SIZE) { toast(`${file.name}: больше 50 МБ`); continue; }
      state.picked.push(file);
    }
    renderPicked();
  }

  function renderPicked() {
    $("#picked").replaceChildren(...state.picked.map((file, i) => el("li", {},
      el("span", { text: file.name }),
      el("span", {}, formatSize(file.size), " ",
        el("button", { class: "link-btn", type: "button", title: "Убрать", onclick: () => { state.picked.splice(i, 1); renderPicked(); } }, "×")),
    )));
  }

  input.addEventListener("change", () => { addFiles(input.files); input.value = ""; });
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add("is-over"); });
  }
  for (const type of ["dragleave", "drop"]) {
    drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.remove("is-over"); });
  }
  drop.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

  $("#upload-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.picked.length) { toast("Сначала выбери файлы"); return; }
    const form = e.target;
    const data = new FormData();
    for (const file of state.picked) data.append("files", file);
    data.append("name", form.name.value);
    data.append("message", form.message.value);

    const bar = $("#progress .progress__bar");
    const submit = $('[type="submit"]', form);
    $("#progress").hidden = false;
    bar.style.width = "0%";
    submit.disabled = true;
    try {
      await upload("api/inbox", data, bar);
      state.picked = [];
      renderPicked();
      form.reset();
      toast("Файлы отправлены");
      loadUploads();
      if (state.token) loadInbox();
    } catch (err) {
      toast(err.message);
    } finally {
      submit.disabled = false;
      setTimeout(() => { $("#progress").hidden = true; }, 600);
    }
  });

  function uploadItem(entry, admin) {
    const fileUrl = (f) => withToken(resolve(`api/inbox/${entry.id}/${encodeURIComponent(f.name)}`));
    return el("div", { class: "list__item panel", "data-testid": `item-upload-${entry.id}` },
      el("div", { class: "list__head" },
        el("b", { text: entry.name || "Без имени" }),
        el("span", {}, formatDate(entry.created),
          admin ? el("button", { class: "link-btn", title: "Удалить", onclick: () => deleteInbox(entry) }, " · удалить") : null),
      ),
      entry.message ? el("p", { class: "list__msg", text: entry.message }) : null,
      el("div", { class: "list__files" }, entry.files.map((f) =>
        el("a", { class: "list__file", href: fileUrl(f), download: f.name }, svg(ICON.download, 13), f.name, el("small", { text: formatSize(f.size) })),
      )),
    );
  }

  async function loadUploads() {
    const box = $("#my-uploads");
    try {
      const items = await api("api/inbox/mine");
      box.replaceChildren(...(items.length ? items.map((x) => uploadItem(x, false)) : [el("p", { class: "empty", text: "Ты ещё ничего не отправлял." })]));
    } catch (err) {
      box.replaceChildren(el("p", { class: "empty", text: err.message }));
    }
  }

  async function loadInbox() {
    const box = $("#inbox");
    try {
      const items = await api("api/inbox");
      box.replaceChildren(...(items.length ? items.map((x) => uploadItem(x, true)) : [el("p", { class: "empty", text: "Входящих файлов нет." })]));
    } catch (err) {
      box.replaceChildren(el("p", { class: "empty", text: err.message }));
    }
  }

  async function deleteInbox(entry) {
    if (!(await confirmDialog("Удалить эту загрузку?"))) return;
    try {
      await api(`api/inbox/${entry.id}`, { method: "DELETE" });
      loadInbox();
      loadUploads();
    } catch (err) {
      toast(err.message);
    }
  }

  // ------------------------------------------------------------ связь и фон
  $("#copy-discord").addEventListener("click", async () => {
    await copyText("vishio_psycho");
    toast("Ник vishio_psycho скопирован");
  });

  const bgToggle = $("#bg-toggle");
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) bgToggle.setAttribute("aria-pressed", "false");
  bgToggle.addEventListener("click", () => {
    const on = bgToggle.getAttribute("aria-pressed") !== "true";
    bgToggle.setAttribute("aria-pressed", String(on));
    if (window.toggleBackground) window.toggleBackground(on);
  });

  // ------------------------------------------------------------ старт
  document.body.classList.add("on-home");
  loadWorks();
})();
