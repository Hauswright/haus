// The start screen. The window program fills it in by calling hausSay / hausTrouble; there is no other bridge.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  window.hausSay = function (step) {
    $('trouble').hidden = true;
    $('title').textContent = 'Starting Haus';
    $('s-start').className = step === 'open' ? 'done' : 'now';
    $('s-open').className = step === 'open' ? 'now' : '';
  };
  window.hausTrouble = function (title, detail) {
    $('title').textContent = title;
    var failed = $('s-open').className === 'now' ? 's-open' : 's-start';
    $(failed).className = 'failed';
    $('trouble-text').textContent = detail;
    $('trouble').hidden = false;
    $('retry').focus();
  };
})();
