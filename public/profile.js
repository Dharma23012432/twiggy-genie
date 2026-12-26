import {
  $,
  api,
  getToken,
  setToken,
  mountAllergens,
  createAllergyChips,
  wireGeolocation,
} from "./shared.js";

if (!getToken()) {
  location.replace("/login");
} else {
  let coords = null;
  const chips = createAllergyChips({
    input: $("other-allergy-input"),
    addBtn: $("add-allergy"),
    list: $("other-allergies"),
    warn: $("allergy-warn"),
  });
  wireGeolocation({
    btn: $("geolocate"),
    statusEl: $("locstatus"),
    cityEl: $("location"),
    onCoords: (next) => {
      coords = next;
    },
  });

  async function load() {
    try {
      const p = await api("/api/profile");
      $("location").value = p.city;
      $("address").value = p.address || "";
      $("diet").value = p.diet;
      $("budget").value = p.budget;
      mountAllergens($("allergens"), p.allergens || []);
      chips.set(p.other_allergies || []);
      coords =
        p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null;
      $("locstatus").textContent = coords
        ? "Saved location in " + p.city + "."
        : "Using " + p.city + " centre for ETA.";
    } catch (err) {
      if (err.status === 401) {
        setToken("");
        location.replace("/login");
        return;
      }
      $("error").textContent = err.message;
    }
  }

  $("profile-form").onsubmit = async (e) => {
    e.preventDefault();
    chips.flush();
    $("error").textContent = "";
    $("status").textContent = "";
    const p = {
      city: $("location").value,
      address: $("address").value,
      diet: $("diet").value,
      budget: Number($("budget").value),
      allergens: [...$("allergens").querySelectorAll(":checked")].map(
        (i) => i.value,
      ),
      other_allergies: chips.get(),
      ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
    };
    const submit = $("save");
    submit.disabled = true;
    submit.textContent = "Saving…";
    try {
      await api("/api/profile", p, "PUT");
      $("status").textContent = "Preferences saved.";
    } catch (err) {
      if (err.status === 401) {
        setToken("");
        location.replace("/login");
        return;
      }
      $("error").textContent = err.message;
    } finally {
      submit.disabled = false;
      submit.textContent = "Save preferences";
    }
  };

  $("logout").onclick = () => {
    setToken("");
    location.href = "/login";
  };

  await load();
}
