
const STORAGE_KEY = "restaurant_pos_v2";
const STATUSES = ["รอทำ", "กำลังทำ", "ทำเสร็จ", "กำลังส่ง", "ส่งแล้ว"];

let db = loadDB();
let editingId = null;
let payingId = null;
let confirmAction = null;
let toastTimer;

const $ = id => document.getElementById(id);

const money = n =>
    new Intl.NumberFormat("th-TH", {
        style: "currency",
        currency: "THB"
    }).format(Number(n) || 0);

const dateKey = d => {
    const x = new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

const nowISO = () => new Date().toISOString();

const esc = s =>
    String(s ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));

function loadDB() {
    try {
        const x = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (x && Array.isArray(x.orders))
            return {
                ...x,
                history: Array.isArray(x.history) ? x.history : []
            };
    } catch (e) { }
    return { orders: [], history: [], nextId: 1 };
}

function saveDB() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2500);
}

function log(action, order, detail) {
    db.history.unshift({
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
        at: nowISO(),
        action,
        orderId: order.id,
        detail
    });
}

function orderNo(id) {
    return `#${String(id).padStart(3, "0")}`;
}

function orderTotal(o) {
    return o.items.reduce(
        (s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0),
        0
    );
}

// ==============================
// จัดการรายการอาหาร
// ==============================

function newItemRow(item = { name: "", qty: 1, price: "" }) {
    const row = document.createElement("div");
    row.className = "item-row";

    row.innerHTML = `
    <input class="item-name" placeholder="ชื่อเมนู"
      aria-label="ชื่อเมนู" value="${esc(item.name)}">

    
  <input class="qty" type="number" inputmode="numeric" min="1" step="1"
  value="${esc(item.qty)}" aria-label="จำนวน">

  <input class="price" type="number" inputmode="decimal" min="0" step="0.01"
  placeholder="ราคา" value="${esc(item.price)}"
  aria-label="ราคาต่อหน่วย">

    <button type="button" class="remove-item"
      aria-label="ลบรายการ">×</button>
  `;

    row.querySelectorAll("input").forEach(i =>
        i.addEventListener("input", updateFormTotal)
    );

    row.querySelector(".remove-item").addEventListener("click", () => {
        if ($("itemRows").children.length === 1) {
            row.querySelectorAll("input").forEach(i => i.value = "");
            row.querySelector(".qty").value = 1;
        } else {
            row.remove();
        }
        updateFormTotal();
    });

    $("itemRows").appendChild(row);
}

function readFormItems() {
    return [...$("itemRows").children]
        .map(r => ({
            name: r.querySelector(".item-name").value.trim(),
            qty: Math.max(1, Math.floor(Number(r.querySelector(".qty").value) || 1)),
            price: Math.max(0, Number(r.querySelector(".price").value) || 0)
        }))
        .filter(i => i.name);
}

function updateFormTotal() {
    const total = [...$("itemRows").children].reduce((s, r) =>
        s +
        (Number(r.querySelector(".qty").value) || 0) *
        (Number(r.querySelector(".price").value) || 0), 0
    );

    $("formTotal").textContent = money(total);
}

function resetForm() {
    editingId = null;
    $("orderForm").reset();
    $("itemRows").innerHTML = "";
    newItemRow();

    $("formTitle").textContent = "สร้างออเดอร์";
    $("saveOrderBtn").textContent = "บันทึกออเดอร์";
    $("cancelEditBtn").classList.add("hidden");
    $("editBadge").textContent = "บันทึกในเครื่องนี้";

    updateFormTotal();
}

