import {
  $,
  api,
  setToken,
  mountAllergens,
  createAllergyChips,
  wireGeolocation,
  redirectIfAuthenticated,
} from "./shared.js";

await redirectIfAuthenticated();

let coords = null;
mountAllergens($("allergens"));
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

function showStep(step, push = false) {
  const isTwo = step === 2;
  $("step-1").hidden = isTwo;
  $("step-2").hidden = !isTwo;
  $("step-label").textContent = isTwo ? "STEP 2 OF 2" : "STEP 1 OF 2";
  $("signup-title").textContent = isTwo
    ? "Your preferences"
    : "Create your account";
  $("step1-error").textContent = "";
  $("error").textContent = "";
  if (push) {
    const url = new URL(location.href);
    if (isTwo) url.searchParams.set("step", "2");
    else url.searchParams.delete("step");
    history.pushState({ step }, "", url);
  }
}

function validateStep1() {
  const emailEl = $("email");
  const pw = $("password").value;
  const confirm = $("confirm-password").value;
  if (!emailEl.checkValidity()) {
    $("step1-error").textContent = "Enter a valid email address.";
    emailEl.focus();
    return false;
  }
  if (pw.length < 8) {
    $("step1-error").textContent = "Password must be at least 8 characters.";
    $("password").focus();
    return false;
  }
  if (pw !== confirm) {
    $("step1-error").textContent = "Passwords do not match.";
    $("confirm-password").focus();
    return false;
  }
  return true;
}

$("next-step").onclick = () => {
  if (validateStep1()) showStep(2, true);
};
$("back-step").onclick = () => showStep(1, true);
window.addEventListener("popstate", () => {
  const isTwo = new URL(location.href).searchParams.get("step") === "2";
  showStep(isTwo && $("email").value && $("password").value ? 2 : 1, false);
});

$("signup-form").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("step-1").hidden) {
    if (validateStep1()) showStep(2, true);
    return;
  }
  if (!validateStep1()) {
    showStep(1, true);
    return;
  }
  chips.flush();
  $("error").textContent = "";
  const profile = {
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
  const submit = $("create-account");
  submit.disabled = true;
  submit.textContent = "Creating…";
  try {
    const r = await api("/api/signup", {
      email: $("email").value.trim(),
      password: $("password").value,
      profile,
    });
    setToken(r.token);
    location.href = "/";
  } catch (err) {
    $("error").textContent = err.message;
  } finally {
    submit.disabled = false;
    submit.textContent = "Create account";
  }
};

// Keep step 1 on refresh unless step 1 values exist in DOM
showStep(1, false);
