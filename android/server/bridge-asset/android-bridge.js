// Loaded first by index.html inside the standalone Android app (assemble.mjs
// adds the <script> tag); the online app injects it after each page load. A WebView cannot download blob: links or print by itself,
// so hand those to the app through window.AndroidBridge.
(function () {
  var bridge = window.AndroidBridge;
  // The online app injects this after every page load: install only once.
  if (!bridge || window.__clinicAndroidBridge) return;
  window.__clinicAndroidBridge = true;

  // Keep the Blob behind each object URL: pages revoke the URL right after
  // clicking the link, before an asynchronous read could start.
  var blobs = {};
  var createObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function (obj) {
    var url = createObjectURL(obj);
    if (obj instanceof Blob) blobs[url] = obj;
    return url;
  };

  function save(blob, name) {
    var reader = new FileReader();
    reader.onload = function () {
      var s = String(reader.result);
      bridge.saveFile(name || "file", (blob.type || "application/octet-stream").split(";")[0].trim(), s.slice(s.indexOf(",") + 1));
    };
    reader.readAsDataURL(blob);
  }

  function handle(a) {
    var href = a.href || "";
    if (!a.hasAttribute("download")) return false;
    var name = a.getAttribute("download") || "file";
    if (href.indexOf("blob:") === 0 && blobs[href]) {
      var blob = blobs[href];
      delete blobs[href];
      save(blob, name);
      return true;
    }
    if (href.indexOf("blob:") === 0 || href.indexOf("data:") === 0) {
      fetch(href).then(function (r) { return r.blob(); }).then(function (b) { save(b, name); });
      return true;
    }
    return false;
  }

  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (handle(this)) return;
    return click.apply(this, arguments);
  };
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[download]") : null;
    if (a && handle(a)) e.preventDefault();
  }, true);

  window.print = function () {
    bridge.print(document.title || "");
  };
  document.documentElement.classList.add("android-app");
})();
