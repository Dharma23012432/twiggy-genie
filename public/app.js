const $ = (id) => document.getElementById(id);
let token = sessionStorage.token || "",
  busy = false,
  tracking,
  profile;
const labels = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "egg",
  "soy",
  "shellfish",
];
for (const name of labels) {
  const l = document.createElement("label"),
    i = document.createElement("input");
  i.type = "checkbox";
  i.value = name;
  l.append(i, name.replace("_", " "));
  $("allergens").append(l);
}
async function request(path, data, method = data ? "POST" : "GET") {
  const r = await fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!r.ok) throw Error((await r.json()).error);
  return r.json();
}
function append(text, cls) {
  const el = document.createElement("div");
  el.className = cls;
  el.textContent = text;
  $("feed").append(el);
  el.scrollIntoView({ block: "nearest" });
  return el;
}
async function refresh() {
  profile = await request("/api/profile");
  $("city").textContent =
    profile.city + " · " + profile.diet + " · ₹" + profile.budget + " budget";
  const c = await request("/api/tools/view_cart", {});
  $("items").replaceChildren();
  if (!c.items.length) $("items").textContent = "Your cart is empty.";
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
        headers: { Authorization: "Bearer " + token },
        signal: tracking.signal,
      }),
      (type, d) => {
        const status = d.status.toLowerCase().replaceAll("_", " ");
        $("tracking").textContent = id + " · " + status;
        append("Order " + status + ".", "trace");
      },
    );
  } catch (e) {
    if (e.name !== "AbortError") append(e.message, "trace");
  }
}
async function send(text) {
  if (busy || !text.trim()) return;
  busy = true;
  $("compose").setAttribute("aria-busy","true");
  $("compose").querySelector("button").disabled = true;
  $("account").disabled = true;
  append(text, "bubble user");
  $("prompt").value = "";
  let answer;
  try {
    await events(
      await fetch("/api/chat", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text }),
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
          if (d.order_id) track(d.order_id);
        }
      },
    );
    await refresh();
  } catch (e) {
    append(e.message, "bubble");
  } finally {
    busy = false;
    $("compose").setAttribute("aria-busy","false");
    $("compose").querySelector("button").disabled = false;
    $("account").disabled = false;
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
function mode() {
  const m = $("mode").value;
  $("prefs").querySelector("h2").textContent=m==="signup"?"Create your account":m==="login"?"Welcome back":"Your preferences";
  $("error").textContent="";
  $("credentials").hidden = m === "guest";
  $("profilefields").hidden = m === "login";
  $("profilefields").disabled = m === "login";
  $("email").required = $("password").required = m !== "guest";
  $("formnote").textContent =
    m === "guest" && token
      ? "Saving preferences clears your current cart."
      : "";
}
$("mode").onchange = mode;
$("account").onclick = () => {
  if (profile) {
    $("location").value = profile.city;
    for (const k of ["diet", "address", "budget", "lat", "lng"])
      $(k).value = profile[k] ?? "";
    for (const i of $("allergens").querySelectorAll("input"))
      i.checked = profile.allergens.includes(i.value);
  }
  $("mode").value = "guest";
  $("mode").options[0].textContent = token
    ? "Edit current profile"
    : "Guest profile";
  mode();
  $("modal").showModal();
};
$("close").onclick = () => {
  if (token) $("modal").close();
};
$("modal").oncancel = (e) => {
  if (!token) e.preventDefault();
};
$("prefs").onsubmit = async (e) => {
  e.preventDefault();
  const m = $("mode").value,
    p = {
      diet: $("diet").value,
      city: $("location").value,
      budget: Number($("budget").value),
      address: $("address").value,
      allergens: [...$("allergens").querySelectorAll(":checked")].map(
        (i) => i.value,
      ),
    };
  for (const k of ["lat", "lng"]) if ($(k).value) p[k] = Number($(k).value);
  if(m!=="login" && (p.lat==null)!==(p.lng==null)){ $("error").textContent="Enter both coordinates or leave both blank.";return;}
  const submit=$("prefs").querySelector(".primary");submit.disabled=true;submit.textContent="Please wait…";
  try {
    if (m === "guest" && token) await request("/api/profile", p, "PUT");
    else {
      const r =
        m === "guest"
          ? await request("/api/eval/token", p)
          : await request("/api/" + m, {
              email: $("email").value,
              password: $("password").value,
              profile: p,
            });
      token = sessionStorage.token = r.token;
    }
    tracking?.abort();
    $("tracking").textContent = "";
    $("feed").replaceChildren();
    $("password").value = "";
    $("error").textContent = "";
    await refresh();
    $("modal").close();
  } catch (e) {
    $("error").textContent = e.message;
  }finally{submit.disabled=false;submit.textContent="Continue";
  }
};
try {
  if (token) await refresh();
  else $("account").click();
} catch {
  delete sessionStorage.token;
  token = "";
  $("account").click();
}