function editOrder(id) {
    const o = db.orders.find(x => x.id === id);
    if (!o) return;

    editingId = id;
    $("customerName").value = o.customer || "";
    $("itemRows").innerHTML = "";

    o.items.forEach(i => newItemRow(i));

    $("formTitle").textContent = `แก้ไขออเดอร์ ${orderNo(o.id)}`;
    $("saveOrderBtn").textContent = "บันทึกการแก้ไข";
    $("cancelEditBtn").classList.remove("hidden");
    $("editBadge").textContent = "กำลังแก้ไขออเดอร์";

    updateFormTotal();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

// ==============================
// สร้างและแก้ไขออเดอร์
// ==============================

$("orderForm").addEventListener("submit", e => {
    e.preventDefault();

    const items = readFormItems();

    if (!items.length) {
        toast("กรุณาเพิ่มชื่อเมนูอย่างน้อย 1 รายการ");
        return;
    }

    if (items.some(i => !Number.isFinite(i.price) || i.price < 0)) {
        toast("กรุณาตรวจสอบราคา");
        return;
    }

    const customer = $("customerName").value.trim();

    if (editingId !== null) {
        const o = db.orders.find(x => x.id === editingId);
        if (!o) return;

        const oldTotal = orderTotal(o);
        const oldItems = JSON.stringify(o.items);
        const oldCustomer = o.customer;

        o.items = items;
        o.customer = customer;
        o.updatedAt = nowISO();

        const newTotal = orderTotal(o);

        if (oldTotal !== newTotal && o.paymentStatus === "ชำระแล้ว") {
            o.paymentStatus = "ต้องตรวจสอบยอด";
            o.paymentMethod = null;
            o.paidAt = null;
            o.paidAmount = 0;
        }

        log(
            "แก้ไขออเดอร์",
            o,
            `ยอดเดิม ${money(oldTotal)} → ยอดใหม่ ${money(newTotal)}${oldItems !== JSON.stringify(items) || oldCustomer !== customer
                ? " (มีการเปลี่ยนรายการ/ข้อมูล)"
                : " (แก้ไขข้อมูล)"
            }`
        );

        saveDB();
        resetForm();
        renderAll();
        toast("บันทึกการแก้ไขแล้ว");

    } else {
        const o = {
            id: db.nextId++,
            customer,
            items,
            status: "รอทำ",
            paymentStatus: "ยังไม่ชำระ",
            paymentMethod: null,
            paidAt: null,
            paidAmount: 0,
            createdAt: nowISO(),
            updatedAt: nowISO()
        };

        db.orders.push(o);

        log("สร้างออเดอร์", o, `สร้างบิล ยอด ${money(orderTotal(o))}`);

        saveDB();
        resetForm();
        renderAll();
        toast(`สร้างออเดอร์ ${orderNo(o.id)} แล้ว`);
    }
});

$("addItemBtn").addEventListener("click", () => newItemRow());
$("cancelEditBtn").addEventListener("click", resetForm);

// ==============================
// ระบบเปลี่ยนสถานะและย้อนสถานะ
// ==============================

function changeStatus(id, next) {
    const o = db.orders.find(x => x.id === id);
    if (!o) return;

    const currentIndex = STATUSES.indexOf(o.status);
    const nextIndex = STATUSES.indexOf(next);

    if (nextIndex < 0) {
        toast("ไม่พบสถานะที่เลือก");
        return;
    }

    if (nextIndex === currentIndex) {
        toast("ออเดอร์อยู่ในสถานะนี้อยู่แล้ว");
        return;
    }

    if (Math.abs(nextIndex - currentIndex) !== 1) {
        toast("กรุณาเปลี่ยนสถานะทีละขั้น");
        return;
    }

    const previous = o.status;
    const isGoingBack = nextIndex < currentIndex;

    let canceledPayment = false;
    let canceledAmount = 0;

    // ย้อนจากส่งแล้ว ให้ยกเลิกยอดรับชำระอัตโนมัติ
    if (isGoingBack && previous === "ส่งแล้ว") {

        const wasPaid = o.paymentStatus === "ชำระแล้ว";
        const oldAmount = Number(o.paidAmount) || 0;
        const oldMethod = o.paymentMethod || "ไม่ระบุวิธีชำระ";

        canceledAmount = oldAmount;

        canceledPayment =
            wasPaid ||
            oldAmount > 0 ||
            !!o.paidAt ||
            !!o.paymentMethod;

        // บันทึกประวัติการยกเลิกยอด
        if (canceledPayment) {
            log(
                "ยกเลิกยอดรับชำระอัตโนมัติ",
                o,
                `ยกเลิกยอด ${money(oldAmount)} (${oldMethod}) เนื่องจากย้อนสถานะจาก "ส่งแล้ว" เป็น "${next}"`
            );
        }

        // คืนสถานะการชำระเป็นยังไม่ชำระ
        o.paymentStatus = "ยังไม่ชำระ";
        o.paymentMethod = null;
        o.paidAt = null;
        o.paidAmount = 0;
    }

    // เปลี่ยนสถานะออเดอร์
    o.status = next;
    o.updatedAt = nowISO();

    log(
        "เปลี่ยนสถานะ",
        o,
        `เปลี่ยนจาก "${previous}" → "${next}"`
    );

    saveDB();
    renderAll();

    toast(canceledPayment
        ? `ย้อนสถานะแล้ว ยกเลิกยอดรับชำระ ${money(canceledAmount)} ในรายงาน`
        : `อัปเดตสถานะเป็น ${next}`
    );
}

// ==============================
// ระบบรับชำระเงิน
// ==============================

function openPayment(id) {
    const o = db.orders.find(x => x.id === id);

    if (!o || o.status !== "ส่งแล้ว") return;

    payingId = id;

    $("paymentOrderLabel").textContent =
        `ออเดอร์ ${orderNo(o.id)}${o.customer ? " · " + o.customer : ""}`;

    $("paymentAmount").textContent = money(orderTotal(o));

    $("paymentDialog").showModal();
}

$("paymentForm").addEventListener("submit", e => {
    e.preventDefault();

    const o = db.orders.find(x => x.id === payingId);
    if (!o) return;

    const method = new FormData(e.currentTarget).get("paymentMethod");

    o.paymentStatus = "ชำระแล้ว";
    o.paymentMethod = method;
    o.paidAt = nowISO();
    o.paidAmount = orderTotal(o);
    o.updatedAt = nowISO();

    log(
        "รับชำระเงิน",
        o,
        `รับชำระ ${money(o.paidAmount)} ด้วย${method}`
    );

    saveDB();

    $("paymentDialog").close();
    payingId = null;

    renderAll();
    toast("บันทึกการชำระเงินแล้ว");
});

// ==============================
// หน้าต่างยืนยัน
// ==============================

function openConfirm(title, message, action) {
    $("confirmTitle").textContent = title;
    $("confirmMessage").textContent = message;

    confirmAction = action;

    $("confirmDialog").showModal();
}

$("confirmYes").addEventListener("click", () => {
    if (confirmAction) confirmAction();

    confirmAction = null;
    $("confirmDialog").close();
});

$("confirmNo").addEventListener("click", () => {
    $("confirmDialog").close();
    confirmAction = null;
});

$("closeConfirm").addEventListener("click", () => {
    $("confirmDialog").close();
    confirmAction = null;
});

$("closePayment").addEventListener("click", () =>
    $("paymentDialog").close()
);

$("cancelPayment").addEventListener("click", () =>
    $("paymentDialog").close()
);

// ==============================
// แสดงรายการออเดอร์
// ==============================

function renderOrders() {
    const list = $("orderList");
    const filter = $("statusFilter").value;

    const orders = [...db.orders]
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        .filter(o => filter === "all" || o.status === filter);

    if (!orders.length) {
        list.innerHTML = '<div class="empty">ยังไม่มีออเดอร์ในรายการนี้</div>';
        return;
    }

    list.innerHTML = orders.map(o => {
        const total = orderTotal(o);

        const items = o.items.map(i => `
      <div class="order-item">
        <span>${esc(i.name)} × ${i.qty}</span>
        <span>${money(i.qty * i.price)}</span>
      </div>
    `).join("");

        const paid = o.paymentStatus === "ชำระแล้ว";

        const statusIndex = STATUSES.indexOf(o.status);
        const next = STATUSES[statusIndex + 1];
        const previous = STATUSES[statusIndex - 1];

        // ปุ่มย้อนสถานะ
        const previousBtn = previous
            ? `<button class="mini-btn"
          data-action="backStatus"
          data-id="${o.id}">↶ ย้อนสถานะ</button>`
            : "";

        // ปุ่มสถานะถัดไป
        const nextBtn = next
            ? `<button class="mini-btn primary"
          data-action="status"
          data-id="${o.id}">
          ${next === "กำลังทำ" ? "เริ่มทำ" :
                next === "ทำเสร็จ" ? "ทำเสร็จแล้ว" :
                    next === "กำลังส่ง" ? "เริ่มส่ง" :
                        "ยืนยันส่งแล้ว"
            }
        </button>`
            : "";

        const payment = o.status === "ส่งแล้ว"
            ? (
                paid
                    ? `<span class="payment-state paid">
              ชำระแล้ว · ${esc(o.paymentMethod)}
            </span>`
                    : `<button class="mini-btn primary"
              data-action="pay" data-id="${o.id}">
              ${o.paymentStatus === "ต้องตรวจสอบยอด"
                        ? "ตรวจสอบ/รับชำระ"
                        : "รับชำระเงิน"}
            </button>`
            )
            : `<span class="payment-state">
          ${o.paymentStatus === "ต้องตรวจสอบยอด"
                ? "ต้องตรวจสอบยอดชำระ"
                : "ยังไม่รับชำระ"
            }
        </span>`;

        return `
      <article class="order-card">

        <div class="order-top">
          <div>
            <div class="order-id">
              ${orderNo(o.id)}
              ${o.customer
                ? `<span class="muted">· ${esc(o.customer)}</span>`
                : ""}
            </div>

            <div class="order-meta">
              ${new Date(o.createdAt).toLocaleString("th-TH", {
                    dateStyle: "short",
                    timeStyle: "short"
                })}
            </div>
          </div>

          <span class="status" data-status="${esc(o.status)}">
            ${esc(o.status)}
          </span>
        </div>

        <div class="order-items">${items}</div>

        <div class="order-total">
          <span>ยอดรวม</span>
          <strong>${money(total)}</strong>
        </div>

        <div class="order-footer">
          <div>${payment}</div>

          <div class="order-actions">
            ${previousBtn}
            ${nextBtn}

            <button class="mini-btn"
              data-action="edit" data-id="${o.id}">
              แก้ไข
            </button>

            <button class="mini-btn"
              data-action="delete" data-id="${o.id}">
              ลบ
            </button>
          </div>
        </div>

      </article>
    `;
    }).join("");
}

// ==============================
// ปุ่มควบคุมออเดอร์
// ==============================

$("orderList").addEventListener("click", e => {
    const b = e.target.closest("button[data-action]");
    if (!b) return;

    const id = Number(b.dataset.id);
    const o = db.orders.find(x => x.id === id);

    if (!o) return;

    // ไปสถานะถัดไป
    if (b.dataset.action === "status") {
        const next = STATUSES[STATUSES.indexOf(o.status) + 1];

        if (next === "ส่งแล้ว") {
            openConfirm(
                "ยืนยันส่งอาหารแล้ว",
                `ยืนยันว่าออเดอร์ ${orderNo(id)} ส่งอาหารครบทั้งบิลแล้วใช่หรือไม่?`,
                () => changeStatus(id, next)
            );
        } else if (next) {
            changeStatus(id, next);
        }
    }

    // ย้อนสถานะ
    if (b.dataset.action === "backStatus") {
        const previous = STATUSES[STATUSES.indexOf(o.status) - 1];

        if (previous) {
            openConfirm(
                "ยืนยันย้อนสถานะ",
                `ต้องการย้อนออเดอร์ ${orderNo(id)} จาก "${o.status}" กลับเป็น "${previous}" ใช่หรือไม่?`,
                () => changeStatus(id, previous)
            );
        }
    }

    // รับชำระเงิน
    if (b.dataset.action === "pay") {
        openPayment(id);
    }

    // แก้ไขออเดอร์
    if (b.dataset.action === "edit") {
        editOrder(id);
    }

    // ลบออเดอร์
    if (b.dataset.action === "delete") {
        openConfirm(
            "ลบออเดอร์",
            `ต้องการลบออเดอร์ ${orderNo(id)} หรือไม่? การลบจะถูกบันทึกในประวัติ`,
            () => {
                log(
                    "ลบออเดอร์",
                    o,
                    `ลบบิล ยอดเดิม ${money(orderTotal(o))}`
                );

                db.orders = db.orders.filter(x => x.id !== id);

                if (editingId === id) resetForm();

                saveDB();
                renderAll();
                toast("ลบออเดอร์แล้ว");
            }
        );
    }
});

$("statusFilter").addEventListener("change", renderOrders);

// ==============================
// สรุปยอดหน้าแรก
// ==============================

function renderQuickStats() {
    const today = dateKey(new Date());

    const todayPaid = db.orders.filter(o =>
        o.status === "ส่งแล้ว" &&
        o.paymentStatus === "ชำระแล้ว" &&
        o.paidAt &&
        dateKey(o.paidAt) === today
    );

    const cash = todayPaid
        .filter(o => o.paymentMethod === "เงินสด")
        .reduce((s, o) => s + o.paidAmount, 0);

    const transfer = todayPaid
        .filter(o => o.paymentMethod === "เงินโอน")
        .reduce((s, o) => s + o.paidAmount, 0);

    const pending = db.orders.filter(o =>
        o.paymentStatus !== "ชำระแล้ว"
    ).length;

    $("quickStats").innerHTML = [
        ["รับเงินวันนี้", money(cash + transfer), "เฉพาะบิลส่งแล้วและชำระครบ"],
        ["เงินสด", money(cash), "รับเงินจริงวันนี้"],
        ["เงินโอน", money(transfer), "รับเงินจริงวันนี้"],
        ["รอชำระ / ตรวจสอบ", pending + " บิล", "รวมบิลที่ยังไม่ชำระ"]
    ].map(x => `
    <div class="stat-card">
      <div class="stat-label">${x[0]}</div>
      <div class="stat-value">${x[1]}</div>
      <div class="stat-note">${x[2]}</div>
    </div>
  `).join("");
}

// ==============================
// รายงานรายวัน
// ==============================

function renderReport() {
    const date = $("reportDate").value || dateKey(new Date());

    const paid = db.orders.filter(o =>
        o.status === "ส่งแล้ว" &&
        o.paymentStatus === "ชำระแล้ว" &&
        o.paidAt &&
        dateKey(o.paidAt) === date
    );

    const total = paid.reduce((s, o) => s + o.paidAmount, 0);

    const cash = paid
        .filter(o => o.paymentMethod === "เงินสด")
        .reduce((s, o) => s + o.paidAmount, 0);

    const transfer = paid
        .filter(o => o.paymentMethod === "เงินโอน")
        .reduce((s, o) => s + o.paidAmount, 0);

    const plates = paid.reduce(
        (s, o) => s + o.items.reduce((n, i) => n + i.qty, 0),
        0
    );

    $("reportSummary").innerHTML = [
        ["ยอดรับชำระ", money(total)],
        ["เงินสด", money(cash)],
        ["เงินโอน", money(transfer)],
        ["จำนวนบิล", paid.length + " บิล"],
        ["จำนวนจาน/รายการ", plates + " หน่วย"]
    ].map(x => `
    <div class="stat-card">
      <div class="stat-label">${x[0]}</div>
      <div class="stat-value">${x[1]}</div>
    </div>
  `).join("");

    $("paymentBreakdown").innerHTML = `
    <div class="data-row">
      <span>เงินสด</span><strong>${money(cash)}</strong>
    </div>
    <div class="data-row">
      <span>เงินโอน</span><strong>${money(transfer)}</strong>
    </div>
    <div class="data-row">
      <span>รวม</span><strong>${money(total)}</strong>
    </div>
  `;

    const menus = {};

    paid.forEach(o => o.items.forEach(i => {
        menus[i.name] = (menus[i.name] || 0) + i.qty;
    }));

    const menuRows = Object.entries(menus)
        .sort((a, b) => b[1] - a[1]);

    $("menuBreakdown").innerHTML = menuRows.length
        ? menuRows.map(([name, qty]) => `
        <div class="data-row">
          <span>${esc(name)}</span>
          <strong>${qty}</strong>
        </div>
      `).join("")
        : '<div class="empty">ยังไม่มีรายการขายในวันนี้</div>';

    $("paidOrders").innerHTML = paid.length
        ? paid
            .sort((a, b) => new Date(a.paidAt) - new Date(b.paidAt))
            .map(o => `
          <div class="data-row">
            <span>
              ${orderNo(o.id)} · ${esc(o.customer || "ไม่ระบุชื่อลูกค้า")}
              <span class="muted">(${esc(o.paymentMethod)})</span>
            </span>
            <strong>${money(o.paidAmount)}</strong>
          </div>
        `).join("")
        : '<div class="empty">ไม่มีบิลที่ชำระครบในวันที่เลือก</div>';
}

// ==============================
// ประวัติการแก้ไข
// ==============================

function renderHistory() {
    $("historyList").innerHTML = db.history.length
        ? db.history.map(h => `
        <div class="history-entry">
          <div class="history-title">
            ${esc(h.action)} · ${orderNo(h.orderId)}
          </div>

          <div class="history-detail">
            ${esc(h.detail)}
          </div>

          <div class="history-time">
            ${new Date(h.at).toLocaleString("th-TH")}
          </div>
        </div>
      `).join("")
        : '<div class="empty">ยังไม่มีประวัติการแก้ไข</div>';
}

// ==============================
// แสดงผลทั้งหมด
// ==============================

function renderAll() {
    renderOrders();
    renderQuickStats();
    renderReport();
    renderHistory();
}

// เปลี่ยนแท็บ
document.querySelectorAll(".tab").forEach(t =>
    t.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach(x =>
            x.classList.toggle("active", x === t)
        );

        ["orders", "report", "history"].forEach(k =>
            $(`${k}Tab`).classList.toggle("hidden", t.dataset.tab !== k)
        );

        if (t.dataset.tab === "report") renderReport();
    })
);

