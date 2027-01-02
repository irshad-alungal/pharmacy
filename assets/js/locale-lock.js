/* v100.8 · LOCALE LOCK — the software always speaks India: ₹ (INR), Indian number grouping (1,01,194), India time (IST).
   Whatever the language or time zone of the phone / laptop (for example a viewer in Dubai on an Arabic or US-English device),
   every figure, date and time is shown the same way. Loaded first on every page; it changes only the DEFAULTS —
   a call that names its own language or time zone keeps it. */
(function () {
  var L = 'en-IN', TZ = 'Asia/Kolkata';
  try { document.documentElement.lang = 'en-IN'; } catch (e) { /* ignore */ }
  try {
    var nts = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (l, o) { return nts.call(this, l || L, o); };
    var withTz = function (o) { if (o && o.timeZone) return o; var n = {}; for (var k in o) n[k] = o[k]; n.timeZone = TZ; return n; };
    ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'].forEach(function (name) {
      var orig = Date.prototype[name];
      Date.prototype[name] = function (l, o) { return orig.call(this, l || L, withTz(o)); };
    });
    var NF = Intl.NumberFormat, DTF = Intl.DateTimeFormat;
    var NF2 = function (l, o) { return new NF(l || L, o); }; NF2.prototype = NF.prototype; NF2.supportedLocalesOf = NF.supportedLocalesOf;
    var DTF2 = function (l, o) { return new DTF(l || L, withTz(o)); }; DTF2.prototype = DTF.prototype; DTF2.supportedLocalesOf = DTF.supportedLocalesOf;
    Intl.NumberFormat = NF2; Intl.DateTimeFormat = DTF2;
  } catch (e) { /* an old browser: nothing is changed */ }
})();
