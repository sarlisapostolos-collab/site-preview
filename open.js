// Opens the locked preview: the code comes from the link (#k=...) or from the visitor, and never leaves the browser.
(function () {
  "use strict";
  var me = document.currentScript;
  var root = me.src.slice(0, me.src.lastIndexOf("/") + 1);
  var text = document.getElementById("text"), form = document.getElementById("ask"), field = document.getElementById("code");
  var TYPES = ["", "image/webp", "image/jpeg", "image/png", "image/svg+xml"];
  var STORE = "preview-code", key;
  var asked = (location.search.match(/[?&]p=([0-9a-f]{10})(?:&|$)/) || [])[1];
  // #k=<code>&at=<part>: the code, and the part of the page to go to
  var at = (location.hash.match(/^#k=[\w-]+&at=(.+)$/) || [])[1];
  function hash(code, part) { return "#k=" + code + (part ? "&at=" + part : ""); }

  function recall() { try { return localStorage.getItem(STORE) || ""; } catch (e) { return ""; } }
  function remember(code) { try { localStorage.setItem(STORE, code); } catch (e) { /* see links() */ } }
  function forget() { try { localStorage.removeItem(STORE); } catch (e) { /* nothing was kept */ } }

  // fresh: ask whether there is a newer one (pages, styles and script; a changed picture has a new number)
  function load(id, fresh) {
    return fetch(root + "x/" + id + ".bin", fresh ? { cache: "no-cache" } : {}).then(function (r) {
      if (!r.ok) throw new Error("load");
      return r.arrayBuffer();
    }, function () { throw new Error("load"); }).then(function (data) {
      return crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, 12) }, key, data.slice(12));
    });
  }

  function picture(id) {
    return load(id).then(function (data) {
      return URL.createObjectURL(new Blob([data.slice(1)], { type: TYPES[new Uint8Array(data, 0, 1)[0]] }));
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
      var box = img.parentNode;
      var sources = box && box.nodeName === "PICTURE" ? Array.prototype.slice.call(box.querySelectorAll("source")) : [];
      var pick = function (el) {
        var set = el.getAttribute("data-ps");
        return set ? choose(set, el.getAttribute("sizes") || img.getAttribute("sizes")) : img.getAttribute("data-p");
      };
      var fits = sources.filter(function (s) { return !s.media || matchMedia(s.media).matches; })[0];
      var id = pick(fits || img);
      // A picture of its own for narrow screens: both numbers stay, for a phone that is turned or a window that is resized
      var narrow = sources.filter(function (s) { return s.media; })[0], wide = sources.filter(function (s) { return !s.media; })[0];
      if (narrow) img.setAttribute("data-turn", [narrow.media, pick(narrow), pick(wide || img)].join("|"));
      sources.forEach(function (s) { s.remove(); });
      ["data-p", "data-ps", "sizes"].forEach(function (a) { img.removeAttribute(a); });
      return { img: img, id: id };
    }).filter(function (p) {
      // Further down the page: an empty picture of the same size for now, the real one as soon as the page stands
      if (!p.img.hasAttribute("data-wait")) return true;
      p.img.removeAttribute("data-wait");
      p.img.setAttribute("data-later", p.id);
      p.img.setAttribute("src", "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' +
        (p.img.getAttribute("width") || 16) + '" height="' + (p.img.getAttribute("height") || 9) + '"/>'));
      return false;
    });
    all.forEach(function (p) {
      if (p.id in urls) return;
      urls[p.id] = "";
      jobs.push(picture(p.id).then(function (url) { urls[p.id] = url; }).catch(function () { /* one missing picture must not stop the page */ }).then(function () {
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
          var m = a.getAttribute("href").match(/^(\/[^#]*index\.html(?:\?p=[0-9a-f]+)?)(?:#(.+))?$/);
          if (m) a.setAttribute("href", m[1] + hash(code, m[2]));
        });
      }
      var html = "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
      // The page's own script looks for the part in the address; the code comes back to it in keep()
      if (at) history.replaceState(history.state, "", "#" + at);
      else if (!location.hash || /^#k=/.test(location.hash)) history.replaceState(history.state, "", hash(code));
      document.open();
      document.write(html);
      document.close();
      places();
      later();
      turn();
      keep(code);
    });
  }

  function later() {
    var got = {};
    Array.prototype.forEach.call(document.querySelectorAll("img[data-later]"), function (img) {
      var id = img.getAttribute("data-later");
      img.removeAttribute("data-later");
      (got[id] = got[id] || picture(id)).then(function (url) { img.src = url; }).catch(function () { /* one missing picture */ });
    });
  }

  function turn() {
    Array.prototype.forEach.call(document.querySelectorAll("img[data-turn]"), function (img) {
      var t = img.getAttribute("data-turn").split("|"), narrow = matchMedia(t[0]);
      img.removeAttribute("data-turn");
      if (narrow.addEventListener) narrow.addEventListener("change", function () {
        picture(narrow.matches ? t[1] : t[2]).then(function (url) { img.src = url; }).catch(function () { /* the old one stays */ });
      });
    });
  }

  // The address always carries the code, also after a jump to a part: so it opens for the next person when it is shared
  function keep(code) {
    var write = function () {
      setTimeout(function () {
        if (location.hash && !/^#k=/.test(location.hash)) history.replaceState(history.state, "", hash(code, location.hash.slice(1)));
      }, 0);
    };
    window.addEventListener("load", write);
    window.addEventListener("hashchange", write);
  }

  // "Back" returns to the same place on the page
  function places() {
    var name = "y:" + location.pathname + location.search, nav = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
    try {
      history.scrollRestoration = "manual";
      var y = Number(sessionStorage.getItem(name));
      if (y && nav && /reload|back_forward/.test(nav.type)) window.scrollTo({ top: y, behavior: "instant" });
      window.addEventListener("pagehide", function () { sessionStorage.setItem(name, String(Math.round(window.scrollY))); });
      // Jumps inside the page: "Back" is the browser's own again
      setTimeout(function () { history.scrollRestoration = "auto"; }, 0);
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
      var page = load(asked || me.getAttribute("data-page"), true);
      page.catch(function () { /* counts only when the page is needed */ });
      return load(me.getAttribute("data-shell"), true).then(function (raw) {
        var parts = JSON.parse(new TextDecoder().decode(raw));
        remember(code);
        // The preview has moved: the same page with the same code at its new address
        if (parts.to) return location.replace(parts.to + "index.html" + (asked ? "?p=" + asked : "") + hash(code, at));
        return page.then(function (html) {
          if (new Uint8Array(html, 0, 1)[0] !== 123) return show(code, html, parts);
          // This page has moved inside the preview: old links lead to where its content stands now
          var now = JSON.parse(new TextDecoder().decode(html));
          location.replace(root + "index.html?p=" + now.p + hash(code, now.at));
        });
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
    var typed = field.value.trim().toLowerCase().replace(/^.*#k=/, "").replace(/&.*$/, "");
    if (typed) open(typed);
  });
  var code = (location.hash.match(/^#k=([\w-]+)/) || [])[1] || recall();
  if (code) open(code); else ask("This preview is private. Paste the whole link you were sent, or type its code (the part after #k=).");
})();