// วันที่รายงาน
$("reportDate").value = dateKey(new Date());
$("reportDate").addEventListener("change", renderReport);

// ==============================
// สำรองข้อมูล
// ==============================

$("backupBtn").addEventListener("click", () => {
    const blob = new Blob(
        [JSON.stringify(db, null, 2)],
        { type: "application/json" }
    );

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");

    a.href = url;
    a.download = `restaurant-pos-backup-${dateKey(new Date())}.json`;
    a.click();

    URL.revokeObjectURL(url);
    toast("ดาวน์โหลดไฟล์สำรองแล้ว");
});

// ==============================
// นำเข้าข้อมูล
// ==============================

$("restoreInput").addEventListener("change", async e => {
    const file = e.target.files[0];
    if (!file) return;

    try {
        const data = JSON.parse(await file.text());

        if (!Array.isArray(data.orders) ||
            !Array.isArray(data.history)) {
            throw new Error("รูปแบบไฟล์ไม่ถูกต้อง");
        }

        openConfirm(
            "นำเข้าข้อมูลสำรอง",
            "ข้อมูลปัจจุบันในเบราว์เซอร์จะถูกแทนที่ด้วยข้อมูลจากไฟล์นี้ ต้องการดำเนินการหรือไม่?",
            () => {
                db = {
                    orders: data.orders,
                    history: data.history,
                    nextId: Number(data.nextId) ||
                        Math.max(0, ...data.orders.map(o => Number(o.id) || 0)) + 1
                };

                saveDB();
                resetForm();
                renderAll();
                toast("นำเข้าข้อมูลสำเร็จ");
            }
        );

    } catch (err) {
        toast("ไม่สามารถอ่านไฟล์สำรองนี้ได้");
    }

    e.target.value = "";
});

// ==============================
// เริ่มต้นระบบ
// ==============================

$("todayLabel").textContent =
    new Date().toLocaleDateString("th-TH", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric"
    });

newItemRow();
renderAll();
