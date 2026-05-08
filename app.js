const state = {
  products: [],
  history: [],
};

let currentMode = "in";
let selectedProductId = "";

const elements = {
  totalProducts: document.querySelector("#totalProducts"),
  totalStock: document.querySelector("#totalStock"),
  lowStockCount: document.querySelector("#lowStockCount"),
  stockForm: document.querySelector("#stockForm"),
  submitButton: document.querySelector("#submitButton"),
  productName: document.querySelector("#productName"),
  productSuggestions: document.querySelector("#productSuggestions"),
  category: document.querySelector("#category"),
  condition: document.querySelector("#condition"),
  quantity: document.querySelector("#quantity"),
  minStock: document.querySelector("#minStock"),
  note: document.querySelector("#note"),
  searchInput: document.querySelector("#searchInput"),
  inventoryBody: document.querySelector("#inventoryBody"),
  emptyState: document.querySelector("#emptyState"),
  historyList: document.querySelector("#historyList"),
  clearData: document.querySelector("#clearData"),
  tabs: document.querySelectorAll(".tab"),
};

elements.tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    currentMode = tab.dataset.mode;
    selectedProductId = "";
    elements.quantity.removeAttribute("max");
    elements.tabs.forEach((item) => item.classList.toggle("active", item === tab));
    elements.submitButton.textContent = currentMode === "in" ? "确认入库" : "确认出库";
    elements.productName.placeholder = currentMode === "in" ? "如 iPhone 13 128G" : "输入名称、分类或备注搜索";
    elements.productSuggestions.classList.remove("show");
    renderProductSuggestions();
  });
});

elements.productName.addEventListener("input", () => {
  selectedProductId = "";
  renderProductSuggestions();
});

elements.productName.addEventListener("focus", renderProductSuggestions);

document.addEventListener("click", (event) => {
  if (event.target === elements.productName || elements.productSuggestions.contains(event.target)) return;
  elements.productSuggestions.classList.remove("show");
});

elements.stockForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const name = elements.productName.value.trim();
  const category = elements.category.value;
  const condition = elements.condition.value;
  const quantity = Number(elements.quantity.value);
  const minStock = Number(elements.minStock.value || 0);
  const note = elements.note.value.trim();

  if (!name || quantity <= 0) return;

  const id = makeProductId(name, category, condition);
  const existing =
    currentMode === "out"
      ? state.products.find((product) => product.id === selectedProductId || product.id === id)
      : state.products.find((product) => product.id === id);

  if (currentMode === "out" && !existing) {
    alert("请先从下拉列表选择要出库的商品。");
    return;
  }

  if (currentMode === "out" && existing.stock < quantity) {
    alert("库存不足，无法出库。");
    return;
  }

  try {
    elements.submitButton.disabled = true;
    await apiRequest("/api/stock", {
      method: "POST",
      body: {
        type: currentMode,
        productId: existing?.id || id,
        name,
        category,
        condition,
        quantity,
        minStock,
        note,
      },
    });

    selectedProductId = "";
    elements.stockForm.reset();
    elements.quantity.value = 1;
    elements.quantity.removeAttribute("max");
    elements.minStock.value = 1;
    await loadData();
  } catch (error) {
    alert(error.message || "操作失败，请稍后重试。");
  } finally {
    elements.submitButton.disabled = false;
  }
});

elements.searchInput.addEventListener("input", renderInventory);

elements.clearData.addEventListener("click", async () => {
  if (!confirm("确认清空全部库存和流水？")) return;

  try {
    await apiRequest("/api/clear", { method: "POST" });
    selectedProductId = "";
    await loadData();
  } catch (error) {
    alert(error.message || "清空失败，请稍后重试。");
  }
});

async function loadData() {
  const data = await apiRequest("/api/inventory");
  state.products = Array.isArray(data.products) ? data.products : [];
  state.history = Array.isArray(data.history) ? data.history : [];
  render();
}

async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    throw new Error(data.message || "请求失败");
  }
  return data;
}

function makeProductId(name, category, condition) {
  return `${name.trim().toLowerCase()}|${category}|${condition}`;
}

function render() {
  renderSummary();
  renderInventory();
  renderHistory();
  renderProductSuggestions();
}

