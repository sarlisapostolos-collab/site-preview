// Opens the locked preview: the code comes from the link (#k=...) or from the visitor, and never leaves the browser.
(function () {
  "use strict";
  var me = document.currentScript;
  var root = me.src.slice(0, me.src.lastIndexOf("/") + 1);
  var text = document.getElementById("text"), form = document.getElementById("ask"), field = document.getElementById("code");
  var TYPES = ["", "image/webp", "image/jpeg", "image/png", "image/svg+xml"];
  var STORE = "preview-code", key;
  var asked = (location.search.match(/[?&]p=([0-9a-f]{10})(?:&|$)/) || [])[1];

  function recall() { try { return localStorage.getItem(STORE) || ""; } catch (e) { return ""; } }
  function remember(code) { try { localStorage.setItem(STORE, code); } catch (e) { /* see links() */ } }
  function forget() { try { localStorage.removeItem(STORE); } catch (e) { /* nothing was kept */ } }

  function load(id) {
    return fetch(root + "x/" + id + ".bin").then(function (r) {
      if (!r.ok) throw new Error("load");
      return r.arrayBuffer();
    }, function () { throw new Error("load"); }).then(function (data) {
      return crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, 12) }, key, data.slice(12));
    });
  }

  // The width a picture gets on this screen, from its sizes attribute
  function width(sizes) {
    var parts = (sizes || "").split(",");
    for (var i = 0; i < parts.length; i++) {
      var m = parts[i].trim().match(/^(?:(\(.*\))\s+)?([\d.]+)(px|vw)$/);
      if (m && (!m[1] || matchMedia(m[1]).matches)) return m[3] === "vw" ? innerWidth * m[2] / 100 : Number(m[2]);
    }
    return innerWidth;
  }
  function choose(set, sizes) {
    var want = width(sizes) * Math.min(window.devicePixelRatio || 1, 2);
    var list = set.split(",").map(function (x) {
      x = x.trim().split(" ");
      return { id: x[0], w: parseInt(x[1], 10) || 0 };
    }).sort(function (a, b) { return a.w - b.w; });
    for (var i = 0; i < list.length; i++) if (list[i].w >= want) return list[i].id;
    return list[list.length - 1].id;
  }

  function pictures(doc) {
    var urls = {}, jobs = [], done = 0;
    var all = Array.prototype.map.call(doc.querySelectorAll("img[data-p]"), function (img) {
      var from = img, box = img.parentNode;
      if (box && box.nodeName === "PICTURE") {
        var sources = Array.prototype.slice.call(box.querySelectorAll("source"));
        for (var i = 0; i < sources.length; i++) {
          if (!sources[i].media || matchMedia(sources[i].media).matches) { from = sources[i]; break; }
        }
      }
      var set = from.getAttribute("data-ps");
      var id = set ? choose(set, from.getAttribute("sizes") || img.getAttribute("sizes")) : img.getAttribute("data-p");
      if (from !== img) sources.forEach(function (s) { s.remove(); });
      ["data-p", "data-ps", "sizes"].forEach(function (a) { img.removeAttribute(a); });
      return { img: img, id: id };
    });
    all.forEach(function (p) {
      if (p.id in urls) return;
      urls[p.id] = "";
      jobs.push(load(p.id).then(function (data) {
        var kind = new Uint8Array(data, 0, 1)[0];
        urls[p.id] = URL.createObjectURL(new Blob([data.slice(1)], { type: TYPES[kind] }));
      }).catch(function () { /* one missing picture must not stop the page */ }).then(function () {
        text.textContent = "Opening the preview… " + Math.round(++done / jobs.length * 100) + "%";
      }));
    });
    return Promise.all(jobs).then(function () {
      all.forEach(function (p) { if (urls[p.id]) p.img.setAttribute("src", urls[p.id]); });
    });
  }

  function show(code, page, parts) {
    var doc = new DOMParser().parseFromString(new TextDecoder().decode(page), "text/html");
    return pictures(doc).then(function () {
      doc.querySelector("style[data-css]").textContent = parts.css;
      var script = doc.createElement("script");
      script.textContent = parts.js;
      doc.body.appendChild(script);
      // No storage (private windows): the links carry the code
      if (recall() !== code) {
        Array.prototype.forEach.call(doc.querySelectorAll("a[href]"), function (a) {
          var href = a.getAttribute("href");
          if (/^\/[^#]*index\.html(?:\?p=[0-9a-f]+)?$/.test(href)) a.setAttribute("href", href + "#k=" + code);
        });
      }
      var html = "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
      // A copied address opens for the next person too
      if (!location.hash || /^#k=/.test(location.hash)) history.replaceState(history.state, "", "#k=" + code);
      document.open();
      document.write(html);
      document.close();
      places();
    });
  }

  // "Back" returns to the same place on the page
  function places() {
    var name = "y:" + location.pathname + location.search, nav = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
    try {
      history.scrollRestoration = "manual";
      var y = Number(sessionStorage.getItem(name));
      if (y && nav && /reload|back_forward/.test(nav.type)) window.scrollTo({ top: y, behavior: "instant" });
      window.addEventListener("pagehide", function () { sessionStorage.setItem(name, String(Math.round(window.scrollY))); });
    } catch (e) { /* no storage: the page opens at the top */ }
  }

  function ask(line) {
    text.textContent = line;
    form.hidden = false;
    field.focus();
  }

  function open(code) {
    form.hidden = true;
    text.textContent = "Opening the preview…";
    crypto.subtle.digest("SHA-256", new TextEncoder().encode("preview:" + code)).then(function (raw) {
      return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    }).then(function (k) {
      key = k;
      var page = load(asked || me.getAttribute("data-page"));
      page.catch(function () { /* counts only when the page is needed */ });
      return load(me.getAttribute("data-shell")).then(function (raw) {
        var parts = JSON.parse(new TextDecoder().decode(raw));
        remember(code);
        // The preview has moved: the same page with the same code at its new address
        if (parts.to) return location.replace(parts.to + "index.html" + (asked ? "?p=" + asked : "") + "#k=" + code);
        return page.then(function (html) { return show(code, html, parts); });
      });
    }).catch(function (e) {
      if (e && e.message === "load") { ask("The page did not load. Check your connection and press Open again."); field.value = code; return; }
      forget();
      ask("This code does not open the preview. Please check it.");
    });
  }

  if (!window.crypto || !crypto.subtle || !window.TextDecoder || !window.fetch) {
    text.textContent = "Please open this link in Safari, Chrome, Edge or Firefox.";
    return;
  }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var typed = field.value.trim().toLowerCase().replace(/^.*#k=/, "");
    if (typed) open(typed);
  });
  var code = (location.hash.match(/^#k=([\w-]+)/) || [])[1] || recall();
  if (code) open(code); else ask("This preview is private. Enter the code you were given.");
})();
