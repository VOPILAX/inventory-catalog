(() => {
  "use strict";

  const LIMIT = 1000;
  const DB_NAME = "inventory-catalog";
  const DB_VERSION = 1;
  const $ = (selector) => document.querySelector(selector);
  const catalogElement = $("#catalog");
  const statusElement = $("#status");
  let db;
  let products = [];
  let editingBarcode = null;
  let draftPhoto = "";
  let cameraStream = null;
  let cameraTarget = null;
  let statusTimer;

  const openDatabase = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("products", { keyPath: "barcode" });
      store.createIndex("code", "code", { unique: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local storage."));
  });

  const transaction = (mode, action) => new Promise((resolve, reject) => {
    const tx = db.transaction("products", mode);
    const store = tx.objectStore("products");
    let result;
    try { result = action(store); } catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error("The catalog could not be updated."));
    tx.onabort = () => reject(tx.error || new Error("The catalog update was cancelled."));
  });

  const refreshProducts = async () => {
    products = await new Promise((resolve, reject) => {
      const request = db.transaction("products", "readonly").objectStore("products").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not read the catalog."));
    });
    render();
  };

  const showStatus = (message, isError = false, target = statusElement) => {
    target.textContent = message;
    target.classList.toggle("error", isError);
    if (target === statusElement) {
      clearTimeout(statusTimer);
      if (message) statusTimer = setTimeout(() => { target.textContent = ""; target.classList.remove("error"); }, 5000);
    }
  };

  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));

  const render = () => {
    const query = $("#search-input").value.trim().toLocaleLowerCase();
    const sort = $("#sort-select").value;
    const visible = products.filter((product) =>
      product.name.toLocaleLowerCase().includes(query) || product.barcode.toLocaleLowerCase().includes(query)
    );
    visible.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) :
      sort === "code" ? a.code.localeCompare(b.code) : (b.createdAt || 0) - (a.createdAt || 0));
    $("#item-count").textContent = `${products.length.toLocaleString()} / ${LIMIT.toLocaleString()}`;
    $("#add-button").disabled = products.length >= LIMIT;
    $("#catalog").innerHTML = visible.map((product) => `
      <article class="product-card">
        <button class="product-image" type="button" data-edit="${escapeHtml(product.barcode)}" aria-label="Edit ${escapeHtml(product.name)}">
          ${product.photo ? `<img src="${product.photo}" alt="">` : '<span class="image-placeholder" aria-hidden="true">▧</span>'}
        </button>
        <div class="product-info">
          <div class="product-main">
            <span class="product-name" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</span>
            <span class="product-barcode">${escapeHtml(product.barcode)}</span>
          </div>
          <div class="product-meta">
            ${product.quantity > 0 ? `<span class="quantity">×${Number(product.quantity)}</span>` : ""}
            <details class="card-menu">
              <summary aria-label="Product actions">···</summary>
              <div class="menu-items">
                <button type="button" data-edit="${escapeHtml(product.barcode)}">Edit</button>
                <button type="button" data-quantity="-1" data-barcode="${escapeHtml(product.barcode)}">− 1 stock</button>
                <button type="button" data-quantity="1" data-barcode="${escapeHtml(product.barcode)}">＋ 1 stock</button>
                <button type="button" data-delete="${escapeHtml(product.barcode)}">Delete</button>
              </div>
            </details>
          </div>
        </div>
      </article>`).join("");
    const empty = $("#empty-state");
    empty.hidden = visible.length > 0;
    $("#empty-title").textContent = products.length === 0 ? "Your catalog starts here." : "No products found.";
    $("#empty-copy").textContent = products.length === 0
      ? "Add your first product by scanning its barcode or entering it manually."
      : "Try another name or barcode.";
    empty.querySelector("[data-open-add]").hidden = products.length > 0;
  };

  const nextCode = () => {
    const used = new Set(products.map((product) => product.code));
    for (let number = 1; number <= LIMIT; number += 1) {
      const code = `PRD-${String(number).padStart(4, "0")}`;
      if (!used.has(code)) return code;
    }
    return "";
  };

  const compressImage = async (blob) => {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d", { alpha: false }).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.75);
  };

  const readFileImage = async (file) => {
    if (!file || !file.type.startsWith("image/")) throw new Error("Choose a valid image file.");
    return compressImage(file);
  };

  const closeCamera = () => {
    if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    if (cameraTarget) {
      cameraTarget.video.srcObject = null;
      cameraTarget.panel.hidden = true;
    }
    cameraTarget = null;
  };

  const startCamera = async (video, panel, onBarcode) => {
    closeCamera();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access requires HTTPS or localhost and a supported browser.");
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    cameraTarget = { video, panel };
    video.srcObject = cameraStream;
    panel.hidden = false;
    await video.play();
    if (onBarcode && "BarcodeDetector" in window) {
      let active = true;
      const detector = new BarcodeDetector();
      const scan = async () => {
        if (!active || !cameraStream) return;
        try {
          const codes = await detector.detect(video);
          if (codes.length) {
            active = false;
            const barcode = codes[0].rawValue;
            const existing = products.find((product) => product.barcode === barcode);
            closeCamera();
            if (existing) {
              openProductDialog(existing);
              showStatus(`Existing product found: ${existing.name}.`);
            } else {
              $("#barcode-input").value = barcode;
              await checkBarcode();
              showStatus(`Barcode scanned: ${barcode}`);
            }
          }
        } catch { /* Continue scanning; manual barcode entry remains available. */ }
        if (active) requestAnimationFrame(scan);
      };
      scan();
    }
  };

  const setDraftPhoto = (data) => {
    draftPhoto = data;
    $("#photo-preview").innerHTML = data ? `<img src="${data}" alt="Product photo preview">` : "<span>No photo yet</span>";
    $("#remove-photo").hidden = !data;
  };

  const openProductDialog = (product = null) => {
    closeCamera();
    editingBarcode = product?.barcode || null;
    draftPhoto = product?.photo || "";
    $("#product-form").reset();
    $("#product-dialog-title").textContent = product ? "Edit product" : "Add product";
    $("#barcode-input").value = product?.barcode || "";
    $("#name-input").value = product?.name || "";
    $("#code-input").value = product?.code || nextCode();
    $("#quantity-input").value = product?.quantity ?? 0;
    $("#barcode-input").readOnly = false;
    $("#duplicate-notice").hidden = true;
    $("#save-button").textContent = product ? "Save changes" : "Save product";
    setDraftPhoto(draftPhoto);
    if (!$("#product-dialog").open) $("#product-dialog").showModal();
    if (!product) $("#barcode-input").focus();
  };

  const checkBarcode = async () => {
    const value = $("#barcode-input").value.trim();
    const existing = products.find((product) => product.barcode === value && product.barcode !== editingBarcode);
    const notice = $("#duplicate-notice");
    if (existing) {
      notice.innerHTML = `This barcode belongs to <strong>${escapeHtml(existing.name)}</strong>. <button type="button" data-open-existing="${escapeHtml(existing.barcode)}">Open existing product</button>`;
      notice.hidden = false;
      return existing;
    }
    notice.hidden = true;
    return null;
  };

  const saveProduct = async (event) => {
    event.preventDefault();
    const barcode = $("#barcode-input").value.trim();
    const name = $("#name-input").value.trim();
    const quantity = Number($("#quantity-input").value);
    if (!barcode || !name) return showStatus("Enter a barcode and product name.", true);
    const duplicate = await checkBarcode();
    if (duplicate) return showStatus("That barcode is already in your catalog. Open the existing product to update it.", true);
    if (!editingBarcode && products.length >= LIMIT) return showStatus("Your catalog is full (1,000 products). Export a backup before removing items.", true);
    const code = editingBarcode ? products.find((p) => p.barcode === editingBarcode)?.code : nextCode();
    if (!code) return showStatus("No product codes are available.", true);
    const updated = {
      barcode, name, code, photo: draftPhoto, quantity: Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0,
      createdAt: editingBarcode ? products.find((p) => p.barcode === editingBarcode)?.createdAt || Date.now() : Date.now()
    };
    try {
      await transaction("readwrite", (store) => {
        if (editingBarcode && editingBarcode !== barcode) store.delete(editingBarcode);
        store.put(updated);
      });
      closeCamera();
      $("#product-dialog").close();
      await refreshProducts();
      showStatus(editingBarcode ? "Product updated." : "Product added.");
    } catch (error) { showStatus(`Could not save product: ${error.message}`, true); }
  };

  const capturePhoto = async (video) => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d", { alpha: false }).drawImage(video, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("Could not capture the photo.");
    return compressImage(blob);
  };

  const histogram = async (source) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, 64, 64);
    const data = context.getImageData(0, 0, 64, 64).data;
    const bins = new Float32Array(64);
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] < 128) continue;
      const bin = ((data[index] >> 6) << 4) | ((data[index + 1] >> 6) << 2) | (data[index + 2] >> 6);
      bins[bin] += 1;
    }
    const norm = Math.sqrt(bins.reduce((sum, value) => sum + value * value, 0)) || 1;
    return bins.map((value) => value / norm);
  };

  const findMatches = async (source) => {
    const preview = $("#photo-search-preview");
    preview.innerHTML = `<img src="${source}" alt="Search photo"><span>Comparing with your catalog…</span>`;
    preview.hidden = false;
    const sourceHistogram = await histogram(source);
    const matches = [];
    for (const product of products) {
      if (!product.photo) continue;
      const candidate = await histogram(product.photo);
      const score = sourceHistogram.reduce((sum, value, index) => sum + value * candidate[index], 0);
      matches.push({ product, score });
    }
    matches.sort((a, b) => b.score - a.score);
    const list = $("#match-list");
    if (!matches.length) {
      list.innerHTML = '<p class="dialog-copy">No product photos are available to compare yet.</p>';
      return;
    }
    list.innerHTML = matches.slice(0, 8).map(({ product, score }) => `
      <button class="match-card" type="button" data-edit="${escapeHtml(product.barcode)}">
        ${product.photo ? `<img src="${product.photo}" alt="">` : '<span class="match-no-image">▧</span>'}
        <span class="match-details"><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.barcode)}</span></span>
        <span class="match-score">${Math.round(score * 100)}% match</span>
      </button>`).join("");
  };

  const csvEscape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const download = (filename, content, type) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const parseCsv = (text) => {
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (char === '"' && quoted && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === "," && !quoted) { row.push(cell); cell = ""; }
      else if ((char === "\n" || char === "\r") && !quoted) {
        if (char === "\r" && text[i + 1] === "\n") i += 1;
        row.push(cell); if (row.some(Boolean)) rows.push(row);
        row = []; cell = "";
      } else cell += char;
    }
    row.push(cell);
    if (row.some(Boolean)) rows.push(row);
    if (!rows.length) return [];
    const headers = rows.shift().map((header) => header.trim().toLowerCase());
    return rows.map((values) => Object.fromEntries(headers.map((header, i) => [header, values[i] || ""])));
  };

  const importRecords = async (records) => {
    if (!Array.isArray(records)) throw new Error("The backup must contain a list of products.");
    const seen = new Set(products.map((product) => product.barcode));
    const importable = [];
    for (const record of records) {
      if (products.length + importable.length >= LIMIT) break;
      const barcode = String(record.barcode || "").trim();
      const name = String(record.name || "").trim();
      if (!barcode || !name || seen.has(barcode)) continue;
      const code = /^PRD-\d{4}$/.test(record.code) && !products.some((p) => p.code === record.code) &&
        !importable.some((p) => p.code === record.code) ? record.code : null;
      importable.push({
        barcode, name, code: code || "", photo: typeof record.photo === "string" ? record.photo : "",
        quantity: Math.max(0, Math.floor(Number(record.quantity) || 0)), createdAt: Number(record.createdAt) || Date.now()
      });
      seen.add(barcode);
      if (importable.length >= LIMIT - products.length) break;
    }
    const usedCodes = new Set(products.map((product) => product.code));
    for (const record of importable) {
      if (!record.code || usedCodes.has(record.code)) {
        for (let number = 1; number <= LIMIT; number += 1) {
          const candidate = `PRD-${String(number).padStart(4, "0")}`;
          if (!usedCodes.has(candidate)) { record.code = candidate; break; }
        }
      }
      usedCodes.add(record.code);
    }
    if (!importable.length) return 0;
    await transaction("readwrite", (store) => importable.forEach((record) => store.put(record)));
    await refreshProducts();
    return importable.length;
  };

  $("#add-button").addEventListener("click", () => openProductDialog());
  document.querySelectorAll("[data-open-add]").forEach((button) => button.addEventListener("click", () => openProductDialog()));
  $("#product-form").addEventListener("submit", saveProduct);
  $("#search-input").addEventListener("input", render);
  $("#sort-select").addEventListener("change", render);
  $("#barcode-input").addEventListener("input", () => { checkBarcode(); });
  $("#barcode-input").addEventListener("change", () => { checkBarcode(); });
  $("#remove-photo").addEventListener("click", () => setDraftPhoto(""));
  $("#scan-button").addEventListener("click", async () => {
    try { await startCamera($("#camera-video"), $("#camera-panel"), true); }
    catch (error) { showStatus(error.message, true); }
  });
  $("#camera-button").addEventListener("click", async () => {
    try { await startCamera($("#camera-video"), $("#camera-panel"), false); }
    catch (error) { showStatus(error.message, true); }
  });
  $("#stop-camera-button").addEventListener("click", closeCamera);
  $("#capture-button").addEventListener("click", async () => {
    try { setDraftPhoto(await capturePhoto($("#camera-video"))); closeCamera(); }
    catch (error) { showStatus(error.message, true); }
  });
  $("#photo-file").addEventListener("change", async (event) => {
    try { setDraftPhoto(await readFileImage(event.target.files[0])); }
    catch (error) { showStatus(error.message, true); }
    event.target.value = "";
  });
  $("#catalog").addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-edit]");
    if (edit) {
      const product = products.find((item) => item.barcode === edit.dataset.edit);
      if (product) { $("#photo-dialog").close(); openProductDialog(product); }
      return;
    }
    const deleteButton = event.target.closest("[data-delete]");
    if (deleteButton) {
      const product = products.find((item) => item.barcode === deleteButton.dataset.delete);
      if (!product || !window.confirm(`Delete "${product.name}" from this catalog?`)) return;
      try {
        await transaction("readwrite", (store) => store.delete(product.barcode));
        await refreshProducts();
        showStatus("Product deleted.");
      } catch (error) { showStatus(`Could not delete product: ${error.message}`, true); }
      return;
    }
    const quantityButton = event.target.closest("[data-quantity]");
    if (quantityButton) {
      const product = products.find((item) => item.barcode === quantityButton.dataset.barcode);
      if (!product) return;
      const updated = { ...product, quantity: Math.max(0, (Number(product.quantity) || 0) + Number(quantityButton.dataset.quantity)) };
      try {
        await transaction("readwrite", (store) => store.put(updated));
        await refreshProducts();
      } catch (error) { showStatus(`Could not update quantity: ${error.message}`, true); }
    }
  });
  $("#catalog").addEventListener("toggle", (event) => {
    if (event.target.matches("details[open]")) {
      document.querySelectorAll(".card-menu[open]").forEach((menu) => { if (menu !== event.target) menu.open = false; });
    }
  }, true);
  $("#duplicate-notice").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-existing]");
    if (button) {
      const product = products.find((item) => item.barcode === button.dataset.openExisting);
      if (product) openProductDialog(product);
    }
  });
  $("#photo-search-button").addEventListener("click", () => {
    $("#photo-search-preview").hidden = true;
    $("#match-list").innerHTML = "";
    $("#photo-dialog").showModal();
  });
  $("#photo-search-camera").addEventListener("click", async () => {
    try { await startCamera($("#search-video"), $("#photo-search-panel")); }
    catch (error) { showStatus(error.message, true); }
  });
  $("#search-stop-button").addEventListener("click", closeCamera);
  $("#search-capture-button").addEventListener("click", async () => {
    try {
      const image = await capturePhoto($("#search-video"));
      closeCamera();
      await findMatches(image);
    } catch (error) { showStatus(error.message, true); }
  });
  $("#photo-search-file").addEventListener("change", async (event) => {
    try { await findMatches(await readFileImage(event.target.files[0])); }
    catch (error) { showStatus(error.message, true); }
    event.target.value = "";
  });
  $("#backup-button").addEventListener("click", () => { $("#backup-status").textContent = ""; $("#backup-dialog").showModal(); });
  $("#export-json").addEventListener("click", () => download("inventory-backup.json", JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), products }, null, 2), "application/json"));
  $("#export-csv").addEventListener("click", () => {
    const rows = [["barcode", "name", "code", "quantity", "createdAt"], ...products.map((p) => [p.barcode, p.name, p.code, p.quantity || 0, p.createdAt])];
    download("inventory.csv", rows.map((row) => row.map(csvEscape).join(",")).join("\r\n"), "text/csv");
  });
  $("#import-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const records = file.name.toLowerCase().endsWith(".csv") ? parseCsv(text) : JSON.parse(text);
      const imported = await importRecords(Array.isArray(records) ? records : records.products);
      showStatus(`Imported ${imported} product${imported === 1 ? "" : "s"}. Existing barcodes were skipped.`, false, $("#backup-status"));
    } catch (error) { showStatus(`Import failed: ${error.message}`, true, $("#backup-status")); }
    event.target.value = "";
  });
  document.addEventListener("click", (event) => {
    const closeButton = event.target.closest("[data-close]");
    if (closeButton) {
      closeCamera();
      document.getElementById(closeButton.dataset.close).close();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
      event.preventDefault(); $("#search-input").focus();
    }
    if (event.key === "Escape") closeCamera();
  });
  $("#product-dialog").addEventListener("close", closeCamera);
  $("#photo-dialog").addEventListener("close", closeCamera);

  openDatabase().then(async (database) => {
    db = database;
    await refreshProducts();
  }).catch((error) => showStatus(`Local storage is unavailable: ${error.message}`, true));

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {
      showStatus("Offline caching could not be enabled. The catalog still works while this page is open.", true);
    }));
  }
})();