function renderProductSuggestions() {
  if (currentMode !== "out") {
    elements.productSuggestions.innerHTML = "";
    elements.productSuggestions.classList.remove("show");
    return;
  }

  const keyword = elements.productName.value.trim().toLowerCase();
  const products = state.products
    .filter((product) => {
      const text = `${product.name} ${product.category} ${product.conditionText} ${product.note}`.toLowerCase();
      return !keyword || text.includes(keyword);
    })
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
    .slice(0, 8);

  if (products.length === 0) {
    elements.productSuggestions.innerHTML = '<div class="suggestion-empty">没有匹配的库存商品</div>';
    elements.productSuggestions.classList.add("show");
    return;
  }

  elements.productSuggestions.innerHTML = products
    .map(
      (product) => `
        <button class="suggestion-item" type="button" data-id="${escapeHtml(product.id)}">
          <span>
            <strong>${escapeHtml(product.name)}</strong>
            <small>${escapeHtml(product.category)} / ${escapeHtml(product.conditionText)} / 库存 ${product.stock}</small>
          </span>
          <em>${escapeHtml(product.note || "")}</em>
        </button>
      `,
    )
    .join("");

  elements.productSuggestions.classList.add("show");

  elements.productSuggestions.querySelectorAll(".suggestion-item").forEach((button) => {
    button.addEventListener("click", () => {
      const product = state.products.find((item) => item.id === button.dataset.id);
      if (!product) return;

      selectedProductId = product.id;
      elements.productName.value = product.name;
      elements.category.value = product.category;
      elements.condition.value = product.conditionText;
      elements.minStock.value = product.minStock;
      elements.note.value = product.note || "";
      elements.quantity.max = product.stock;
      elements.productSuggestions.classList.remove("show");
    });
  });
}

function renderSummary() {
  elements.totalProducts.textContent = state.products.length;
  elements.totalStock.textContent = state.products.reduce((sum, product) => sum + product.stock, 0);
  elements.lowStockCount.textContent = state.products.filter((product) => product.stock <= product.minStock).length;
}

function renderInventory() {
  const keyword = elements.searchInput.value.trim().toLowerCase();
  const products = state.products
    .filter((product) => {
      const text = `${product.name} ${product.category} ${product.conditionText} ${product.note}`.toLowerCase();
      return text.includes(keyword);
    })
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

  elements.inventoryBody.innerHTML = products
    .map((product) => {
      const low = product.stock <= product.minStock;
      return `
        <tr>
          <td>
            <div class="product-name">
              <strong>${escapeHtml(product.name)}</strong>
              <span>${formatDate(product.updatedAt)}</span>
            </div>
          </td>
          <td>${escapeHtml(product.category)}</td>
          <td>${escapeHtml(product.conditionText)}</td>
          <td><span class="stock-pill ${low ? "low" : ""}">${product.stock}</span></td>
          <td>${product.minStock}</td>
          <td>${escapeHtml(product.note || "-")}</td>
        </tr>
      `;
    })
    .join("");

  elements.emptyState.classList.toggle("show", products.length === 0);
}

function renderHistory() {
  if (state.history.length === 0) {
    elements.historyList.innerHTML = '<div class="empty-state show">暂无流水记录</div>';
    return;
  }

  elements.historyList.innerHTML = state.history
    .slice(0, 12)
    .map((item) => {
      const label = item.type === "in" ? "入库" : "出库";
      return `
        <article class="history-item">
          <span class="badge ${item.type}">${label}</span>
          <div class="history-main">
            <strong>${escapeHtml(item.name)} · ${escapeHtml(item.conditionText)}</strong>
            <span>${escapeHtml(item.category)} / 数量 ${item.quantity}${item.note ? ` / ${escapeHtml(item.note)}` : ""}</span>
          </div>
          <time class="history-time">${formatDate(item.createdAt)}</time>
        </article>
      `;
    })
    .join("");
}

function formatDate(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

loadData().catch((error) => {
  console.error(error);
  elements.emptyState.textContent = "库存数据加载失败，请检查服务是否已启动。";
  elements.emptyState.classList.add("show");
});
