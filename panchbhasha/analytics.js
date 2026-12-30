/* Google Analytics 4 with Consent Mode: no cookies until the visitor says yes.
   This ID must match the googletagmanager.com address in every page.
   Text typed into the translator is never sent. */
const GA_MEASUREMENT_ID = "G-86CYB931HL";

function askConsent() {
  const bar = document.createElement("div");
  bar.className = "consent";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Cookie ki marzi");
  const text = document.createElement("p");
  text.textContent = "Analytics cookies lagayein? Inmein aapka likha text nahi jaata.";
  bar.append(text);
  for (const [label, choice] of [["Nahi", "denied"], ["Haan", "granted"]]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ghost-btn";
    b.textContent = label;
    b.addEventListener("click", () => {
      try { localStorage.setItem("panchbhasha:consent", choice); } catch { /* private mode: ask again next time */ }
      window.gtag("consent", "update", { analytics_storage: choice });
      bar.remove();
    });
    bar.append(b);
  }
  document.body.append(bar);
}
if (/^G-[A-Z0-9]+$/.test(GA_MEASUREMENT_ID)) {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  // Consent Mode: nothing is stored until the visitor says yes
  const saved = (() => { try { return localStorage.getItem("panchbhasha:consent"); } catch { return null; } })();
  const no = { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };
  window.gtag("consent", "default", { ...no, analytics_storage: saved === "granted" ? "granted" : "denied" });
  if (!saved) askConsent();
  window.gtag("js", new Date());
  window.gtag("config", GA_MEASUREMENT_ID);
}
