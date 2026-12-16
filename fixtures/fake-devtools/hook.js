// Copies React DevTools' install rule: if the page already has its own
// __REACT_DEVTOOLS_GLOBAL_HOOK__ property, give up; otherwise define one that cannot be replaced.
(function () {
  if (window.hasOwnProperty('__REACT_DEVTOOLS_GLOBAL_HOOK__')) {
    window.__fakeDevtools = 'blocked';
    return;
  }
  var nextId = 0;
  var hook = {
    __fake: true,
    supportsFiber: true,
    renderers: new Map(),
    inject: function (renderer) {
      var id = ++nextId;
      hook.renderers.set(id, renderer);
      return id;
    },
    onCommitFiberRoot: function () {
      window.__fakeCommits = (window.__fakeCommits || 0) + 1;
    },
  };
  Object.defineProperty(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
    value: hook,
    writable: false,
    configurable: false,
    enumerable: false,
  });
  window.__fakeDevtools = 'installed';
})();
