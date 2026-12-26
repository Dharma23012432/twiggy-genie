import { $, api, getToken, setToken } from "./shared.js";

if (!getToken()) {
  location.replace("/login");
} else {
  let busy = false,
    tracking,
    profile;

  function hideAck() {
    $("ack-panel").hidden = true;
    $("ack-warning").textContent = "";
    $("ack-box").checked = false;
    $("ack-place").disabled = true;
  }

  function syncDesk() {
    document
      .querySelector(".desk")
      ?.classList.toggle("has-chat", $("feed").children.length > 0);
  }

  function append(text, cls) {
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    $("feed").append(el);
    syncDesk();
    el.scrollIntoView({ block: "nearest" });
    return el;
  }

  function formatStatus(status) {
    const text = String(status || "")
      .replaceAll("_", " ")
      .toLowerCase();
    return text ? text[0].toUpperCase() + text.slice(1) : "";
  }

  async function refresh() {
    profile = await api("/api/profile");
    $("city").textContent =
      profile.city + " · " + profile.diet + " · ₹" + profile.budget + " budget";
    const c = await api("/api/tools/view_cart", {});
    $("items").replaceChildren();
    if (!c.items.length) $("items").textContent = "Your cart is empty.";
    else {
      tracking?.abort();
      tracking = null;
      $("tracking").textContent = "";
    }
    for (const d of c.items) {
      const line = document.createElement("div"),
        sub = document.createElement("small");
      line.className = "line";
      sub.textContent = "₹" + d.price + " each · " + d.eta_minutes + " min";
      line.append(d.quantity + " × " + d.name, sub);
      $("items").append(line);
    }
    $("total").textContent = "₹" + c.total;
    $("review").disabled = !c.items.length;
    if (!c.items.length) hideAck();
  }

  async function events(response, handle) {
    if (!response.ok) throw Error((await response.json()).error);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let end;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const [type, data] = frame.split("\n");
        handle(type.slice(7), JSON.parse(data.slice(6)));
      }
    }
  }

  async function track(id) {
    tracking?.abort();
    tracking = new AbortController();
    try {
      await events(
        await fetch("/api/events/" + encodeURIComponent(id), {
          headers: { Authorization: "Bearer " + getToken() },
          signal: tracking.signal,
        }),
        (type, d) => {
          const status = d.status.toLowerCase().replaceAll("_", " ");
          $("tracking").textContent = "Order status: " + formatStatus(d.status);
          append("Order " + status + ".", "trace");
        },
      );
    } catch (e) {
      if (e.name !== "AbortError") append(e.message, "trace");
    }
  }

  async function send(text, extra = {}) {
    if (busy || !text.trim()) return;
    busy = true;
    $("compose").setAttribute("aria-busy", "true");
    $("compose").querySelector("button").disabled = true;
    $("ack-place").disabled = true;
    append(text, "bubble user");
    $("prompt").value = "";
    let answer;
    try {
      await events(
        await fetch("/api/chat", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + getToken(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ text, ...extra }),
        }),
        (type, d) => {
          if (type === "tool") append("↳ " + d.name, "trace");
          if (type === "delta") {
            answer ??= append("", "bubble");
            answer.textContent += d.text;
          }
          if (type === "done") {
            answer ??= append("", "bubble");
            answer.textContent = d.message;
            if (d.requires_allergy_acknowledgement && d.allergy_warning) {
              $("ack-warning").textContent = d.allergy_warning;
              $("ack-box").checked = false;
              $("ack-place").disabled = true;
              $("ack-panel").hidden = false;
            } else {
              hideAck();
            }
            if (d.order_id) track(d.order_id);
          }
        },
      );
      await refresh();
    } catch (e) {
      append(e.message, "bubble");
    } finally {
      busy = false;
      $("compose").setAttribute("aria-busy", "false");
      $("compose").querySelector("button").disabled = false;
      $("ack-place").disabled = !$("ack-box").checked;
      $("prompt").focus();
    }
  }

  $("compose").onsubmit = (e) => {
    e.preventDefault();
    send($("prompt").value);
  };
  $("suggestions").onclick = (e) => {
    if (e.target.tagName === "BUTTON") send(e.target.textContent);
  };
  $("review").onclick = () => send("checkout");
  $("ack-box").onchange = () => {
    $("ack-place").disabled = !$("ack-box").checked || busy;
  };
  $("ack-place").onclick = () => {
    if ($("ack-box").checked)
      send("yes, I acknowledge", { acknowledge_unverified_allergies: true });
  };

  try {
    await refresh();
  } catch (err) {
    if (err.status === 401) {
      setToken("");
      location.replace("/login");
    } else {
      append(err.message, "bubble");
    }
  }
}
