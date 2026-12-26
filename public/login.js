import { $, api, setToken, redirectIfAuthenticated } from "./shared.js";

await redirectIfAuthenticated();

$("login-form").onsubmit = async (e) => {
  e.preventDefault();
  $("error").textContent = "";
  const submit = $("login-form").querySelector(".primary");
  submit.disabled = true;
  submit.textContent = "Logging in…";
  try {
    const r = await api("/api/login", {
      email: $("email").value.trim(),
      password: $("password").value,
    });
    setToken(r.token);
    location.href = "/";
  } catch (err) {
    $("error").textContent = err.message;
  } finally {
    submit.disabled = false;
    submit.textContent = "Log in";
  }
};
