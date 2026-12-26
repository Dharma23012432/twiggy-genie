export const $ = (id) => document.getElementById(id);

export const ALLERGEN_LABELS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "egg",
  "soy",
  "shellfish",
];

export const CITY_CENTERS = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
  Hyderabad: [17.385, 78.4867],
};

export const MAX_DELIVERY_KM = 50;

export function getToken() {
  return sessionStorage.token || "";
}

export function setToken(token) {
  if (token) sessionStorage.token = token;
  else delete sessionStorage.token;
}

export async function api(path, data, method = data ? "POST" : "GET") {
  const token = getToken();
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await fetch(path, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!r.ok) {
    let msg = "Request failed (" + r.status + ")";
    try {
      const body = await r.json();
      if (body?.error) msg = body.error;
    } catch {}
    const err = Error(msg);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

export function distanceKm(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) *
      Math.cos(lat2 * rad) *
      Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function nearestCity(lat, lng) {
  let best = null;
  for (const [city, [clat, clng]] of Object.entries(CITY_CENTERS)) {
    const km = distanceKm(lat, lng, clat, clng);
    if (!best || km < best.km) best = { city, km };
  }
  return best;
}

export function mountAllergens(container, selected = []) {
  container.replaceChildren();
  for (const name of ALLERGEN_LABELS) {
    const l = document.createElement("label");
    const i = document.createElement("input");
    i.type = "checkbox";
    i.value = name;
    i.checked = selected.includes(name);
    l.append(i, name.replace("_", " "));
    container.append(l);
  }
}

export function createAllergyChips({ input, addBtn, list, warn }) {
  let items = [];
  function render() {
    list.replaceChildren();
    for (const item of items) {
      const chip = document.createElement("span");
      chip.className = "chip";
      const text = document.createTextNode(item);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", "Remove " + item);
      remove.onclick = () => {
        items = items.filter((x) => x !== item);
        render();
      };
      chip.append(text, remove);
      list.append(chip);
    }
    if (warn) warn.hidden = items.length === 0;
  }
  function flush() {
    const raw = input.value.trim().toLowerCase();
    if (!raw) return;
    for (const part of raw.split(",")) {
      const term = part.trim().slice(0, 60);
      if (term && !items.includes(term) && items.length < 20) {
        items.push(term);
      }
    }
    input.value = "";
    render();
  }
  addBtn.onclick = flush;
  input.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      flush();
    }
  };
  return {
    get: () => [...items],
    set: (next) => {
      items = [...(next || [])];
      render();
    },
    flush,
  };
}

export function wireGeolocation({ btn, statusEl, cityEl, onCoords }) {
  cityEl.onchange = () => {
    onCoords(null);
    statusEl.textContent = "Using " + cityEl.value + " centre for ETA.";
  };
  btn.onclick = () => {
    if (!navigator.geolocation) {
      onCoords(null);
      statusEl.textContent =
        "Geolocation isn't available here. Pick a city and enter your address — we'll use the city centre for ETA.";
      return;
    }
    btn.disabled = true;
    statusEl.textContent = "Finding your location…";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.disabled = false;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const near = nearestCity(lat, lng);
        if (near.km > MAX_DELIVERY_KM) {
          onCoords(null);
          statusEl.textContent =
            "We don't deliver there yet (nearest city: " +
            near.city +
            ", ~" +
            Math.round(near.km) +
            " km away). Pick a supported city to browse.";
          return;
        }
        onCoords({ lat, lng });
        cityEl.value = near.city;
        statusEl.textContent =
          "Location saved · nearest city: " +
          near.city +
          " (~" +
          near.km.toFixed(1) +
          " km from centre).";
      },
      (err) => {
        btn.disabled = false;
        onCoords(null);
        statusEl.textContent =
          err.code === 1
            ? "Location permission denied. Pick a city and enter your address — we'll use the city centre for ETA."
            : "Couldn't get your location. Pick a city and enter your address — we'll use the city centre for ETA.";
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  };
}

export async function redirectIfAuthenticated() {
  if (!getToken()) return false;
  try {
    await api("/api/profile");
    location.replace("/");
    return true;
  } catch {
    setToken("");
    return false;
  }
}
